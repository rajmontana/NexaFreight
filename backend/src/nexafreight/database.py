"""Async database engine and session management for NexaFreight Control Tower."""

from __future__ import annotations

from collections.abc import AsyncGenerator
from functools import lru_cache
from pathlib import Path
import os
import ssl
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import event
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import NullPool, StaticPool

from nexafreight.config import Settings, get_settings
from nexafreight.models.base import Base

_BACKEND_DIR = Path(__file__).resolve().parents[2]


def _build_asyncpg_ssl(database_url: str) -> ssl.SSLContext | None:
    """Build TLS context for asyncpg connections.

    - Loopback hosts skip TLS.
    - Explicit ``DATABASE_SSL_CA`` enables strict verification against that CA file.
    - Supabase pooler/direct hosts (``*.supabase.com`` / ``*.supabase.co``) use
      encrypted TLS without strict chain verification (equivalent to libpq
      ``sslmode=require``) because Supabase's pooler presents a self-signed root
      CA not bundled in ``certifi``.
    - All other remote hosts verify strictly against ``certifi``.
    """
    host = (urlsplit(database_url).hostname or "").lower()
    if not host or host in ("localhost", "127.0.0.1", "::1"):
        return None

    custom_ca = os.environ.get("DATABASE_SSL_CA", "").strip()
    if custom_ca:
        return ssl.create_default_context(cafile=custom_ca)

    if host.endswith(".supabase.com") or host.endswith(".supabase.co"):
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx

    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        return None


def _set_sqlite_pragmas(dbapi_connection: Any, connection_record: Any, *, is_memory: bool) -> None:
    """Configure SQLite pragmas on every new DBAPI connection.

    - journal_mode=WAL: allows concurrent readers while a writer is active,
      critical since APScheduler workers and FastAPI request handlers read/write
      concurrently in this single-process, $0-budget architecture.
    - foreign_keys=ON: SQLite disables FK enforcement by default; the domain
      model (T-007) relies on FK constraints for referential integrity.
    - synchronous=NORMAL: safe durability/performance tradeoff in WAL mode —
      risks only the last transaction on power loss, acceptable here.
    - busy_timeout=5000: avoids "database is locked" errors under concurrent
      access by waiting up to 5s instead of failing immediately.

    Args:
        dbapi_connection: Raw DBAPI connection object (aiosqlite Connection).
        connection_record: SQLAlchemy connection record (unused, required by event signature).
        is_memory: If True, skip WAL mode (not supported for :memory: databases).

    Note:
        The event.listens_for signature requires `Any` for DBAPI connection
        types as they vary by driver and are not part of SQLAlchemy's type system.
    """
    cursor = dbapi_connection.cursor()
    try:
        if not is_memory:
            cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
    finally:
        cursor.close()


def create_engine(settings: Settings | None = None, *, echo: bool | None = None) -> AsyncEngine:
    """Create the production async SQLAlchemy engine.

    Args:
        settings: Application settings; defaults to get_settings() if None.
        echo: SQLAlchemy echo mode; defaults to settings.debug if None.

    Returns:
        Configured AsyncEngine.  SQLite engines get WAL mode and FK pragmas;
        PostgreSQL engines get no special hooks (the server handles it).

    Example:
        >>> engine = create_engine()
        >>> async with engine.begin() as conn:
        ...     await conn.execute(text("SELECT 1"))
    """
    if settings is None:
        settings = get_settings()

    database_url = settings.database_url
    is_sqlite = database_url.startswith("sqlite")
    is_memory = ":memory:" in database_url

    # When launched from the repo root (e.g. --app-dir backend/src), a relative
    # SQLite path like ./data/nexafreight.db would otherwise miss backend/data/.
    if (
        is_sqlite
        and not is_memory
        and settings.database_url_override is None
        and not settings.database_path.is_absolute()
    ):
        backend_candidate = (_BACKEND_DIR / settings.database_path).resolve()
        if backend_candidate.exists():
            database_url = f"sqlite+aiosqlite:///{backend_candidate.as_posix()}"

    engine_kwargs: dict[str, Any] = {
        "echo": echo if echo is not None else settings.debug,
    }

    if not is_sqlite:
        # Serverless optimization: use NullPool on pooled Neon endpoints or in production
        # Use NullPool only for Neon serverless endpoints that scale to 0 when
        # idle. For Supabase / persistent Postgres (including Supavisor pooler),
        # keep a tiny bounded pool so warm TLS connections are reused instead of
        # paying a fresh cross-region TCP+TLS+SCRAM handshake on every request.
        if "neon.tech" in database_url.lower():
            from sqlalchemy.pool import NullPool
            engine_kwargs["poolclass"] = NullPool
        else:
            engine_kwargs.update(
                pool_size=3,
                max_overflow=2,
                pool_recycle=180,
                pool_timeout=15,
                pool_pre_ping=True,
            )

    # PgBouncer transaction mode (e.g. Neon pooled endpoint) is
    # incompatible with cached prepared statements. Values must be INTs.
    # command_timeout=30 gives sleeping serverless instances time to wake up.
    _pg_connect_args: dict[str, Any] = {}
    if database_url.startswith("postgresql+asyncpg"):
        _pg_connect_args = {
            "statement_cache_size": 0,
            "prepared_statement_cache_size": 0,
            "timeout": 15,
            "command_timeout": 30,
        }
        ssl_ctx = _build_asyncpg_ssl(database_url)
        if ssl_ctx is not None:
            _pg_connect_args["ssl"] = ssl_ctx
    engine = create_async_engine(database_url, connect_args=_pg_connect_args, **engine_kwargs)

    if is_sqlite:
        # Register pragma setter on the sync engine (aiosqlite DBAPI events fire on sync_engine)
        @event.listens_for(engine.sync_engine, "connect")
        def on_connect(dbapi_conn: Any, connection_record: Any) -> None:
            _set_sqlite_pragmas(dbapi_conn, connection_record, is_memory=is_memory)

    return engine


def create_test_engine(database_url: str = "sqlite+aiosqlite:///:memory:") -> AsyncEngine:
    """Create an async SQLAlchemy engine for testing.

    Args:
        database_url: Test database URL; defaults to in-memory SQLite.

    Returns:
        Test AsyncEngine with StaticPool (required for in-memory persistence).

    Note:
        Uses StaticPool and check_same_thread=False so the single in-memory
        database persists across async pool connections within a test.
    """
    is_sqlite = database_url.startswith("sqlite")
    is_memory = is_sqlite and ":memory:" in database_url
    
    if is_sqlite:
        connect_args = {"check_same_thread": False}
    elif database_url.startswith("postgresql+asyncpg"):
        # PgBouncer transaction mode (e.g. Neon pooled endpoint) is
        # incompatible with cached prepared statements.  Values must be
        # INTs - the URL string form crashes asyncpg at connect.
        connect_args = {
            "statement_cache_size": 0,
            "prepared_statement_cache_size": 0,
        }
        ssl_ctx = _build_asyncpg_ssl(database_url)
        if ssl_ctx is not None:
            connect_args["ssl"] = ssl_ctx
    else:
        connect_args = {}

    engine = create_async_engine(
        database_url,
        echo=False,
        poolclass=StaticPool if is_memory else NullPool,
        connect_args=connect_args,
    )

    if is_sqlite:
        @event.listens_for(engine.sync_engine, "connect")
        def on_connect(dbapi_conn: Any, connection_record: Any) -> None:
            _set_sqlite_pragmas(dbapi_conn, connection_record, is_memory=is_memory)

    return engine


def create_session_factory(engine: AsyncEngine) -> async_sessionmaker[AsyncSession]:
    """Build the async session factory.

    Args:
        engine: AsyncEngine to bind sessions to.

    Returns:
        Configured async_sessionmaker.

    Configuration:
        - expire_on_commit=False: required because API response serialization
          (T-021+) accesses ORM attributes after commit within the same request;
          without this, attribute access after commit raises on an expired session.
        - autoflush=False: gives services explicit control over flush timing,
          avoiding surprising partial writes when building up multiple related
          objects before committing (e.g. T-017's consolidation engine).
    """
    return async_sessionmaker(
        bind=engine,
        class_=AsyncSession,
        expire_on_commit=False,
        autoflush=False,
        autocommit=False,
    )


_engine_override: AsyncEngine | None = None
_session_factory_override: async_sessionmaker[AsyncSession] | None = None


def set_engine_override(engine: AsyncEngine | None) -> None:
    """Override the process-wide engine and session factory (e.g. DB fallback).

    Ensures get_engine(), get_session_factory(), get_db_session(), background
    workers, and dialect_insert() all target the active fallback engine rather
    than continuing to hit an unreachable primary database.
    """
    global _engine_override, _session_factory_override
    _engine_override = engine
    _session_factory_override = create_session_factory(engine) if engine is not None else None


@lru_cache(maxsize=1)
def _get_default_engine() -> AsyncEngine:
    return create_engine()


@lru_cache(maxsize=1)
def _get_default_session_factory() -> async_sessionmaker[AsyncSession]:
    return create_session_factory(_get_default_engine())


def get_engine() -> AsyncEngine:
    """Get active production AsyncEngine singleton (or override if active).

    Returns:
        Production AsyncEngine (same object on repeated calls).

    Note:
        Call get_engine.cache_clear() in test teardown to reset state.
    """
    if _engine_override is not None:
        return _engine_override
    return _get_default_engine()


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Get active async session factory singleton (or override if active).

    Returns:
        async_sessionmaker bound to the active engine.

    Note:
        Call get_session_factory.cache_clear() in test teardown to reset state.
    """
    if _session_factory_override is not None:
        return _session_factory_override
    return _get_default_session_factory()


def _clear_engine_cache() -> None:
    set_engine_override(None)
    _get_default_engine.cache_clear()
    _get_default_session_factory.cache_clear()


def _clear_session_factory_cache() -> None:
    _get_default_session_factory.cache_clear()


get_engine.cache_clear = _clear_engine_cache  # type: ignore[attr-defined]
get_session_factory.cache_clear = _clear_session_factory_cache  # type: ignore[attr-defined]


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """Request-scoped AsyncSession dependency for FastAPI.

    Yields:
        AsyncSession: Database session with automatic cleanup.

    Behavior:
        - Rolls back on exception.
        - Always closes the session.
        - Does NOT auto-commit — commits are the explicit responsibility of
          route/service code, keeping transaction boundaries visible in business logic.

    Example:
        >>> from fastapi import Depends
        >>> async def my_route(db: AsyncSession = Depends(get_db_session)):
        ...     result = await db.execute(select(User))
        ...     await db.commit()
    """
    session_factory = get_session_factory()
    async with session_factory() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


# Compatibility alias
get_db = get_db_session


async def dispose_engine(engine: AsyncEngine | None = None) -> None:
    """Dispose of the engine's connection pool.

    Args:
        engine: Engine to dispose; defaults to get_engine() if None.

    Note:
        Called during FastAPI lifespan shutdown (T-009).
    """
    target = engine or get_engine()
    await target.dispose()


async def create_all_tables(engine: AsyncEngine) -> None:
    """TEST-ONLY: Create all tables from Base.metadata directly.

    Args:
        engine: AsyncEngine to create tables on.

    Warning:
        Production/integration environments MUST use Alembic migrations (T-008)
        as the single source of schema truth. This exists only so isolated unit
        tests can get a schema without depending on migration state.
    """
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def drop_all_tables(engine: AsyncEngine) -> None:
    """TEST-ONLY: Drop all tables from Base.metadata.

    Args:
        engine: AsyncEngine to drop tables from.

    Warning:
        Mirrors create_all_tables. Never use in production.
    """
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)


# ---------------------------------------------------------------------------
# Dialect-aware upsert helper
# ---------------------------------------------------------------------------
def dialect_insert(table):  # type: ignore[no-untyped-def]
    """Return the dialect-specific ``insert`` construct for *table*.

    Both SQLite and PostgreSQL expose ``.on_conflict_do_update()`` with an
    identical API, so callers can use this as a drop-in replacement for
    ``from sqlalchemy.dialects.sqlite import insert``.

    Usage::

        from nexafreight.database import dialect_insert
        stmt = dialect_insert(MyModel).values(...).on_conflict_do_update(...)
    """
    if _engine_override is not None:
        dialect_name = _engine_override.dialect.name.lower()
        if "postgres" in dialect_name:
            from sqlalchemy.dialects.postgresql import insert as pg_insert

            return pg_insert(table)
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        return sqlite_insert(table)

    settings = get_settings()
    url = settings.database_url
    if url.startswith("postgresql") or url.startswith("postgres"):
        from sqlalchemy.dialects.postgresql import insert as pg_insert

        return pg_insert(table)
    else:
        from sqlalchemy.dialects.sqlite import insert as sqlite_insert

        return sqlite_insert(table)

