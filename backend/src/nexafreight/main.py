"""FastAPI application factory and entrypoint for NexaFreight Control Tower."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

import email_validator
from fastapi import Depends, FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text

from nexafreight.api.router import api_router
from nexafreight.api.routes import health
from nexafreight.api.routes.health import HealthResponse
from nexafreight.api.routes.internal import router as internal_router
from nexafreight.config import Settings, ensure_directories, get_settings
from nexafreight.database import (
    create_engine,
    create_session_factory,
    dispose_engine,
    get_engine,
    set_engine_override,
)
from nexafreight.exceptions import NexaFreightException
from nexafreight.logging import configure_logging
from nexafreight.ml.registry import ModelRegistry
from nexafreight.workers.ais_listener import get_position_tracker, get_worker
from nexafreight.workers.position_interpolator import get_interpolator_worker
from nexafreight.core.params import refresh_parameters

email_validator.TEST_ENVIRONMENT = True
email_validator.SPECIAL_USE_DOMAIN_NAMES = []

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan: startup and shutdown logic.

    Startup:
    - Initialize logging configuration
    - Ensure required directories exist
    - Verify database connectivity
    - Start AIS listener worker and populate position tracker
    - Start position interpolator worker

    Shutdown:
    - Stop position interpolator worker
    - Stop AIS listener worker
    - Dispose database engine cleanly

    Args:
        app: FastAPI application instance

    Yields:
        Control during application runtime
    """
    # Startup
    settings: Settings = getattr(app.state, "settings", None) or get_settings()

    # Configure logging first, before any other startup activity
    configure_logging(settings)
    logger.info(f"Starting NexaFreight Control Tower (env={settings.environment})")

    # Ensure required directories exist
    try:
        ensure_directories()
        logger.info("Application directories verified")
    except Exception as e:
        logger.error(f"Failed to create required directories: {e}")
        raise

    # Verify database connectivity
    engine = None
    try:
        from sqlalchemy.engine import make_url

        parsed_db = make_url(settings.database_url)
        db_dialect = (
            parsed_db.get_dialect().name
            if hasattr(parsed_db, "get_dialect")
            else parsed_db.drivername.split("+")[0]
        )
        db_host = parsed_db.host or "local"
    except Exception:
        db_dialect = "unknown"
        db_host = "unknown"

    app.state.db_fallback_active = False
    app.state.db_fallback_empty = False
    app.state.db_init_failed = False
    app.state.bootstrap_task = None
    fallback_sqlite_path = None
    fallback_override_set = False
    primary_engine = None

    try:
        engine = getattr(app.state, "engine", None) or get_engine() if (settings == get_settings()) else create_engine(settings)
        primary_engine = engine
        app.state.engine = engine
        async with asyncio.timeout(20.0):
            async with engine.begin() as conn:
                await conn.execute(text("SELECT 1"))
                if (
                    hasattr(conn, "run_sync")
                    and not settings.is_test
                    and not settings.is_production
                ):
                    from nexafreight.models.base import Base
                    await conn.run_sync(Base.metadata.create_all)
        logger.info("Database connectivity verified and schema ensured: dialect=%s, host=%s", db_dialect, db_host)
    except Exception as e:
        clean_err = f"dialect={db_dialect}, host={db_host}"
        logger.error("Primary database check failed: %s (type=%s)", clean_err, type(e).__name__)
        # Resilient fallback: if remote Postgres fails/over-quota, fall back to embedded SQLite
        if not db_dialect.startswith("sqlite") and not settings.is_test:
            try:
                from sqlalchemy.ext.asyncio import create_async_engine
                from sqlalchemy import event
                from typing import Any
                from nexafreight.database import _set_sqlite_pragmas
                from nexafreight.models.base import Base

                fallback_sqlite_path = settings.database_path
                if str(fallback_sqlite_path) != ":memory:":
                    fallback_sqlite_path.parent.mkdir(parents=True, exist_ok=True)
                fb_posix = fallback_sqlite_path.as_posix()
                fallback_url = f"sqlite+aiosqlite:///{fb_posix}"
                fallback_engine = create_async_engine(fallback_url, echo=settings.debug)

                @event.listens_for(fallback_engine.sync_engine, "connect")
                def on_connect_fallback(dbapi_conn: Any, connection_record: Any) -> None:
                    _set_sqlite_pragmas(dbapi_conn, connection_record, is_memory=False)

                async with fallback_engine.begin() as conn:
                    await conn.run_sync(Base.metadata.create_all)
                    user_count = (await conn.execute(text("SELECT COUNT(*) FROM users"))).scalar() or 0
                    shipment_count = (await conn.execute(text("SELECT COUNT(*) FROM shipments"))).scalar() or 0

                if primary_engine is not None and primary_engine is not fallback_engine:
                    try:
                        await dispose_engine(primary_engine)
                    except Exception:
                        pass
                engine = fallback_engine
                app.state.engine = engine
                app.state.db_fallback_active = True
                app.state.db_fallback_empty = (user_count == 0 or shipment_count == 0)
                set_engine_override(fallback_engine)
                fallback_override_set = True
                logger.warning(
                    "Resilient auto-fallback to local SQLite active (engine rebound): %s "
                    "(users=%d, shipments=%d)",
                    fallback_url,
                    user_count,
                    shipment_count,
                )
                if app.state.db_fallback_empty:
                    logger.error(
                        "Local SQLite fallback database is empty (users=%d, shipments=%d). "
                        "Restore primary PostgreSQL DATABASE_URL or seed data before serving traffic.",
                        user_count,
                        shipment_count,
                    )
            except Exception as fb_err:
                logger.error("Fallback to SQLite also failed: %s", fb_err)
                engine = None
                app.state.engine = None
                app.state.db_init_failed = True

        if not settings.is_production and (engine is None or settings.is_test):
            raise RuntimeError(f"Cannot connect to database: {clean_err}") from None

    # Refresh parameters cache using the engine selected for this app instance.
    if engine is None:
        logger.warning(
            "Skipping parameter cache refresh because no database engine is available."
        )
    else:
        try:
            session_factory = create_session_factory(engine)
            async with asyncio.timeout(5.0):
                async with session_factory() as session:
                    await refresh_parameters(session)
        except Exception as exc:
            logger.error(
                "Failed to refresh parameter cache: %s", exc, exc_info=True,
            )
            if not settings.is_production:
                raise RuntimeError(f"Cannot load parameters: {exc}") from exc

    # Initialize position tracker singleton and start AIS listener (T-029).
    try:
        tracker = get_position_tracker()
        worker = get_worker()
        await worker.start(poll_interval_s=5.0)
        if worker.adapter is not None:
            tracker.adapter = worker.adapter
            logger.info("AIS listener worker started; adapter initialized.")
        else:
            logger.warning("AIS listener worker started in no-feed mode; no adapter active.")
    except Exception as exc:
        logger.error(
            f"Failed to start AIS listener worker: {exc}",
            exc_info=True,
        )

    # Start position interpolator worker (T-030).
    try:
        interpolator = get_interpolator_worker()
        await interpolator.start()
        logger.info("Position interpolator worker started.")
    except Exception as exc:
        logger.error(
            f"Failed to start position interpolator worker: {exc}",
            exc_info=True,
        )

    # Initialize ML registry (T-039)
    try:
        app.state.ml_registry = ModelRegistry()
        logger.info("ML model registry initialized successfully")
    except Exception:
        app.state.ml_registry = None
        logger.exception(
            "ML model registry initialization failed; "
            "prediction endpoints will remain unavailable"
        )

    # Definitive Plan Phase 8: disruption detector + SLA monitor workers.
    # Started only when their feature flags are enabled; halted on shutdown.
    app.state.operational_scheduler = None
    if engine is None:
        logger.warning(
            "Operational scheduler disabled because no database engine is available."
        )
    elif settings.enable_background_scheduler and (settings.enable_disruption_detector or settings.enable_sla_checker):
        try:
            from apscheduler.schedulers.asyncio import AsyncIOScheduler

            from nexafreight.workers import (
                disruption_detector as disruption_detector_worker,
            )
            from nexafreight.workers import (
                sla_monitor as sla_monitor_worker,
            )

            scheduler = AsyncIOScheduler()
            worker_session_factory = create_session_factory(engine)
            if settings.enable_disruption_detector:
                disruption_detector_worker.register_jobs(scheduler, worker_session_factory)
            if settings.enable_sla_checker:
                sla_monitor_worker.register_jobs(scheduler, worker_session_factory)
            scheduler.start()
            app.state.operational_scheduler = scheduler
            logger.info(
                "Operational scheduler started (disruption_detector=%s, sla_monitor=%s)",
                settings.enable_disruption_detector,
                settings.enable_sla_checker,
            )
        except Exception as exc:
            logger.error(
                "Failed to start operational scheduler: %s — continuing without workers",
                exc,
                exc_info=True,
            )

    # Ensure network road highway geometry and active global multimodal fleet in background
    async def _bootstrap_production_fleet_and_geometry() -> None:
        try:
            from pathlib import Path
            from nexafreight.database import get_session_factory
            from nexafreight.services.land_geometry import fill_road_edge_geometries
            session_factory = get_session_factory()
            async with session_factory() as session:
                await fill_road_edge_geometries(session)

            # Activate global cross-continental and domestic multimodal fleet
            import importlib.util
            script_path = Path(__file__).resolve().parent.parent.parent / "scripts" / "30_activate_multimodal_fleet.py"
            if not script_path.exists():
                script_path = Path(__file__).resolve().parents[3] / "scripts" / "30_activate_multimodal_fleet.py"
            if script_path.exists():
                spec = importlib.util.spec_from_file_location("activate_fleet", script_path)
                if spec and spec.loader:
                    mod = importlib.util.module_from_spec(spec)
                    spec.loader.exec_module(mod)
                    loop = asyncio.get_running_loop()
                    if getattr(app.state, "db_fallback_active", False) and fallback_sqlite_path is not None:
                        from sqlalchemy import create_engine as create_sync_engine

                        sync_fb = create_sync_engine(f"sqlite:///{fallback_sqlite_path.as_posix()}")
                        try:
                            await loop.run_in_executor(None, lambda: mod.activate(engine=sync_fb))
                        finally:
                            sync_fb.dispose()
                    else:
                        await loop.run_in_executor(None, mod.activate)
                    logger.info("Bootstrap of highway geometries and active global multimodal fleet complete.")
        except asyncio.CancelledError:
            logger.debug("Background fleet bootstrap cancelled during shutdown.")
            raise
        except Exception as b_err:
            logger.warning("Background fleet bootstrap notice: %s", b_err, exc_info=True)

    if not settings.is_test and engine is not None:
        app.state.bootstrap_task = asyncio.create_task(_bootstrap_production_fleet_and_geometry())

    logger.info("Application startup complete")

    # Yield control during application runtime
    yield

    # Shutdown
    logger.info("Shutting down NexaFreight Control Tower")

    bootstrap_task = getattr(app.state, "bootstrap_task", None)
    if bootstrap_task is not None and not bootstrap_task.done():
        bootstrap_task.cancel()
        try:
            await bootstrap_task
        except (asyncio.CancelledError, Exception):
            pass

    # Stop Definitive Plan operational workers (disruption detector / SLA monitor)
    try:
        scheduler = getattr(app.state, "operational_scheduler", None)
        if scheduler is not None:
            scheduler.shutdown(wait=False)
            logger.info("Operational scheduler shut down.")
    except Exception as exc:
        logger.warning(f"Error during operational scheduler shutdown: {exc}")

    # Stop position interpolator worker (T-030 cleanup).
    try:
        interpolator = get_interpolator_worker()
        await interpolator.stop()
        logger.info("Position interpolator worker shut down.")
    except Exception as exc:
        logger.warning(f"Error during position interpolator worker shutdown: {exc}")

    # Stop AIS listener worker (T-029 cleanup).
    try:
        worker = get_worker()
        await worker.stop()
        logger.info("AIS listener worker shut down.")
    except Exception as exc:
        logger.warning(f"Error during AIS listener worker shutdown: {exc}")

    try:
        if engine is not None:
            await dispose_engine(engine)
            logger.info("Database engine disposed")
    except Exception as e:
        logger.error(f"Error during engine disposal: {e}")
    finally:
        if fallback_override_set:
            set_engine_override(None)

    logger.info("Shutdown complete")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory: construct configured FastAPI instance.

    Args:
        settings: Application settings (defaults to cached singleton if None).
                 Tests can provide custom settings to avoid global state mutation.

    Returns:
        Configured FastAPI application ready to serve requests.
    """
    if settings is None:
        settings = get_settings()

    # Create FastAPI app with lifespan
    app = FastAPI(
        title="NexaFreight Control Tower API",
        version="0.1.0",
        description="Real-time shipment tracking and disruption management",
        lifespan=lifespan,
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None if settings.is_production else "/redoc",
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    # Store settings on app state for lifespan access
    app.state.settings = settings

    # Configure CORS middleware
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_origin_regex=r"https://.*\.vercel\.app|https://.*\.onrender\.com",
        allow_credentials=True,  # Required for JWT in Authorization header
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Register exception handlers
    @app.exception_handler(NexaFreightException)
    async def nexafreight_exception_handler(
        request: Request,
        exc: NexaFreightException,
    ) -> JSONResponse:
        """Handle application-level exceptions with clean JSON responses.

        Args:
            request: Incoming request
            exc: Application exception

        Returns:
            JSON error response with appropriate status code
        """
        logger.warning(
            f"Application error: {exc.message} (status={exc.status_code}, path={request.url.path})"
        )
        headers: dict[str, str] = {}
        if exc.status_code == 429 and getattr(exc, "retry_after", None):
            headers["Retry-After"] = str(exc.retry_after)
        return JSONResponse(
            status_code=exc.status_code,
            headers=headers if headers else None,
            content={
                "error": exc.message,
                "details": exc.details,
            },
        )

    @app.exception_handler(Exception)
    async def generic_exception_handler(
        request: Request,
        exc: Exception,
    ) -> JSONResponse:
        """Handle unexpected exceptions with safe, generic error response.

        Logs full error details server-side but returns generic message
        to client to avoid leaking internal implementation details.

        Args:
            request: Incoming request
            exc: Unhandled exception

        Returns:
            Generic 500 error response
        """
        logger.error(
            f"Unhandled exception: {exc}",
            exc_info=True,  # Include full stack trace in logs
        )
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": "Internal server error",
                "details": {},
            },
        )

    # Include central API router
    app.include_router(api_router, prefix="/api")
    app.include_router(internal_router)

    # Top-level health check endpoint for /health and /health/
    @app.get(
        "/health",
        response_model=HealthResponse,
        tags=["health"],
        include_in_schema=False,
    )
    @app.get(
        "/health/",
        response_model=HealthResponse,
        tags=["health"],
        include_in_schema=False,
    )
    @app.get(
        "/api/health",
        response_model=HealthResponse,
        tags=["health"],
        include_in_schema=False,
    )
    async def root_health_check(
        health_resp: HealthResponse = Depends(health.health_check),
    ) -> HealthResponse:
        return health_resp

    @app.get("/healthz", tags=["health"], include_in_schema=False)
    @app.get("/api/healthz", tags=["health"], include_in_schema=False)
    async def healthz_check() -> dict[str, str]:
        """Liveness probe: no database touch."""
        return {"status": "ok"}

    @app.get("/readyz", tags=["health"], include_in_schema=False)
    @app.get("/api/readyz", tags=["health"], include_in_schema=False)
    async def readyz_check() -> JSONResponse:
        """Readiness probe: checks DB connection with a 2s timeout and fallback state."""
        import asyncio
        from nexafreight.database import get_engine
        try:
            if getattr(app.state, "db_init_failed", False) or (
                hasattr(app.state, "engine") and app.state.engine is None
            ):
                return JSONResponse(
                    status_code=503,
                    content={
                        "status": "not_ready",
                        "reason": "database_unavailable",
                    },
                )
            engine = getattr(app.state, "engine", None) or get_engine()
            async with asyncio.timeout(5.0):
                async with engine.connect() as conn:
                    await conn.execute(text("SELECT 1"))
            if getattr(app.state, "db_fallback_active", False):
                if getattr(app.state, "db_fallback_empty", False):
                    return JSONResponse(
                        status_code=503,
                        content={
                            "status": "not_ready",
                            "reason": "fallback_database_empty",
                            "fallback_active": True,
                        },
                    )
                return JSONResponse(
                    status_code=200,
                    content={"status": "degraded", "fallback_active": True},
                )
            return JSONResponse(status_code=200, content={"status": "ready"})
        except Exception as e:
            logger.error(f"Readiness check failed: {e}")
            return JSONResponse(status_code=503, content={"status": "not_ready"})

    return app


# Module-level app instance for ASGI server (Uvicorn entrypoint)
app = create_app()
