"""One-shot SQLite -> PostgreSQL data migrator for NexaFreight.

Copies rows from a local SQLite database (e.g. ``backend/data/nexafreight.db``)
into an ALREADY-MIGRATED PostgreSQL database (after ``alembic upgrade head``),
preserving foreign-key order, converting SQLite storage types to native Postgres
types, resetting integer PK sequences, and verifying exact row-count parity.

Never prints credentials or raw connection strings.

Usage (Windows PowerShell 5.1):
    Set-Location backend
    .\\.venv\\Scripts\\python.exe scripts\\migrate_sqlite_to_postgres.py --dry-run

    $env:DATABASE_URL = Read-Host "Enter Supabase Session pooler URL (port 5432)"
    .\\.venv\\Scripts\\python.exe scripts\\migrate_sqlite_to_postgres.py
    Remove-Item Env:DATABASE_URL
"""

from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
from datetime import UTC, datetime, date
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from sqlalchemy import (
    JSON,
    Boolean,
    Date,
    DateTime,
    Integer,
    BigInteger,
    SmallInteger,
    create_engine,
    inspect,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.pool import NullPool

from nexafreight.models.base import Base

DEFAULT_SQLITE_PATH = Path(__file__).resolve().parent.parent / "data" / "nexafreight.db"
BATCH_SIZE = 1000
ALEMBIC_SEED_TABLES: frozenset[str] = frozenset(
    {
        "locations",
        "network_nodes",
        "parameter_empirical",
        "parameter_policy",
        "network_edges",
        "transshipment_links",
        "edge_schedules",
    }
)


def _normalize_sync_pg_url(raw_url: str) -> str:
    """Upgrade postgres://, postgresql://, or postgresql+asyncpg:// to psycopg2 + sslmode=require."""
    cleaned = raw_url.strip()
    scheme, sep, remainder = cleaned.partition("://")
    if not sep:
        raise ValueError("DATABASE_URL is not a valid URL.")
    s = scheme.lower()
    if s in ("postgres", "postgresql", "postgresql+asyncpg", "postgresql+psycopg2"):
        host_part, _, query = remainder.partition("?")
        if "sslmode=" in query.lower():
            return f"postgresql+psycopg2://{host_part}?{query}"
        if "localhost" in host_part or "127.0.0.1" in host_part:
            return f"postgresql+psycopg2://{host_part}" + (f"?{query}" if query else "")
        return f"postgresql+psycopg2://{host_part}?sslmode=require"
    raise ValueError(f"Unsupported target dialect: {scheme}")


def _safe_target_label(url: str) -> str:
    parsed = urlsplit(url)
    host = parsed.hostname or "unknown"
    port = f":{parsed.port}" if parsed.port else ""
    db_name = (parsed.path or "").lstrip("/") or "unknown"
    return f"{parsed.scheme} (host={host}{port}, db={db_name})"


def _coerce_value(val: Any, col_type: Any, *, table_name: str, col_name: str) -> Any:
    """Convert a SQLite raw value to match the SQLAlchemy/PostgreSQL column type."""
    if val is None:
        return None

    if isinstance(col_type, Boolean):
        if isinstance(val, bool):
            return val
        if isinstance(val, (int, float)):
            return bool(val)
        if isinstance(val, str):
            low = val.strip().lower()
            if low in ("1", "true", "t", "yes"):
                return True
            if low in ("0", "false", "f", "no"):
                return False
        raise ValueError(f"Cannot coerce boolean for {table_name}.{col_name}: {val!r}")

    if isinstance(col_type, (JSON, JSONB)):
        if isinstance(val, (dict, list)):
            return val
        if isinstance(val, str):
            return json.loads(val)
        return val

    if isinstance(col_type, DateTime):
        if isinstance(val, datetime):
            dt = val
        elif isinstance(val, str):
            text_val = val.strip().replace("Z", "+00:00")
            dt = datetime.fromisoformat(text_val)
        else:
            raise ValueError(f"Cannot coerce datetime for {table_name}.{col_name}: {val!r}")
        if getattr(col_type, "timezone", False) and dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt

    if isinstance(col_type, Date) and not isinstance(col_type, DateTime):
        if isinstance(val, date) and not isinstance(val, datetime):
            return val
        if isinstance(val, datetime):
            return val.date()
        if isinstance(val, str):
            return date.fromisoformat(val.strip()[:10])
        raise ValueError(f"Cannot coerce date for {table_name}.{col_name}: {val!r}")

    return val


def _read_sqlite_table_names(sqlite_conn: sqlite3.Connection) -> set[str]:
    cur = sqlite_conn.execute("SELECT name FROM sqlite_master WHERE type='table'")
    return {row[0] for row in cur.fetchall()}


def _table_plan(sqlite_conn: sqlite3.Connection) -> list[tuple[Any, list[str], int]]:
    """Return (Table, common_columns, row_count) in FK dependency order."""
    sqlite_tables = _read_sqlite_table_names(sqlite_conn)
    plan: list[tuple[Any, list[str], int]] = []
    for table in Base.metadata.sorted_tables:
        if table.name not in sqlite_tables:
            continue
        sq_cols = {
            row[1]
            for row in sqlite_conn.execute(f'PRAGMA table_info("{table.name}")').fetchall()
        }
        common_cols = [c.name for c in table.columns if c.name in sq_cols]
        if not common_cols:
            continue
        count = int(
            sqlite_conn.execute(f'SELECT COUNT(*) FROM "{table.name}"').fetchone()[0]
        )
        plan.append((table, common_cols, count))
    return plan


def _fk_specs_for_table(table: Any) -> list[tuple[str, str, str]]:
    """Return (local_col, parent_table, parent_col) tuples for a table."""
    specs: list[tuple[str, str, str]] = []
    for fk in table.foreign_keys:
        specs.append((fk.parent.name, fk.column.table.name, fk.column.name))
    return specs


def _row_has_orphan_fk(
    row_dict: dict[str, Any],
    fk_specs: list[tuple[str, str, str]],
    loaded_pks: dict[tuple[str, str], set[Any]],
) -> bool:
    for local_col, parent_table, parent_col in fk_specs:
        val = row_dict.get(local_col)
        if val is None:
            continue
        valid_vals = loaded_pks.get((parent_table, parent_col))
        if valid_vals is None or val not in valid_vals:
            return True
    return False


def _validate_dry_run(
    sqlite_conn: sqlite3.Connection,
    plan: list[tuple[Any, list[str], int]],
    *,
    skip_orphans: bool = False,
) -> int:
    total_ok = 0
    total_skipped = 0
    loaded_pks: dict[tuple[str, str], set[Any]] = {}
    print(f"{'table':<28} {'src':>10} {'kept':>10} {'orphans':>8}  status")
    print("-" * 70)
    for table, cols, count in plan:
        col_sql = ", ".join(f'"{c}"' for c in cols)
        col_types = {c.name: c.type for c in table.columns}
        fk_specs = _fk_specs_for_table(table)
        tracked_cols = {
            fk.column.name
            for t, _, _ in plan
            for fk in t.foreign_keys
            if fk.column.table.name == table.name
        }
        for col in tracked_cols:
            loaded_pks.setdefault((table.name, col), set())

        cur = sqlite_conn.execute(f'SELECT {col_sql} FROM "{table.name}"')  # noqa: S608
        kept = 0
        skipped = 0
        while True:
            rows = cur.fetchmany(BATCH_SIZE)
            if not rows:
                break
            for row in rows:
                rec = {
                    col_name: _coerce_value(
                        raw_val,
                        col_types[col_name],
                        table_name=table.name,
                        col_name=col_name,
                    )
                    for col_name, raw_val in zip(cols, row, strict=True)
                }
                if skip_orphans and _row_has_orphan_fk(rec, fk_specs, loaded_pks):
                    skipped += 1
                    continue
                for col in tracked_cols:
                    if rec.get(col) is not None:
                        loaded_pks[(table.name, col)].add(rec[col])
                kept += 1
        total_ok += kept
        total_skipped += skipped
        seen = kept + skipped
        if seen != count:
            print(
                f"Warning: {table.name} dry-run cursor saw {seen} rows vs initial snapshot count {count}.",
                file=sys.stderr,
            )
        status = f"OK (skipped {skipped})" if skipped else "OK"
        print(f"{table.name:<28} {seen:>10,} {kept:>10,} {skipped:>8,}  {status}")
    print("-" * 70)
    print(f"{'TOTAL':<28} {total_ok + total_skipped:>10,} {total_ok:>10,} {total_skipped:>8,}")
    return 0


def _reset_pg_sequence(pg_conn: Any, table: Any) -> None:
    pk_cols = list(table.primary_key.columns)
    if len(pk_cols) != 1:
        return
    pk = pk_cols[0]
    if not isinstance(pk.type, (Integer, BigInteger, SmallInteger)):
        return
    seq_name = pg_conn.execute(
        text("SELECT pg_get_serial_sequence(:tbl, :col)"),
        {"tbl": table.name, "col": pk.name},
    ).scalar()
    if not seq_name:
        return
    max_id = pg_conn.execute(
        text(f'SELECT COALESCE(MAX("{pk.name}"), 0) FROM "{table.name}"')  # noqa: S608
    ).scalar()
    if max_id and max_id > 0:
        pg_conn.execute(
            text("SELECT setval(:seq, :val, true)"),
            {"seq": seq_name, "val": int(max_id)},
        )


def _migrate(
    sqlite_conn: sqlite3.Connection,
    pg_url: str,
    plan: list[tuple[Any, list[str], int]],
    *,
    replace_seed_tables: bool = False,
    skip_orphans: bool = False,
) -> int:
    engine = create_engine(pg_url, poolclass=NullPool, echo=False)
    try:
        label = _safe_target_label(pg_url)
        print(f"Target: {label}")

        insp = inspect(engine)
        pg_tables = set(insp.get_table_names())
        missing = [t.name for t, _, _ in plan if t.name not in pg_tables]
        if missing:
            print(
                f"Error: target schema missing tables (run `alembic upgrade head` first): {missing}",
                file=sys.stderr,
            )
            return 1

        with engine.begin() as pg_conn:
            non_empty_other: list[str] = []
            non_empty_seed: list[str] = []
            for table, _, src_count in plan:
                if src_count == 0:
                    continue
                dst_count = int(
                    pg_conn.execute(
                        text(f'SELECT COUNT(*) FROM "{table.name}"')  # noqa: S608
                    ).scalar_one()
                )
                if dst_count > 0:
                    entry = f"{table.name} ({dst_count})"
                    if replace_seed_tables and table.name in ALEMBIC_SEED_TABLES:
                        non_empty_seed.append(table.name)
                    else:
                        non_empty_other.append(entry)
            if non_empty_other:
                print(
                    "Error: target tables are not empty — aborting to avoid duplicate data:\n  "
                    + ", ".join(non_empty_other),
                    file=sys.stderr,
                )
                if not replace_seed_tables:
                    print(
                        "Hint: if only Alembic-seeded reference tables are populated, re-run with --replace-seed-tables.",
                        file=sys.stderr,
                    )
                return 1

            if replace_seed_tables and non_empty_seed:
                # Delete seeded reference tables in reverse FK dependency order inside the transaction.
                seed_set = set(non_empty_seed)
                for table in reversed(Base.metadata.sorted_tables):
                    if table.name in seed_set:
                        deleted = pg_conn.execute(table.delete()).rowcount
                        print(f"Cleared Alembic-seeded table {table.name} ({deleted} rows)")

            print(f"{'table':<28} {'src':>10} {'dst':>10} {'orphans':>8}  status")
            print("-" * 70)
            total = 0
            total_skipped = 0
            loaded_pks: dict[tuple[str, str], set[Any]] = {}
            for table, cols, src_count in plan:
                tracked_cols = {
                    fk.column.name
                    for t, _, _ in plan
                    for fk in t.foreign_keys
                    if fk.column.table.name == table.name
                }
                for col in tracked_cols:
                    loaded_pks.setdefault((table.name, col), set())

                if src_count == 0:
                    print(f"{table.name:<28} {0:>10,} {0:>10,} {0:>8,}  SKIP (empty)")
                    continue
                col_types = {c.name: c.type for c in table.columns}
                fk_specs = _fk_specs_for_table(table)
                # Only insert columns that exist in both SQLite and target PostgreSQL.
                pg_cols = {c["name"] for c in insp.get_columns(table.name)}
                active_cols = [c for c in cols if c in pg_cols]
                active_col_sql = ", ".join(f'"{c}"' for c in active_cols)
                cur = sqlite_conn.execute(
                    f'SELECT {active_col_sql} FROM "{table.name}"'  # noqa: S608
                )
                insert_stmt = table.insert()
                kept = 0
                skipped = 0
                while True:
                    rows = cur.fetchmany(BATCH_SIZE)
                    if not rows:
                        break
                    payload: list[dict[str, Any]] = []
                    for row in rows:
                        rec = {
                            col_name: _coerce_value(
                                raw_val,
                                col_types[col_name],
                                table_name=table.name,
                                col_name=col_name,
                            )
                            for col_name, raw_val in zip(active_cols, row, strict=True)
                        }
                        if skip_orphans and _row_has_orphan_fk(rec, fk_specs, loaded_pks):
                            skipped += 1
                            continue
                        for col in tracked_cols:
                            if rec.get(col) is not None:
                                loaded_pks[(table.name, col)].add(rec[col])
                        payload.append(rec)
                        kept += 1
                    if payload:
                        pg_conn.execute(insert_stmt, payload)

                _reset_pg_sequence(pg_conn, table)
                dst_count = int(
                    pg_conn.execute(
                        text(f'SELECT COUNT(*) FROM "{table.name}"')  # noqa: S608
                    ).scalar_one()
                )
                seen = kept + skipped
                if seen != src_count:
                    print(
                        f"Warning: {table.name} cursor saw {seen} rows vs initial snapshot count {src_count}; "
                        f"verifying destination against cursor kept={kept}.",
                        file=sys.stderr,
                    )
                if dst_count != kept:
                    raise RuntimeError(
                        f"Row count mismatch on {table.name}: expected={kept} "
                        f"(seen={seen}, skipped={skipped}, src_count={src_count}), dst={dst_count}"
                    )
                total += dst_count
                total_skipped += skipped
                status = f"OK (skipped {skipped})" if skipped else "OK"
                print(f"{table.name:<28} {seen:>10,} {dst_count:>10,} {skipped:>8,}  {status}")
            print("-" * 70)
            print(f"{'TOTAL MIGRATED':<28} {total + total_skipped:>10,} {total:>10,} {total_skipped:>8,}")
        return 0
    finally:
        engine.dispose()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Copy NexaFreight rows from local SQLite into an empty Alembic-migrated PostgreSQL DB."
    )
    parser.add_argument(
        "--sqlite-path",
        type=Path,
        default=DEFAULT_SQLITE_PATH,
        help="Path to local SQLite DB (default: backend/data/nexafreight.db).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate every table/row coercion from SQLite without connecting to PostgreSQL.",
    )
    parser.add_argument(
        "--replace-seed-tables",
        action="store_true",
        help=(
            "Clear Alembic-seeded reference tables (locations, network_nodes, "
            "parameter_empirical, parameter_policy, network_edges, transshipment_links, "
            "edge_schedules) inside the transaction before loading SQLite rows. "
            "Refuses to clear any transactional/user/audit table."
        ),
    )
    parser.add_argument(
        "--skip-orphans",
        action="store_true",
        help=(
            "Skip SQLite rows whose non-null foreign key references a missing parent row "
            "(reports exact skipped count per table)."
        ),
    )
    args = parser.parse_args(argv)

    sqlite_path = args.sqlite_path.resolve()
    if not sqlite_path.exists():
        print(f"Error: SQLite file not found: {sqlite_path}", file=sys.stderr)
        return 1

    uri = f"file:{sqlite_path.as_posix()}?mode=ro"
    sqlite_conn = sqlite3.connect(uri, uri=True, isolation_level=None)
    try:
        # Hold a single read transaction so _table_plan counts and row reads share one snapshot.
        sqlite_conn.execute("BEGIN")
        plan = _table_plan(sqlite_conn)
        if args.dry_run:
            return _validate_dry_run(sqlite_conn, plan, skip_orphans=args.skip_orphans)

        raw_url = os.environ.get("DATABASE_URL")
        if not raw_url:
            print(
                "Error: set DATABASE_URL (Supabase Session pooler, port 5432) or use --dry-run.",
                file=sys.stderr,
            )
            return 2
        pg_url = _normalize_sync_pg_url(raw_url)
        return _migrate(
            sqlite_conn,
            pg_url,
            plan,
            replace_seed_tables=args.replace_seed_tables,
            skip_orphans=args.skip_orphans,
        )
    except Exception as exc:
        print(f"Migration failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    finally:
        if sqlite_conn.in_transaction:
            sqlite_conn.execute("ROLLBACK")
        sqlite_conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
