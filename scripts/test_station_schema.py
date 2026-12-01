#!/usr/bin/env python3
"""Fail if station worker SQL references columns that do not exist in migrations."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
WORKER = ROOT / "station-worker" / "src" / "index.js"
MIGRATIONS = ROOT / "station-worker" / "migrations"

CURRENT_COLUMNS = {
    "station_key", "station_id", "station_name", "observed_at_utc", "fetched_at_utc",
    "status", "payload_json", "last_error", "last_success_utc", "last_attempt_utc",
}
HISTORY_COLUMNS = {
    "id", "station_key", "station_id", "station_name", "observed_at_utc", "fetched_at_utc",
    "temperature_c", "humidity_percent", "pressure_hpa", "wind_speed_kmh", "wind_direction",
    "rain_1h_mm", "rain_10m_mm", "rain_6h_mm", "rain_12h_mm", "rain_24h_mm", "rain_00_now_mm",
    "feels_like_c", "payload_json", "precipitation_1h_mm", "precipitation_daily_mm",
}

POLL_HISTORY_COLUMNS = {
    "id", "station_key", "station_id", "station_name", "observed_at_utc", "fetched_at_utc",
    "temperature_c", "humidity_percent", "pressure_hpa", "wind_speed_kmh", "wind_direction",
    "rain_1h_mm", "rain_10m_mm", "rain_6h_mm", "rain_12h_mm", "rain_24h_mm", "rain_00_now_mm",
    "feels_like_c", "is_stale",
}

def extract_insert_columns(sql: str, table: str) -> set[str]:
    pattern = re.compile(
        rf"INSERT\s+(?:OR\s+\w+\s+)?INTO\s+{table}\s*\(([^)]+)\)",
        re.IGNORECASE,
    )
    cols = set()
    for match in pattern.finditer(sql):
        raw = match.group(1)
        for part in raw.split(","):
            name = part.strip().strip('"').strip("`")
            if name:
                cols.add(name)
    return cols

def main() -> int:
    if not WORKER.exists():
        print("worker missing", WORKER)
        return 1
    sql = WORKER.read_text(encoding="utf-8")
    errors = []

    diagnostics_migration = MIGRATIONS / "0006_station_collection_diagnostics.sql"
    if not diagnostics_migration.exists():
        errors.append("missing station collection diagnostics migration 0006")
    else:
        migration_sql = diagnostics_migration.read_text(encoding="utf-8")
        if "station_collection_diagnostics" not in migration_sql:
            errors.append("migration 0006 does not create station_collection_diagnostics")
    poll_migration = MIGRATIONS / "0007_station_poll_history.sql"
    if not poll_migration.exists():
        errors.append("missing append-only two-minute station poll history migration 0007")
    else:
        migration_sql = poll_migration.read_text(encoding="utf-8")
        if "CREATE TABLE IF NOT EXISTS station_poll_history" not in migration_sql:
            errors.append("migration 0007 does not create station_poll_history")
        if "INSERT INTO station_poll_history" not in migration_sql:
            errors.append("migration 0007 does not backfill preserved station observations")
    if "INSERT INTO station_poll_history" not in sql:
        errors.append("every successful station poll must be appended to station_poll_history")
    if "FROM station_poll_history" not in sql:
        errors.append("history API must read the append-only two-minute poll archive")
    if "function buildLocalDailyRainTotals(samples, monthStartDate)" not in sql:
        errors.append("monthly climate must reconstruct local-day rainfall from counter increments")
    monthly_start = sql.find("async function getCurrentMonthClimate")
    monthly_end = sql.find("function windChillC", monthly_start)
    monthly_sql = sql[monthly_start:monthly_end]
    if "MAX(rain_00_now_mm)" in monthly_sql:
        errors.append("monthly rainfall must not use MAX() on the source's UTC-day counter")
    if "Europe/Istanbul 00:00" not in monthly_sql:
        errors.append("monthly rainfall must declare the Istanbul local-midnight day boundary")
    snapshot_migration = MIGRATIONS / "0008_monthly_climate_snapshots.sql"
    if not snapshot_migration.exists():
        errors.append("missing immutable monthly climate snapshot migration 0008")
    else:
        snapshot_sql = snapshot_migration.read_text(encoding="utf-8")
        if "station_monthly_climate_snapshots" not in snapshot_sql or "PRIMARY KEY (station_key, year, month)" not in snapshot_sql:
            errors.append("monthly climate snapshots must be unique by station, year, and month")
    if "INSERT OR IGNORE INTO station_monthly_climate_snapshots" not in sql:
        errors.append("closed-month snapshots must be immutable and never overwritten")
    if "readMonthlyClimateSnapshot" not in sql or "createMonthlyClimateSnapshot" not in sql:
        errors.append("historical monthly climate API must read persisted snapshots")
    wrangler_path = ROOT / "station-worker" / "wrangler.jsonc"
    if not wrangler_path.exists() or '"59 20 * * *"' not in wrangler_path.read_text(encoding="utf-8"):
        errors.append("station Worker must schedule the 23:59 TSİ month-end snapshot cron")
    if "function resolveLocalMonthWindow" not in sql or "monthEndUtcEffective" not in monthly_sql:
        errors.append("monthly climate must support a bounded historical calendar-month selection")
    if 'url.searchParams.get("year")' not in sql or 'url.searchParams.get("month")' not in sql:
        errors.append("monthly climate endpoint must accept explicit year and month query parameters")

    if "Promise.all(" not in sql or "Object.keys(STATION_DEFS).map" not in sql:
        errors.append("station collection must fetch independent stations concurrently")
    if "recordCollectionFailure" not in sql or "collection_status" not in sql:
        errors.append("station collection failures must be persisted and exposed by /api/health")
    if "ON CONFLICT(station_key, observed_at_utc) DO UPDATE SET" not in sql:
        errors.append("repeated source timestamps must update the existing history row instead of failing on the unique key")
    if 'collectAll(env, "cron")' not in sql or 'collectAll(env, "manual")' not in sql:
        errors.append("cron and bootstrap collection sources must be tracked separately")

    for table, allowed in (
        ("station_current", CURRENT_COLUMNS),
        ("station_history", HISTORY_COLUMNS),
        ("station_poll_history", POLL_HISTORY_COLUMNS),
    ):
        used = extract_insert_columns(sql, table)
        bad = used - allowed
        if bad:
            errors.append(f"{table}: worker inserts unknown columns {sorted(bad)}")

    # Health endpoint must exist so deploy verification can see collection status.
    if "/api/health" not in sql and 'path === "/health"' not in sql:
        errors.append("station worker missing /api/health endpoint")

    if errors:
        print("STATION SCHEMA CONTRACT FAILED")
        for err in errors:
            print(" -", err)
        return 1

    print("STATION SCHEMA CONTRACT PASSED")
    return 0

if __name__ == "__main__":
    sys.exit(main())
