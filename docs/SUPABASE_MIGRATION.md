# Migrating NexaFreight Database to Supabase Free

This guide moves NexaFreight's ~60.6 MB database (`backend/data/nexafreight.db` or Neon PostgreSQL) to **Supabase Free** (500 MB storage, no compute-hour cap).

> **Security:** Never commit credentials, `.env` files, or connection strings containing passwords. Set secrets via environment variables or the Render dashboard only.

## 1. Create a Supabase Project

1. Sign in to [Supabase](https://supabase.com/dashboard) and create a new project on the **Free** plan.
2. Select region **`ap-southeast-1` (Singapore)** to match `render.yaml` (`region: singapore`) and minimize latency.
3. Generate a strong database password and store it in your password manager.
4. Note: Supabase Free provides **500 MB** of Postgres storage (plenty for the ~60.6 MB dataset) with no CU-hour cap. Free projects pause after **7 days of zero activity**; active demo traffic or the weekly backup below keeps the project awake.

## 2. `DATABASE_URL` Formats (Direct vs Pooler)

`backend/src/nexafreight/config.py` accepts `postgres://`, `postgresql://`, or `postgresql+asyncpg://` and automatically upgrades `postgres://` / `postgresql://` to `postgresql+asyncpg://...?ssl=require`.

`backend/src/nexafreight/database.py` already configures:
- `statement_cache_size=0` and `prepared_statement_cache_size=0` (required for PgBouncer transaction pooling),
- TLS verification via `certifi` for non-loopback hosts,
- `NullPool` in production / pooled endpoints.

Use the right Supabase connection string for each job:

| Purpose | Supabase Endpoint | Port | Format |
| --- | --- | --- | --- |
| **Alembic migrations** (`alembic upgrade head`) | Direct connection (IPv6) or **Session pooler** (IPv4) | `5432` | `postgresql+asyncpg://<USER>:<PASSWORD>@<HOST>:5432/postgres` |
| **Render Free runtime** (IPv4 only) | **Transaction pooler** (PgBouncer) | `6543` | `postgresql+asyncpg://<USER>:<PASSWORD>@<POOLER_HOST>:6543/postgres` |
| **Backups** (`pg_dump`) | Direct connection or **Session pooler** | `5432` | `postgresql://<USER>:<PASSWORD>@<HOST>:5432/postgres` |

> **Why two URLs?** Alembic runs DDL and benefits from a direct/session connection (`5432`). Render Free services connect over IPv4, so use the **Session pooler (`5432`)** for migrations from Windows/IPv4 networks and either the **Transaction pooler (`6543`)** or **Session pooler (`5432`)** at runtime on Render.

## 3. Apply Schema Migrations (`alembic upgrade head`)

Run migrations from `backend/` using the direct or session pooler URL (Windows PowerShell 5.1):

```powershell
Set-Location "backend"
# Paste your Supabase Direct or Session pooler URL when prompted (avoids shell history)
$env:DATABASE_URL = Read-Host "Enter Supabase Direct/Session DATABASE_URL"
.\.venv\Scripts\python.exe -m alembic upgrade head
Remove-Item Env:DATABASE_URL
```

Note: `backend/migrations/env.py` uses `NullPool` and disables asyncpg statement caching. In production, `render.yaml` keeps `RUN_MIGRATIONS="false"` so deploys never race schema DDL on startup.

## 4. Migrate Data (~60.6 MB)

### Option A: Migrate from Neon PostgreSQL

Using PostgreSQL client tools (`pg_dump` / `pg_restore` matching server major version):

```powershell
# Export from Neon (store outside the git repository)
$env:SOURCE_URL = Read-Host "Enter Neon DATABASE_URL"
pg_dump "$env:SOURCE_URL" --format=custom --no-owner --no-acl --file="..\nexafreight_neon_backup.dump"
Remove-Item Env:SOURCE_URL

# Restore into Supabase (direct or session pooler URL)
$env:TARGET_URL = Read-Host "Enter Supabase Direct/Session DATABASE_URL"
pg_restore --dbname="$env:TARGET_URL" --no-owner --no-acl --clean --if-exists "..\nexafreight_neon_backup.dump"
Remove-Item Env:TARGET_URL
```

### Option B: Migrate from Local SQLite (`backend/data/nexafreight.db`)

After running `alembic upgrade head` against Supabase:
1. Recommended: Use `pgloader` (from WSL/Docker/Linux) to copy data into the already-migrated schema (`--with "data only"` so Alembic remains the schema source of truth), **or**
2. Re-run the repository ingestion/seed scripts in `backend/scripts/` against `$env:DATABASE_URL` (e.g. `01_ingest_dataco.py` through `05_plan_routes.py`, `seed_user.py`, `derive_parameters.py`).
3. Verify sequences after bulk loads if you use `pgloader` or raw SQL imports (for tables with integer PKs such as `legs`, `ports`, `alerts`, `decisions`, `audit_logs`, `position_reports`).

## 5. Verify Row Counts (Read-Only)

Use `backend/scripts/verify_db_counts.py` to compare local SQLite against Supabase without printing credentials:

```powershell
Set-Location "backend"

# 1. Inspect local SQLite baseline
.\.venv\Scripts\python.exe scripts\verify_db_counts.py --sqlite-path data\nexafreight.db

# 2. Inspect Supabase target
$env:DATABASE_URL = Read-Host "Enter Supabase DATABASE_URL"
.\.venv\Scripts\python.exe scripts\verify_db_counts.py
Remove-Item Env:DATABASE_URL
```

Core tables checked:
`users`, `shipments`, `legs`, `orders`, `alerts`, `ports`, `parameter_empirical`, `parameter_policy`, `route_plans`, `decisions`, `audit_logs`.

## 6. Weekly `pg_dump` Backup

Keep backups outside the repository (e.g. encrypted local drive or private cloud bucket) and rotate old dumps.

**Windows PowerShell 5.1:**
```powershell
$stamp = Get-Date -Format "yyyyMMdd"
$backupDir = Join-Path $HOME "nexafreight-backups"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$env:PG_BACKUP_URL = Read-Host "Enter Supabase Session/Direct postgresql:// URL"
pg_dump "$env:PG_BACKUP_URL" --format=custom --no-owner --no-acl --file=(Join-Path $backupDir "nexafreight-$stamp.dump")
Remove-Item Env:PG_BACKUP_URL
```

**Linux/macOS cron (weekly, Sunday 03:00 UTC):**
```bash
0 3 * * 0 PG_BACKUP_URL="<set-in-env-file>" pg_dump "$PG_BACKUP_URL" --format=custom --no-owner --no-acl --file="$HOME/nexafreight-backups/nexafreight-$(date +\%Y\%m\%d).dump"
```

## 7. Render Environment Variables Checklist

Update these in the Render dashboard for `nexafreight-backend` (values omitted for secrets):

- [ ] `DATABASE_URL` — Supabase **Transaction pooler (`6543`)** or **Session pooler (`5432`)** URL (`sync: false`, never commit)
- [ ] `JWT_SECRET` — strong random >= 32-byte secret (managed by Render `generateValue: true` or secret store)
- [ ] `RUN_MIGRATIONS` — `"false"`
- [ ] `ENVIRONMENT` — `"production"`
- [ ] `ENABLE_SCHEDULER` — `"true"`
- [ ] `ENABLE_BACKGROUND_SCHEDULER` — `"true"`
- [ ] `ENABLE_AIS_LISTENER` — `"true"`
- [ ] `ENABLE_POSITION_INTERPOLATOR` — `"true"`
- [ ] `ENABLE_POSITION_DB_PERSISTENCE` — `"false"` (keeps high-frequency pings in memory and protects free-tier DB writes/storage)
- [ ] `ENABLE_DISRUPTION_DETECTOR` — `"true"`
- [ ] `ENABLE_SLA_CHECKER` — `"true"`
- [ ] `DISRUPTION_DETECTOR_INTERVAL_MINUTES` — `"60"` (matches `render.yaml`; code default is `15`)
- [ ] `SLA_MONITOR_INTERVAL_MINUTES` — `"60"` (matches `render.yaml`; code default is `15`)
- [ ] Optional API keys (set only if used; leave unset otherwise): `AISSTREAM_API_KEY`, `ORS_API_KEY`, `GEMINI_API_KEY`, `GROQ_API_KEY`, `NIGHTLY_SECRET`
- [ ] `ALLOWED_ORIGINS` — production frontend URL(s)

## 8. Smoke Check & Rollback

1. Deploy/restart Render with the new `DATABASE_URL`.
2. Check `/healthz` and `/readyz` return HTTP `200`.
3. Confirm login and dashboard API endpoints return expected data.
4. Keep the previous Neon branch / dump intact for 7 days so rollback is simply restoring the prior `DATABASE_URL` in Render.
