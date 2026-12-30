"""Read-only row-count verifier for NexaFreight databases.

Connects via ``DATABASE_URL`` (PostgreSQL or SQLite URL) or ``--sqlite-path``
and prints row counts for the core domain tables without ever printing
credentials or raw connection strings.

Examples (Windows PowerShell 5.1):
    .\\backend\\.venv\\Scripts\\python.exe backend\\scripts\\verify_db_counts.py --sqlite-path backend\\data\\nexafreight.db
    $env:DATABASE_URL = Read-Host "DATABASE_URL"
    .\\backend\\.venv\\Scripts\\python.exe backend\\scripts\\verify_db_counts.py
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sqlite3
import ssl
import sys
from pathlib import Path
from urllib.parse import urlsplit

from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

CORE_TABLES: tuple[str, ...] = (
    "users",
    "shipments",
    "legs",
    "orders",
    "alerts",
    "ports",
    "parameter_empirical",
    "parameter_policy",
    "route_plans",
    "decisions",
    "audit_logs",
)


def _normalize_async_url(raw_url: str) -> str:
    """Upgrade postgres:// or postgresql:// URLs to asyncpg with TLS."""
    scheme, _, remainder = raw_url.strip().partition("://")
    if scheme.lower() in ("postgres", "postgresql"):
        host_part = remainder.split("?", 1)[0]
        return f"postgresql+asyncpg://{host_part}?ssl=require"
    return raw_url.strip()


def _safe_target_label(url: str) -> str:
    """Format a credential-free description of the database target."""
    parsed = urlsplit(url)
    scheme = parsed.scheme or "unknown"
    if scheme.startswith("sqlite"):
        return f"{scheme} (path={parsed.path or ':memory:'})"
    host = parsed.hostname or "unknown"
    port = f":{parsed.port}" if parsed.port else ""
    db_name = (parsed.path or "").lstrip("/") or "unknown"
    return f"{scheme} (host={host}{port}, db={db_name})"


def _read_sqlite_counts(sqlite_path: Path) -> tuple[dict[str, int | None], int]:
    """Read row counts directly from a local SQLite file in read-only mode."""
    resolved = sqlite_path.resolve()
    if not resolved.exists():
        raise FileNotFoundError(f"SQLite database not found: {resolved}")

    uri = f"file:{resolved.as_posix()}?mode=ro"
    counts: dict[str, int | None] = {}
    missing = 0
    conn = sqlite3.connect(uri, uri=True)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
        existing = {row[0] for row in cursor.fetchall()}
        for table in CORE_TABLES:
            if table not in existing:
                counts[table] = None
                missing += 1
                continue
            cursor.execute(f'SELECT COUNT(*) FROM "{table}"')  # noqa: S608
            counts[table] = int(cursor.fetchone()[0])
    finally:
        conn.close()
    return counts, missing


async def _read_sqlalchemy_counts(raw_url: str) -> tuple[str, dict[str, int | None], int]:
    """Read row counts asynchronously via SQLAlchemy in a read-only pass."""
    url = _normalize_async_url(raw_url)
    label = _safe_target_label(url)

    connect_args: dict[str, object] = {}
    if url.startswith("postgresql+asyncpg"):
        connect_args = {
            "statement_cache_size": 0,
            "prepared_statement_cache_size": 0,
            "timeout": 15,
            "command_timeout": 30,
        }
        host = (urlsplit(url).hostname or "").lower()
        if host and host not in ("localhost", "127.0.0.1", "::1"):
            custom_ca = os.environ.get("DATABASE_SSL_CA", "").strip()
            if custom_ca:
                connect_args["ssl"] = ssl.create_default_context(cafile=custom_ca)
            elif host.endswith(".supabase.com") or host.endswith(".supabase.co"):
                ctx = ssl.create_default_context()
                ctx.check_hostname = False
                ctx.verify_mode = ssl.CERT_NONE
                connect_args["ssl"] = ctx
            else:
                try:
                    import certifi

                    connect_args["ssl"] = ssl.create_default_context(cafile=certifi.where())
                except Exception:
                    pass

    engine = create_async_engine(
        url,
        echo=False,
        poolclass=NullPool,
        connect_args=connect_args,
    )
    counts: dict[str, int | None] = {}
    missing = 0
    try:
        async with engine.connect() as conn:
            is_pg = conn.dialect.name == "postgresql"
            if is_pg:
                await conn.execute(text("SET TRANSACTION READ ONLY"))
            for table in CORE_TABLES:
                if is_pg:
                    exists = (
                        await conn.execute(
                            text(
                                "SELECT 1 FROM information_schema.tables "
                                "WHERE table_schema = current_schema() AND table_name = :t"
                            ),
                            {"t": table},
                        )
                    ).scalar()
                else:
                    exists = (
                        await conn.execute(
                            text(
                                "SELECT 1 FROM sqlite_master WHERE type='table' AND name = :t"
                            ),
                            {"t": table},
                        )
                    ).scalar()
                if not exists:
                    counts[table] = None
                    missing += 1
                    continue
                val = (
                    await conn.execute(text(f'SELECT COUNT(*) FROM "{table}"'))  # noqa: S608
                ).scalar_one()
                counts[table] = int(val)
            await conn.rollback()
    finally:
        await engine.dispose()
    return label, counts, missing


def _print_report(label: str, counts: dict[str, int | None], missing: int) -> None:
    print(f"Target: {label}")
    print(f"{'table':<24} {'rows':>12}")
    print("-" * 37)
    total = 0
    for table in CORE_TABLES:
        count = counts.get(table)
        if count is None:
            print(f"{table:<24} {'MISSING':>12}")
        else:
            total += count
            print(f"{table:<24} {count:>12,}")
    print("-" * 37)
    print(f"{'TOTAL (present tables)':<24} {total:>12,}")
    if missing:
        print(f"Missing tables: {missing}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Read-only row-count verifier for core NexaFreight tables."
    )
    parser.add_argument(
        "--sqlite-path",
        type=Path,
        default=None,
        help="Path to a local SQLite database file (opened read-only).",
    )
    args = parser.parse_args(argv)

    try:
        if args.sqlite_path is not None:
            label = f"sqlite (path={args.sqlite_path})"
            counts, missing = _read_sqlite_counts(args.sqlite_path)
        else:
            raw_url = os.environ.get("DATABASE_URL")
            if not raw_url:
                print(
                    "Error: set DATABASE_URL in the environment or pass --sqlite-path.",
                    file=sys.stderr,
                )
                return 2
            label, counts, missing = asyncio.run(_read_sqlalchemy_counts(raw_url))
    except Exception as exc:
        print(f"Error verifying database counts: {type(exc).__name__}", file=sys.stderr)
        return 1

    _print_report(label, counts, missing)
    return 1 if missing else 0


if __name__ == "__main__":
    raise SystemExit(main())
