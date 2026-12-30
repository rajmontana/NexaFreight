"""Regression tests for deployment incident fixes and live API corrections."""

from __future__ import annotations

import logging
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import SecretStr
from sqlalchemy import text
from sqlalchemy.dialects.sqlite import Insert as SqliteInsert

from nexafreight.adapters.feed.aisstream import AISStreamAdapter
from nexafreight.adapters.llm.gemini import DEFAULT_GEMINI_MODEL, GeminiAdapter
from nexafreight.ml.eta_model import EtaQuantileModel
from nexafreight.services.financial_engine import (
    DEMURRAGE_DAILY_RATE,
    DEMURRAGE_FREE_DAYS,
    calculate_demurrage,
)
from nexafreight.adapters.routing.road_route import ORS_BASE_URL, RoadRouter
from nexafreight.config import Settings
from nexafreight.database import (
    create_test_engine,
    dialect_insert,
    get_db_session,
    get_engine,
    get_session_factory,
    set_engine_override,
)
from nexafreight.main import create_app
from nexafreight.models.position import PositionReport
from nexafreight.services.land_geometry import _ORS_URL, fill_road_edge_geometries


@pytest.mark.asyncio
async def test_engine_override_rebinds_accessors_and_dialect_insert() -> None:
    """set_engine_override must rebind get_engine, get_session_factory, get_db_session, and dialect_insert."""
    sqlite_engine = create_test_engine("sqlite+aiosqlite:///:memory:")
    fake_pg_settings = Settings(
        jwt_secret=SecretStr("x" * 40),
        database_url_override="postgresql+asyncpg://u:p@localhost:5432/db",
    )
    try:
        with patch("nexafreight.database.get_settings", return_value=fake_pg_settings):
            set_engine_override(sqlite_engine)
            assert get_engine() is sqlite_engine
            assert get_session_factory().kw["bind"] is sqlite_engine

            stmt = dialect_insert(PositionReport.__table__)
            assert isinstance(stmt, SqliteInsert)

            gen = get_db_session()
            session = await gen.__anext__()
            try:
                assert session.get_bind().dialect.name == "sqlite"
                val = (await session.execute(text("SELECT 1"))).scalar()
                assert val == 1
            finally:
                try:
                    await gen.aclose()
                except Exception:
                    pass
    finally:
        set_engine_override(None)
        await sqlite_engine.dispose()


@pytest.mark.asyncio
async def test_production_lifespan_fallback_rebinds_engine_and_serves_login(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    """When primary Postgres fails with quota error in production, login must hit SQLite fallback (401), not Postgres (500)."""
    db_file = tmp_path / "fallback.db"
    prod_settings = Settings(
        _env_file=None,
        environment="production",
        database_url_override="postgresql+asyncpg://u:secretpw@ep-dead.neon.tech:5432/neondb",
        database_path=db_file,
        jwt_secret=SecretStr("a" * 48),
        enable_ais_listener=False,
        enable_position_interpolator=False,
        enable_disruption_detector=False,
        enable_sla_checker=False,
        enable_background_scheduler=False,
    )
    app = create_app(prod_settings)

    class _FailingCtx:
        async def __aenter__(self):
            raise RuntimeError("Your account or project has exceeded the quota.")

        async def __aexit__(self, exc_type, exc_val, exc_tb):
            return False

    fake_primary = AsyncMock()
    fake_primary.begin = lambda: _FailingCtx()
    fake_primary.dispose = AsyncMock()

    fake_worker = AsyncMock()
    fake_worker.adapter = None
    fake_interp = AsyncMock()

    with patch("nexafreight.main.create_engine", return_value=fake_primary), \
         patch("nexafreight.main.get_engine", return_value=fake_primary), \
         patch("nexafreight.main.refresh_parameters", new_callable=AsyncMock), \
         patch("nexafreight.main.get_worker", return_value=fake_worker), \
         patch("nexafreight.main.get_interpolator_worker", return_value=fake_interp), \
         patch("nexafreight.services.land_geometry.fill_road_edge_geometries", new_callable=AsyncMock):
        async with app.router.lifespan_context(app):
            assert app.state.db_fallback_active is True
            assert app.state.db_fallback_empty is True
            fake_primary.dispose.assert_awaited()
            assert get_engine().dialect.name == "sqlite"
            assert get_session_factory().kw["bind"] is get_engine()

            transport = ASGITransport(app=app)
            async with AsyncClient(transport=transport, base_url="http://test") as client:
                ready_resp = await client.get("/readyz")
                assert ready_resp.status_code == 503
                assert ready_resp.json()["reason"] == "fallback_database_empty"

                resp = await client.post(
                    "/api/auth/login",
                    json={"email": "nobody@example.com", "password": "wrong-password"},
                )
                assert resp.status_code == 401

    out = capsys.readouterr().out
    assert "engine rebound" in out
    assert "Local SQLite fallback database is empty" in out

    # After shutdown, override must be cleared.
    assert get_engine() is not app.state.engine


@pytest.mark.asyncio
async def test_aisstream_logs_sanitized_connection_error(caplog: pytest.LogCaptureFixture) -> None:
    """Connection errors must include exception type and message, with API key redacted."""
    secret = "test-ais-secret-token-12345"

    class _FailingWS:
        async def __aenter__(self):
            raise ConnectionRefusedError(f"handshake rejected for key={secret}")

        async def __aexit__(self, exc_type, exc_val, exc_tb):
            return False

    stop_called = False

    async def _sleep_and_stop(delay: float) -> None:
        nonlocal stop_called
        stop_called = True
        adapter._state.is_running = False

    adapter = AISStreamAdapter(
        mmsis=["211281610"],
        api_key=secret,
        connection_factory=lambda *a, **kw: _FailingWS(),
        sleep_fn=_sleep_and_stop,
    )
    adapter._state.is_running = True

    with caplog.at_level(logging.WARNING):
        await adapter._receive_loop(secret)

    assert stop_called
    assert "ConnectionRefusedError" in caplog.text
    assert "<REDACTED>" in caplog.text
    assert secret not in caplog.text


def test_aisstream_refuses_to_start_without_key() -> None:
    """No hardcoded AISStream API key fallback may exist when settings omit the key."""
    empty_settings = Settings(
        _env_file=None,
        jwt_secret=SecretStr("x" * 32),
        aisstream_api_key=None,
    )
    adapter = AISStreamAdapter(mmsis=["211281610"])
    with patch("nexafreight.adapters.feed.aisstream.get_settings", return_value=empty_settings):
        with pytest.raises(RuntimeError, match="no API key configured"):
            adapter._resolve_api_key()


def test_ors_uses_active_heigit_base_url_and_no_hardcoded_key() -> None:
    """ORS endpoints must target api.heigit.org/openrouteservice (old URL returns HTTP 410)."""
    assert ORS_BASE_URL == "https://api.heigit.org/openrouteservice"
    assert _ORS_URL.startswith("https://api.heigit.org/openrouteservice/")

    router_no_key = RoadRouter(api_key=None)
    assert router_no_key._client is None
    fallback = router_no_key.compute((19.0760, 72.8777), (18.5204, 73.8567))
    assert fallback.source == "ROAD_FALLBACK"
    assert fallback.distance_km > 0

    router_with_key = RoadRouter(api_key="dummy-key")
    assert router_with_key.base_url == ORS_BASE_URL
    if router_with_key._client is not None:
        assert router_with_key._client._base_url == ORS_BASE_URL


@pytest.mark.asyncio
async def test_fill_road_edge_geometries_returns_no_key_when_unset() -> None:
    """Without ORS_API_KEY, fill_road_edge_geometries must not use a hardcoded key."""
    empty_settings = Settings(
        _env_file=None,
        jwt_secret=SecretStr("x" * 32),
        ors_api_key=None,
    )
    fake_session = AsyncMock()
    with patch("nexafreight.config.get_settings", return_value=empty_settings):
        stats = await fill_road_edge_geometries(fake_session)
    assert stats["no_key"] is True
    assert stats["filled"] == 0


def test_gemini_remaps_deprecated_models_to_live_model() -> None:
    """Deprecated Gemini 1.5/2.5 names must remap for BOTH primary and fallback models."""
    assert DEFAULT_GEMINI_MODEL == "gemini-3.5-flash-lite"
    for old_model in ("gemini-1.5-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite"):
        adapter = GeminiAdapter(model_name=old_model, fallback_model=old_model, api_key="dummy")
        assert adapter._model_name == "gemini-3.5-flash-lite"
        assert adapter._fallback_model not in ("gemini-1.5-flash", "gemini-2.5-flash", "gemini-2.5-flash-lite")
        assert old_model not in adapter._candidate_models()


def test_eta_quantile_model_serves_road_table_not_default() -> None:
    """ROAD mode must hit LANE_QUANTILES_TABLE['ROAD'] ([0, 1, 2]), not DEFAULT ([-1, 0, 2])."""
    import pandas as pd

    model = EtaQuantileModel()
    model.load("models/eta_quantile")

    pred_dict = model.predict({"shipping_mode": "ROAD", "scheduled_shipping_days": 4.0})
    assert (pred_dict.p10_eta_days, pred_dict.p50_eta_days, pred_dict.p85_eta_days) == (4.0, 5.0, 6.0)
    assert pred_dict.provenance == "DERIVED"

    pred_df = model.predict(pd.DataFrame([{"shipping_mode": "road", "scheduled_shipping_days": 4.0}]))
    assert isinstance(pred_df, list)
    assert (pred_df[0].p10_eta_days, pred_df[0].p50_eta_days, pred_df[0].p85_eta_days) == (4.0, 5.0, 6.0)


@pytest.mark.asyncio
async def test_aisstream_logs_sanitized_server_error(caplog: pytest.LogCaptureFixture) -> None:
    """Server-side JSON error payloads must be logged (redacted) and mark adapter unhealthy."""
    import json

    secret = "ais-secret-key-98765"
    adapter = AISStreamAdapter(mmsis=["211281610"], api_key=secret)
    adapter._state.is_healthy = True

    with caplog.at_level(logging.WARNING):
        await adapter._handle_raw_message(
            json.dumps({"error": f"Invalid API key {secret}"}),
            api_key=secret,
        )

    assert adapter._state.is_healthy is False
    assert "AISStreamAdapter server error" in caplog.text
    assert "<REDACTED>" in caplog.text
    assert secret not in caplog.text


def test_demurrage_tier1_uses_financial_engine_constants() -> None:
    """6 delay days (2 billable days) with 2 containers must bill at tier-1 rate, not 2x legacy $62.50."""
    got = calculate_demurrage(6, DEMURRAGE_FREE_DAYS, DEMURRAGE_DAILY_RATE) * 2
    expected = 2 * (5500.0 / 95.8) * 2
    assert abs(got - expected) < 1e-6
    assert got < 250.0


def test_build_asyncpg_ssl_handles_supabase_pooler_and_other_hosts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Supabase pooler uses encrypted TLS (CERT_NONE); loopback skips TLS; other remote hosts verify via certifi."""
    import ssl
    from nexafreight.database import _build_asyncpg_ssl

    monkeypatch.delenv("DATABASE_SSL_CA", raising=False)
    assert _build_asyncpg_ssl("postgresql+asyncpg://u:p@localhost:5432/db") is None

    sb_ctx = _build_asyncpg_ssl(
        "postgresql+asyncpg://postgres.ref:pw@aws-1-eu-west-1.pooler.supabase.com:6543/postgres"
    )
    assert sb_ctx is not None
    assert sb_ctx.verify_mode == ssl.CERT_NONE
    assert sb_ctx.check_hostname is False

    other_ctx = _build_asyncpg_ssl("postgresql+asyncpg://u:p@ep-example.neon.tech:5432/db")
    assert other_ctx is not None
    assert other_ctx.verify_mode == ssl.CERT_REQUIRED


def test_dataco_country_alias_normalization() -> None:
    """English/ISO country names map cleanly to DataCo Spanish training levels."""
    from nexafreight.api.routes.predictions import _normalize_country_for_dataco

    assert _normalize_country_for_dataco("Germany") == "Alemania"
    assert _normalize_country_for_dataco("United States") == "EE. UU."
    assert _normalize_country_for_dataco("US") == "EE. UU."
    assert _normalize_country_for_dataco("India") == "India"
    assert _normalize_country_for_dataco("Puerto Rico") == "Puerto Rico"



@pytest.mark.asyncio
async def test_readyz_returns_503_immediately_when_all_db_init_failed() -> None:
    """When both primary and SQLite fallback fail (app.state.engine is None), /readyz must not call get_engine()."""
    prod_settings = Settings(
        _env_file=None,
        environment="production",
        database_url_override="postgresql+asyncpg://u:secretpw@ep-dead.neon.tech:5432/neondb",
        jwt_secret=SecretStr("a" * 48),
    )
    app = create_app(prod_settings)
    app.state.engine = None
    app.state.db_init_failed = True

    with patch("nexafreight.database.get_engine", side_effect=AssertionError("must not call get_engine")):
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.get("/readyz")

    assert resp.status_code == 503
    assert resp.json() == {"status": "not_ready", "reason": "database_unavailable"}


@pytest.mark.asyncio
async def test_alert_options_uses_ttl_cache_and_clears(
    client: AsyncClient,
    db_session,
    make_location,
    make_shipment,
    make_order,
    seed_admin_user,
    auth_headers_factory,
) -> None:
    """GET /api/alerts/{id}/options must cache results for repeated requests within TTL."""
    from datetime import UTC, datetime, timedelta
    from nexafreight.api.routes.alerts import clear_options_cache
    from nexafreight.enums import (
        AlertSeverity,
        AlertStatus,
        DecisionAction,
        DisruptionStatus,
        DisruptionType,
        ShipmentStatus,
        TransportMode,
    )
    from nexafreight.models import Alert, Disruption
    from nexafreight.services.reroute_engine import RerouteOption

    clear_options_cache()
    origin = await make_location(locode="NLRTM", name="Rotterdam", country_code="NL", latitude=51.9, longitude=4.5)
    dest = await make_location(locode="DEHAM", name="Hamburg", country_code="DE", latitude=53.55, longitude=9.99)
    shipment = await make_shipment(
        origin=origin,
        destination=dest,
        status=ShipmentStatus.IN_TRANSIT,
        primary_transport_mode=TransportMode.ROAD,
        container_count=1,
    )
    await make_order(order_number="ORD-CACHE-1", shipment=shipment)
    disruption = Disruption(
        shipment_id=shipment.id,
        disruption_type=DisruptionType.VESSEL_DELAY,
        status=DisruptionStatus.ACTIVE,
        description="Test delay",
        detected_at=datetime.now(UTC) - timedelta(hours=1),
    )
    db_session.add(disruption)
    await db_session.flush()
    alert = Alert(
        shipment_id=shipment.id,
        disruption_id=disruption.id,
        severity=AlertSeverity.HIGH,
        status=AlertStatus.OPEN,
        financial_exposure=1000.0,
    )
    db_session.add(alert)
    await db_session.commit()

    fake_option = RerouteOption(
        option_key="ACCEPT_DELAY",
        action=DecisionAction.ACCEPT_DELAY,
        display_name="Accept delay",
        description="Keep current route",
        revised_eta=datetime.now(UTC) + timedelta(days=2),
        cost_delta_usd=0.0,
        sla_penalty_usd=0.0,
        demurrage_usd=0.0,
        carbon_cost_usd=0.0,
        co2_delta_kg=0.0,
        sla_breaches=0,
        total_impact_usd=0.0,
        recommended=True,
    )
    headers = auth_headers_factory(seed_admin_user)
    mock_gen = AsyncMock(return_value=[fake_option])
    try:
        with patch("nexafreight.api.routes.alerts.generate_options", mock_gen):
            r1 = await client.get(f"/api/alerts/{alert.id}/options", headers=headers)
            r2 = await client.get(f"/api/alerts/{alert.id}/options", headers=headers)
            assert r1.status_code == 200
            assert r2.status_code == 200
            assert mock_gen.await_count == 1
            clear_options_cache()
            r3 = await client.get(f"/api/alerts/{alert.id}/options", headers=headers)
            assert r3.status_code == 200
            assert mock_gen.await_count == 2
    finally:
        clear_options_cache()


@pytest.mark.asyncio
async def test_production_lifespan_skips_create_all_and_uses_20s_timeout() -> None:
    """In production, lifespan DB probe must skip Base.metadata.create_all (Alembic owns schema) and allow 20s."""
    import asyncio

    prod_settings = Settings(
        _env_file=None,
        environment="production",
        database_url_override="postgresql+asyncpg://u:p@aws-1-eu-west-1.pooler.supabase.com:5432/postgres",
        jwt_secret=SecretStr("a" * 48),
        enable_ais_listener=False,
        enable_position_interpolator=False,
        enable_disruption_detector=False,
        enable_sla_checker=False,
        enable_background_scheduler=False,
    )
    app = create_app(prod_settings)

    recorded_timeouts: list[float | None] = []
    real_timeout = asyncio.timeout

    def _spy_timeout(delay: float | None):
        recorded_timeouts.append(delay)
        return real_timeout(delay)

    fake_conn = AsyncMock()
    fake_conn.execute = AsyncMock()
    fake_conn.run_sync = AsyncMock()

    class _BeginCtx:
        async def __aenter__(self):
            return fake_conn

        async def __aexit__(self, exc_type, exc_val, exc_tb):
            return False

    fake_primary = AsyncMock()
    fake_primary.begin = lambda: _BeginCtx()
    fake_primary.dispose = AsyncMock()

    fake_worker = AsyncMock()
    fake_worker.adapter = None
    fake_interp = AsyncMock()

    with patch("nexafreight.main.asyncio.timeout", side_effect=_spy_timeout), \
         patch("nexafreight.main.create_engine", return_value=fake_primary), \
         patch("nexafreight.main.get_engine", return_value=fake_primary), \
         patch("nexafreight.main.refresh_parameters", new_callable=AsyncMock), \
         patch("nexafreight.main.get_worker", return_value=fake_worker), \
         patch("nexafreight.main.get_interpolator_worker", return_value=fake_interp), \
         patch("nexafreight.services.land_geometry.fill_road_edge_geometries", new_callable=AsyncMock):
        async with app.router.lifespan_context(app):
            assert app.state.db_fallback_active is False
            fake_conn.execute.assert_awaited()
            fake_conn.run_sync.assert_not_awaited()
            assert 20.0 in recorded_timeouts


@pytest.mark.asyncio
async def test_shipment_financials_skips_replaced_legs(
    client: AsyncClient,
    db_session,
    make_location,
    make_shipment,
    make_order,
    make_leg,
    seed_admin_user,
    auth_headers_factory,
) -> None:
    """GET /api/shipments/{id}/financials must exclude REPLACED legs so rerouted shipments are not double-counted."""
    from datetime import UTC, datetime, timedelta
    from nexafreight.enums import LegStatus, ShipmentStatus, TransportMode
    from nexafreight.services.financial_engine import (
        CARBON_COST_PER_KG,
        calculate_freight_cost,
    )

    now = datetime.now(UTC)
    loc_a = await make_location(locode="INJNP", name="Origin", country_code="IN", latitude=19.0, longitude=72.9)
    loc_b = await make_location(locode="NLRTM", name="Dest", country_code="NL", latitude=51.9, longitude=4.5)
    sh = await make_shipment(
        origin=loc_a,
        destination=loc_b,
        status=ShipmentStatus.IN_TRANSIT,
        primary_transport_mode=TransportMode.SEA,
        container_count=1,
    )
    await make_order(
        order_number="ORD-REPL-1",
        shipment=sh,
        revenue=10000.0,
        shipping_cost=500.0,
        sla_deadline=now + timedelta(days=20),
    )
    leg_active = await make_leg(
        shipment_id=sh.id,
        sequence_number=1,
        mode=TransportMode.SEA,
        status=LegStatus.IN_PROGRESS,
        origin=loc_a,
        destination=loc_b,
        planned_departure=now - timedelta(days=2),
        planned_arrival=now + timedelta(days=5),
    )
    leg_active.distance_km = 1000.0
    leg_active.co2_kg = 112.0
    leg_replaced = await make_leg(
        shipment_id=sh.id,
        sequence_number=2,
        mode=TransportMode.AIR,
        status=LegStatus.REPLACED,
        origin=loc_a,
        destination=loc_b,
        planned_departure=now - timedelta(days=2),
        planned_arrival=now + timedelta(days=1),
    )
    leg_replaced.distance_km = 5000.0
    leg_replaced.co2_kg = 42140.0
    await db_session.commit()

    headers = auth_headers_factory(seed_admin_user)
    resp = await client.get(f"/api/shipments/{sh.id}/financials", headers=headers)
    assert resp.status_code == 200, resp.text
    pnl = resp.json()["pnl"]
    expected_freight = round(calculate_freight_cost(1000.0, 14.0, "SEA"), 2)
    expected_carbon = round(112.0 * CARBON_COST_PER_KG, 2)
    assert pnl["freight_cost_usd"] == expected_freight
    assert pnl["carbon_cost_usd"] == expected_carbon


def test_reroute_engine_has_no_invalid_decision_action_divert() -> None:
    """DecisionAction has no DIVERT member; recovery options must use DecisionAction.REROUTE."""
    import inspect
    from nexafreight.services import reroute_engine

    src = inspect.getsource(reroute_engine)
    assert "DecisionAction.DIVERT" not in src
    assert "DecisionAction.REROUTE" in src


@pytest.mark.asyncio
async def test_recovery_option_deltas_carbon_no_persist_and_executable_template(
    db_session,
    make_location,
    make_shipment,
    make_order,
    make_leg,
) -> None:
    """RECOVERY_PLAN options must use persist=False, price carbon/deltas consistently, and include executable route_template legs."""
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace
    from nexafreight.enums import AlertSeverity, AlertStatus, LegStatus, TransportMode
    from nexafreight.models import Alert, Disruption
    from nexafreight.services.financial_engine import (
        calculate_co2_cost,
        calculate_co2_kg,
        calculate_freight_cost,
    )
    from nexafreight.services.reroute_engine import _create_recovery_options

    now = datetime.now(UTC)
    loc_a = await make_location(locode="INJNP", name="Nhava Sheva", country_code="IN", latitude=19.0, longitude=72.9)
    loc_b = await make_location(locode="NLRTM", name="Rotterdam", country_code="NL", latitude=51.9, longitude=4.5)
    sh = await make_shipment(
        origin=loc_a,
        destination=loc_b,
        status="IN_TRANSIT",
        primary_transport_mode=TransportMode.SEA,
        container_count=1,
    )
    leg = await make_leg(
        shipment_id=sh.id,
        sequence_number=1,
        mode=TransportMode.SEA,
        status=LegStatus.PLANNED,
        origin=loc_a,
        destination=loc_b,
        planned_departure=now - timedelta(days=1),
        planned_arrival=now + timedelta(days=10),
    )
    leg.distance_km = 1000.0
    order = await make_order(
        order_number="ORD-REC-TEST",
        shipment=sh,
        revenue=20_000.0,
        shipping_cost=1_000.0,
        sla_deadline=now + timedelta(days=15),
    )
    dis = Disruption(
        shipment_id=sh.id,
        disruption_type="PORT_CONGESTION",
        status="ACTIVE",
        description="test",
        detected_at=now,
    )
    db_session.add(dis)
    await db_session.flush()
    alert = Alert(
        disruption_id=dis.id,
        shipment_id=sh.id,
        severity=AlertSeverity.HIGH,
        status=AlertStatus.OPEN,
        financial_exposure=1000.0,
        sla_breach_details_json="{}",
    )
    db_session.add(alert)
    await db_session.commit()
    await db_session.refresh(sh, ["legs", "orders", "origin", "destination"])

    captured: dict = {}

    class _FakePlanner:
        async def plan(self, **kwargs):
            captured.update(kwargs)
            return [
                SimpleNamespace(
                    rank=1,
                    total_cost_usd=500.0,
                    total_time_h=200.0,
                    total_co2_kg=300.0,
                    reliability_score=0.92,
                    objective_weights={"cost": 0.4, "time": 0.4, "co2": 0.2},
                    legs=[
                        SimpleNamespace(
                            mode="AIR",
                            to_locode="NLRTM",
                            arrival_at=now + timedelta(days=8),
                        )
                    ],
                )
            ]

    with patch("nexafreight.services.planner.get_planner", return_value=_FakePlanner()):
        opts = await _create_recovery_options(alert, sh, [order], db_session, now)

    assert captured["persist"] is False
    assert len(opts) == 1
    opt = opts[0]
    weight_t = 14.0
    base_freight = calculate_freight_cost(1000.0, weight_t, "SEA")
    base_co2 = calculate_co2_kg(1000.0, weight_t, "SEA")
    expected_cost_delta = 500.0 - base_freight
    expected_co2_delta = 300.0 - base_co2
    expected_carbon = calculate_co2_cost(expected_co2_delta)
    assert opt.cost_delta_usd == pytest.approx(expected_cost_delta)
    assert opt.co2_delta_kg == pytest.approx(expected_co2_delta)
    assert opt.carbon_cost_usd == pytest.approx(expected_carbon)
    assert opt.total_impact_usd == pytest.approx(
        round(opt.cost_delta_usd + opt.sla_penalty_usd + opt.demurrage_usd + opt.carbon_cost_usd, 2)
    )
    assert opt.route_template is not None
    assert opt.route_template["legs"] == [{"mode": "AIR", "to": "NLRTM"}]
    assert "seed=None" not in " ".join(opt.assumptions)


@pytest.mark.asyncio
async def test_analytics_scorecard_summary_and_delivered_sla_authenticity(
    client: AsyncClient,
    db_session,
    make_location,
    make_shipment,
    make_order,
    make_leg,
    seed_admin_user,
    auth_headers_factory,
) -> None:
    """Scorecard must surface real freight/carbon; summary must populate locodes and filter HISTORICAL alerts; SLA must freeze DELIVERED days_to_deadline."""
    from datetime import UTC, datetime, timedelta
    from nexafreight.enums import AlertSeverity, AlertStatus, LegStatus, Provenance, ShipmentStatus, TransportMode
    from nexafreight.models import Alert, Disruption
    from nexafreight.services.financial_engine import CARBON_COST_PER_KG, calculate_freight_cost

    now = datetime.now(UTC)
    loc_a = await make_location(locode="INMUN", name="Mundra", country_code="IN", latitude=22.8, longitude=69.7)
    loc_b = await make_location(locode="DEHAM", name="Hamburg", country_code="DE", latitude=53.5, longitude=10.0)

    sh = await make_shipment(
        origin=loc_a,
        destination=loc_b,
        status=ShipmentStatus.DELIVERED,
        primary_transport_mode=TransportMode.SEA,
        container_count=1,
        provenance=Provenance.DERIVED,
    )
    leg = await make_leg(
        shipment_id=sh.id,
        sequence_number=1,
        mode=TransportMode.SEA,
        status=LegStatus.COMPLETED,
        origin=loc_a,
        destination=loc_b,
        planned_departure=now - timedelta(days=50),
        planned_arrival=now - timedelta(days=30),
    )
    leg.distance_km = 2000.0
    leg.co2_kg = 224.0
    await make_order(
        order_number="ORD-AUTH-1",
        shipment=sh,
        revenue=15_000.0,
        shipping_cost=1_000.0,
        sla_deadline=now - timedelta(days=25),
    )

    sh_hist = await make_shipment(
        origin=loc_a,
        destination=loc_b,
        status=ShipmentStatus.DELIVERED,
        primary_transport_mode=TransportMode.SEA,
        container_count=1,
        provenance=Provenance.HISTORICAL,
    )
    dis_hist = Disruption(
        shipment_id=sh_hist.id,
        disruption_type="PORT_CONGESTION",
        status="ACTIVE",
        description="hist",
        detected_at=now,
    )
    db_session.add(dis_hist)
    await db_session.flush()
    db_session.add(
        Alert(
            disruption_id=dis_hist.id,
            shipment_id=sh_hist.id,
            severity=AlertSeverity.LOW,
            status=AlertStatus.OPEN,
            financial_exposure=0.0,
            sla_breach_details_json="{}",
        )
    )
    await db_session.commit()

    headers = auth_headers_factory(seed_admin_user)

    sc = (await client.get("/api/analytics/scorecard", headers=headers)).json()
    row = next(r for r in sc["rows"] if r["shipment_id"] == sh.id)
    exp_freight = round(calculate_freight_cost(2000.0, 14.0, "SEA"), 2)
    exp_carbon = round(224.0 * CARBON_COST_PER_KG, 2)
    assert row["freight_cost_usd"] == exp_freight
    assert row["carbon_cost_usd"] == exp_carbon
    assert row["total_costs_usd"] == pytest.approx(
        row["shipping_cost_usd"]
        + row["sla_penalty_usd"]
        + row["demurrage_usd"]
        + row["freight_cost_usd"]
        + row["carbon_cost_usd"],
        abs=0.02,
    )
    assert row["margin_usd"] + row["total_costs_usd"] == pytest.approx(row["revenue_usd"], abs=0.02)

    sm = (await client.get("/api/analytics/summary", headers=headers)).json()
    assert sm["open_alerts"] == 0
    sh_sm = next(s for s in sm["shipments"] if s["id"] == sh.id)
    assert sh_sm["origin"] == "INMUN"
    assert sh_sm["destination"] == "DEHAM"

    sla = (await client.get("/api/analytics/sla", headers=headers)).json()
    sla_row = next(r for r in sla["rows"] if r["shipment_id"] == sh.id)
    # Delivered 5 days BEFORE deadline -> +5.0 (not drifting negative vs now)
    assert sla_row["days_to_deadline"] == pytest.approx(5.0, abs=0.1)


@pytest.mark.asyncio
async def test_lifespan_when_all_db_init_fails_skips_dead_engine_calls(tmp_path: Path) -> None:
    """When both primary and SQLite fallback fail in production, lifespan must not touch get_session_factory or dispose_engine()."""
    prod_settings = Settings(
        _env_file=None,
        environment="production",
        database_url_override="postgresql+asyncpg://u:secretpw@ep-dead.neon.tech:5432/neondb",
        database_path=tmp_path / "fb.db",
        jwt_secret=SecretStr("a" * 48),
        enable_ais_listener=False,
        enable_position_interpolator=False,
        enable_background_scheduler=True,
        enable_disruption_detector=True,
        enable_sla_checker=True,
    )
    app = create_app(prod_settings)

    class _FailingCtx:
        async def __aenter__(self):
            raise RuntimeError("primary dead")

        async def __aexit__(self, exc_type, exc_val, exc_tb):
            return False

    fake_primary = AsyncMock()
    fake_primary.begin = lambda: _FailingCtx()
    fake_primary.dispose = AsyncMock()

    fake_worker = AsyncMock()
    fake_worker.adapter = None
    fake_interp = AsyncMock()

    with patch("nexafreight.main.create_engine", return_value=fake_primary), \
         patch("nexafreight.main.get_engine", return_value=fake_primary), \
         patch("sqlalchemy.ext.asyncio.create_async_engine", side_effect=OSError("disk full")), \
         patch("nexafreight.database.get_session_factory", side_effect=AssertionError("must not call get_session_factory")), \
         patch("nexafreight.main.dispose_engine", side_effect=AssertionError("must not call dispose_engine when engine is None")), \
         patch("nexafreight.main.get_worker", return_value=fake_worker), \
         patch("nexafreight.main.get_interpolator_worker", return_value=fake_interp):
        async with app.router.lifespan_context(app):
            assert app.state.db_init_failed is True
            assert app.state.engine is None
            assert app.state.operational_scheduler is None
            assert app.state.bootstrap_task is None


@pytest.mark.asyncio
async def test_position_interpolator_caches_empty_active_legs_and_skips_cleanup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Empty active legs must be cached for TTL without re-querying DB or running stale cleanup when persistence is off."""
    from unittest.mock import MagicMock
    from nexafreight.workers import position_interpolator as interp

    prod_settings = Settings(
        _env_file=None,
        environment="production",
        jwt_secret=SecretStr("a" * 48),
        enable_position_db_persistence=False,
    )
    session_mock = AsyncMock()
    session_mock.commit = AsyncMock()
    ctx = MagicMock()
    ctx.__aenter__ = AsyncMock(return_value=session_mock)
    ctx.__aexit__ = AsyncMock(return_value=False)
    factory_mock = MagicMock(return_value=ctx)

    query_mock = AsyncMock(return_value=[])
    cleanup_mock = AsyncMock()

    import sys
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.delitem(sys.modules, "pytest", raising=False)
    interp.invalidate_active_legs_cache()
    try:
        with patch("nexafreight.workers.position_interpolator.get_settings", return_value=prod_settings), \
             patch("nexafreight.workers.position_interpolator.get_session_factory", return_value=factory_mock), \
             patch("nexafreight.workers.position_interpolator._query_active_legs", query_mock), \
             patch("nexafreight.workers.position_interpolator._cleanup_stale_positions", cleanup_mock):
            # First run: cache cold -> queries DB once, gets [], does NOT run cleanup or commit.
            await interp._run_interpolation_job()
            assert query_mock.await_count == 1
            assert cleanup_mock.await_count == 0
            assert session_mock.commit.await_count == 0

            # Second run within TTL: cache warm with empty [] -> must NOT query DB again.
            await interp._run_interpolation_job()
            assert query_mock.await_count == 1
            assert factory_mock.call_count == 1

            # After invalidation: cache cold again -> queries DB once more.
            interp.invalidate_active_legs_cache()
            await interp._run_interpolation_job()
            assert query_mock.await_count == 2
            assert cleanup_mock.await_count == 0
    finally:
        interp.invalidate_active_legs_cache()


@pytest.mark.asyncio
async def test_disruption_detector_skips_leg_without_position_report(
    db_session,
    make_shipment,
    make_leg,
) -> None:
    """Without PositionReport telemetry, vessel delay scan must skip the leg instead of fabricating 0.0 progress."""
    import json
    from datetime import UTC, datetime, timedelta
    from nexafreight.enums import LegStatus, Provenance, TransportMode
    from nexafreight.workers import disruption_detector as dd_worker

    now = datetime.now(UTC)
    sh = await make_shipment(status="IN_TRANSIT", primary_transport_mode=TransportMode.SEA)
    geom = json.dumps({"type": "LineString", "coordinates": [[0.0, 0.0], [10.0, 0.0]]})
    leg = await make_leg(
        shipment_id=sh.id,
        sequence_number=1,
        mode=TransportMode.SEA,
        status=LegStatus.IN_PROGRESS,
        route_geometry=geom,
        planned_departure=now - timedelta(hours=50),
        planned_arrival=now + timedelta(hours=50),
    )
    await db_session.commit()

    # No PositionReport -> must NOT fabricate 0.0 or raise a delay alert.
    summary_empty = await dd_worker.check_vessel_delays(db_session, now=now)
    assert summary_empty == {
        "legs_scanned": 1,
        "on_track": 1,
        "alerts_created": 0,
        "skipped": 0,
    }
    assert not hasattr(dd_worker, "_simulate_live_progress")

    # Add PositionReport at 5% progress (vs 50% planned -> 45% gap) -> computes real progress.
    db_session.add(
        PositionReport(
            leg_id=leg.id,
            asset_type="SEA",
            latitude=0.0,
            longitude=0.5,
            reported_at=now,
            provenance=Provenance.SIMULATED,
        )
    )
    await db_session.commit()

    progress = await dd_worker._compute_progress_from_position(db_session, leg)
    assert progress == pytest.approx(0.05, abs=0.01)

    # Injectable progress_fn must still override telemetry cleanly.
    summary_injected = await dd_worker.check_vessel_delays(
        db_session, now=now, progress_fn=lambda _leg: 0.55
    )
    assert summary_injected == {
        "legs_scanned": 1,
        "on_track": 1,
        "alerts_created": 0,
        "skipped": 0,
    }


def test_configurable_worker_scheduler_intervals() -> None:
    """register_jobs() must honor configured interval settings and reject values < 1."""
    from unittest.mock import MagicMock
    from pydantic import ValidationError
    from nexafreight.workers import disruption_detector as dd_worker
    from nexafreight.workers import sla_monitor as sla_worker

    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            jwt_secret=SecretStr("x" * 32),
            disruption_detector_interval_minutes=0,
        )
    with pytest.raises(ValidationError):
        Settings(
            _env_file=None,
            jwt_secret=SecretStr("x" * 32),
            sla_monitor_interval_minutes=-5,
        )

    custom_settings = Settings(
        _env_file=None,
        jwt_secret=SecretStr("x" * 32),
        disruption_detector_interval_minutes=60,
        sla_monitor_interval_minutes=45,
    )

    dd_scheduler = MagicMock()
    sla_scheduler = MagicMock()
    with patch("nexafreight.workers.disruption_detector.get_settings", return_value=custom_settings), \
         patch("nexafreight.workers.sla_monitor.get_settings", return_value=custom_settings):
        dd_worker.register_jobs(dd_scheduler, MagicMock())
        sla_worker.register_jobs(sla_scheduler, MagicMock())

    vessel_call = next(
        c for c in dd_scheduler.add_job.call_args_list
        if c.kwargs.get("id") == f"{dd_worker.JOB_ID}_vessel_delay"
    )
    assert vessel_call.kwargs["minutes"] == 60

    sla_call = sla_scheduler.add_job.call_args
    assert sla_call.kwargs["id"] == sla_worker.JOB_ID
    assert sla_call.kwargs["minutes"] == 45


@pytest.mark.asyncio
async def test_get_plan_is_strictly_read_only(db_session) -> None:
    """Repeated GET /api/v1/plan calls must never insert route_plans or route_legs rows."""
    from sqlalchemy import func, select
    from nexafreight.api.routes.plan import list_route_plans
    from nexafreight.models.route_plan import RouteLegRecord, RoutePlanRecord

    before_plans = (await db_session.execute(select(func.count()).select_from(RoutePlanRecord))).scalar_one()
    before_legs = (await db_session.execute(select(func.count()).select_from(RouteLegRecord))).scalar_one()

    fake_user = AsyncMock(role="OPERATOR")
    for _ in range(3):
        resp = await list_route_plans(
            shipment_id="806860f2-2fec-4297-b544-91a986002fc3",
            plan_type=None,
            db=db_session,
            current_user=fake_user,
        )
        assert resp.shipment_id == "806860f2-2fec-4297-b544-91a986002fc3"

    after_plans = (await db_session.execute(select(func.count()).select_from(RoutePlanRecord))).scalar_one()
    after_legs = (await db_session.execute(select(func.count()).select_from(RouteLegRecord))).scalar_one()
    assert after_plans == before_plans
    assert after_legs == before_legs


@pytest.mark.asyncio
async def test_vessel_delay_dedup_and_stale_position_skip(db_session) -> None:
    """check_vessel_delays must deduplicate ACTIVE disruptions and skip stale PositionReports."""
    from datetime import UTC, datetime, timedelta
    from sqlalchemy import func, select
    from nexafreight.enums import LegStatus, LocationType, Provenance, ShipmentStatus, TransportMode
    from nexafreight.models.disruption import Disruption
    from nexafreight.models.leg import Leg
    from nexafreight.models.location import Location
    from nexafreight.models.shipment import Shipment
    from nexafreight.workers import disruption_detector as dd_worker

    now = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)
    orig = Location(locode="ZZO1", name="Orig", country_code="ZZ", location_type=LocationType.PORT, latitude=0.0, longitude=0.0)
    dest = Location(locode="ZZD1", name="Dest", country_code="ZZ", location_type=LocationType.PORT, latitude=0.0, longitude=10.0)
    db_session.add_all([orig, dest])
    await db_session.flush()

    ship = Shipment(
        id="sim-dedup-ship-001",
        origin_id=orig.id,
        destination_id=dest.id,
        primary_transport_mode=TransportMode.SEA,
        cargo_class="GENERAL",
        container_count=2,
        status=ShipmentStatus.IN_TRANSIT,
        planned_departure=now - timedelta(hours=10),
        strictest_sla_deadline=now + timedelta(hours=10),
        provenance=Provenance.SIMULATED,
    )
    db_session.add(ship)
    await db_session.flush()

    leg = Leg(
        shipment_id=ship.id,
        sequence_number=1,
        route_version=1,
        transport_mode=TransportMode.SEA,
        status=LegStatus.IN_PROGRESS,
        origin_id=orig.id,
        destination_id=dest.id,
        planned_departure=now - timedelta(hours=10),
        actual_departure=now - timedelta(hours=10),
        planned_arrival=now + timedelta(hours=10),
        distance_km=1100.0,
        co2_kg=100.0,
        provenance=Provenance.SIMULATED,
    )
    db_session.add(leg)
    await db_session.flush()

    # Stale report (10h old) must be ignored.
    stale_rep = PositionReport(
        leg_id=leg.id,
        asset_type="SEA",
        latitude=0.0,
        longitude=0.2,
        reported_at=now - timedelta(hours=10),
        provenance=Provenance.SIMULATED,
    )
    db_session.add(stale_rep)
    await db_session.commit()

    assert await dd_worker._compute_progress_from_position(db_session, leg, now=now) is None

    # Fresh delayed report triggers exactly 1 ACTIVE disruption across 2 sweeps.
    db_session.add(
        PositionReport(
            leg_id=leg.id,
            asset_type="SEA",
            latitude=0.0,
            longitude=0.2,
            reported_at=now - timedelta(minutes=15),
            provenance=Provenance.SIMULATED,
        )
    )
    await db_session.commit()

    first = await dd_worker.check_vessel_delays(db_session, now=now)
    second = await dd_worker.check_vessel_delays(db_session, now=now)
    assert first["alerts_created"] == 1
    assert second["alerts_created"] == 0
    assert second["skipped"] == 1
    cnt = (await db_session.execute(select(func.count()).select_from(Disruption).where(Disruption.shipment_id == ship.id))).scalar_one()
    assert cnt == 1


@pytest.mark.asyncio
async def test_gdacs_filters_orange_and_red_only(db_session) -> None:
    """run_gdacs must persist only ORANGE and RED alert levels, skipping GREEN noise."""
    from sqlalchemy import select
    from nexafreight.jobs.gdacs import run_gdacs
    from nexafreight.models.external_event import ExternalEvent

    fake_payload = {
        "features": [
            {"properties": {"eventid": "g1", "alertlevel": "GREEN", "eventtypecode": "EQ", "eventname": "Minor"}, "geometry": {"coordinates": [10.0, 20.0]}},
            {"properties": {"eventid": "o1", "alertlevel": "ORANGE", "eventtypecode": "TC", "eventname": "Cyclone"}, "geometry": {"coordinates": [70.0, 15.0]}},
            {"properties": {"eventid": "r1", "alertlevel": "RED", "eventtypecode": "FL", "eventname": "Flood"}, "geometry": {"coordinates": [80.0, 22.0]}},
        ]
    }
    with patch("nexafreight.jobs.gdacs.get_json", new=AsyncMock(return_value=fake_payload)):
        summary = await run_gdacs(db_session)

    assert "2 new" in summary
    stored_ids = {r[0] for r in (await db_session.execute(select(ExternalEvent.external_id))).all()}
    assert stored_ids == {"o1", "r1"}


@pytest.mark.asyncio
async def test_retention_prune_trims_only_aged_rows(db_session) -> None:
    """run_retention_prune must remove aged rows while keeping fresh records intact."""
    from datetime import UTC, datetime, timedelta
    from sqlalchemy import select
    from nexafreight.jobs.runner import run_retention_prune
    from nexafreight.models.external_event import ExternalEvent

    now = datetime.now(UTC)
    db_session.add_all([
        ExternalEvent(source="GDACS", external_id="old-1", event_type="EQ", title="Old", severity="RED", fetched_at=now - timedelta(days=120), provenance="REAL"),
        ExternalEvent(source="GDACS", external_id="new-1", event_type="EQ", title="New", severity="RED", fetched_at=now - timedelta(days=5), provenance="REAL"),
    ])
    await db_session.commit()

    summary = await run_retention_prune(db_session)
    assert "external_events=1" in summary
    remaining = {r[0] for r in (await db_session.execute(select(ExternalEvent.external_id))).all()}
    assert remaining == {"new-1"}


def test_supabase_pooler_uses_bounded_pool_while_neon_uses_nullpool() -> None:
    """Supabase production pooler must reuse a small warm pool; Neon keeps NullPool."""
    from sqlalchemy.pool import NullPool

    from nexafreight.database import create_engine

    supa_settings = Settings(
        _env_file=None,
        environment="production",
        database_url_override="postgresql+asyncpg://u:p@aws-1-eu-west-1.pooler.supabase.com:6543/postgres",
        jwt_secret=SecretStr("s" * 40),
    )
    neon_settings = Settings(
        _env_file=None,
        environment="production",
        database_url_override="postgresql+asyncpg://u:p@ep-cool-pooler.us-east-2.aws.neon.tech:5432/neondb",
        jwt_secret=SecretStr("n" * 40),
    )
    supa_engine = create_engine(supa_settings)
    neon_engine = create_engine(neon_settings)
    try:
        assert not isinstance(supa_engine.sync_engine.pool, NullPool)
        assert supa_engine.sync_engine.pool.size() == 3
        assert isinstance(neon_engine.sync_engine.pool, NullPool)
    finally:
        supa_engine.sync_engine.dispose()
        neon_engine.sync_engine.dispose()


@pytest.mark.asyncio
async def test_analytics_ttl_cache_avoids_repeat_queries_and_clears(
    client,
    seed_admin_user,
    auth_headers_factory,
) -> None:
    """Analytics summary must hit the 60s TTL cache on repeat calls and reset cleanly."""
    from nexafreight.api.routes.analytics import clear_analytics_cache

    clear_analytics_cache()
    headers = auth_headers_factory(seed_admin_user)
    try:
        r1 = await client.get("/api/analytics/summary", headers=headers)
        assert r1.status_code == 200
        with patch("nexafreight.api.routes.analytics.select", side_effect=AssertionError("should use cache")):
            r2 = await client.get("/api/analytics/summary", headers=headers)
        assert r2.status_code == 200
        assert r2.json() == r1.json()
        clear_analytics_cache()
        r3 = await client.get("/api/analytics/summary", headers=headers)
        assert r3.status_code == 200
    finally:
        clear_analytics_cache()



