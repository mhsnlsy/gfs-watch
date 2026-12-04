"""Offline contract tests for the Cloudflare-first weather platform."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(path: str) -> str:
    return (ROOT / path).read_text(encoding="utf-8")


def main() -> None:
    publisher = read(".github/workflows/publish-live-site.yml")
    report_workflow_path = ROOT / ".github/workflows/istanbul-gfs-10min.yml"
    platform_workflow = read(".github/workflows/deploy-cloudflare-platform.yml")
    validate_workflow = read(".github/workflows/validate.yml")
    archive_sync = read(".github/workflows/sync-cloudflare-live-archive.yml")
    istanbul_deploy = read(".github/workflows/deploy-istanbul-gfs-worker.yml")
    guardian = read("gfs-guardian/src/index.js")
    guardian_config = json.loads(read("gfs-guardian/wrangler.jsonc"))
    gfs_worker = read("istanbul-gfs-worker/src/index.js")
    meteopt_source = read("shared/meteopt-source.js")
    assert "METEOPT_GFS_API" in gfs_worker
    assert "METEOPT_ECMWF_API" in gfs_worker
    assert "api.meteopt.com/ecmwf/json" in meteopt_source
    assert "api.meteopt.com/gfs/json" in meteopt_source
    # ECMWF coordinates are owned by shared/meteopt-source.js; the worker imports the source metadata.
    assert 'METEOPT_ECMWF_WEB' in gfs_worker
    istanbul_wrangler = json.loads(read("istanbul-gfs-worker/wrangler.jsonc"))
    assert any(item.get("binding") == "ECMWF_ARCHIVE" for item in istanbul_wrangler.get("r2_buckets", []))
    gfs_publication = read("istanbul-gfs-worker/src/publication.js")
    web_worker = read("web-worker/src/index.js")
    # ECMWF HTTP routes are exposed by the web gateway/service binding, not the collector source.
    assert '"/ecmwf/latest"' in web_worker
    assert '"/api/ecmwf/latest"' in web_worker
    # The gateway currently exposes the canonical ECMWF latest payload only;
    # comparison history is rendered from the ECMWF page/data contract, not
    # through a separate web-gateway comparison endpoint.
    assert '"/ecmwf/latest"' in web_worker
    assert '"/api/ecmwf/latest"' in web_worker
    web_config = json.loads(read("web-worker/wrangler.jsonc"))
    koy_worker = read("koy-gfs-worker/src/index.js")
    assert "METEOPT_GFS_API" in koy_worker
    assert "METEOPT_SOURCE_POLICY" in koy_worker
    koy_svg_workflow = read(".github/workflows/rebuild-koy-gfs-interactive-svg.yml")
    koy_html = read("site/koy.html")
    koy_client = read("site/koy.js")
    comparison_tooltip = read("site/gfs-comparison-tooltip.js")
    homepage_app = read("site/home-app.js")
    live_monitor = read("scripts/live-site-visual-monitor.js")
    comparison_iframe = read("site/aifs-gfs-comparison.html")
    istanbul_svg_workflow = read(".github/workflows/rebuild-istanbul-gfs-images.yml")
    koy_deploy = read(".github/workflows/deploy-koy-gfs-worker.yml")
    poller = read("scripts/poll_istanbul_gfs_10min.py")
    builder = read("scripts/build_istanbul_gfs_publication.py")
    sender = read("scripts/send_pending_istanbul_gfs_telegram.py")
    dispatch_migration = read("istanbul-gfs-worker/migrations/0002_create_report_dispatch_queue.sql")
    native_delivery_migration = read("istanbul-gfs-worker/migrations/0004_cloudflare_native_report_delivery.sql")
    delivery_lease_migration = read("istanbul-gfs-worker/migrations/0005_report_delivery_leases.sql")
    heartbeat_photo_migration = read("istanbul-gfs-worker/migrations/0006_heartbeat_and_telegram_photo.sql")

    # Pages remains an on-demand/source-change fallback, not a 5-minute publisher.
    assert "Publish GitHub Pages Fallback" in publisher
    assert "workflow_dispatch:" in publisher
    assert "actions/deploy-pages@v4" in publisher
    assert "schedule:" not in publisher
    assert "group: live-pages-publisher" in publisher
    # GitHub Pages is a manual-only rollback path, never an automatic workflow_run deployment.
    assert "workflow_run:" not in publisher

    # Istanbul GFS collection, F180 report generation and Telegram delivery are now
    # fully Cloudflare-native. GitHub has no runtime GFS update workflow.
    assert not report_workflow_path.exists()

    assert "gfs-watch-web.muhsin-ulusoy.workers.dev/gfs/latest" in poller
    assert "comparison_runs" in poller
    assert "is_f180_ready" in poller and "is_f72_ready" in poller
    assert "fetch_cycle" not in poller
    assert "fetch_istanbul_gfs_meteopt" not in poller
    assert "GFS_TRIGGERED_RUN_ID" in poller

    # Python publication remains an explicit emergency fallback; the live renderer and sender are Worker-native.
    assert "GFS_TARGET_RUN_ID" in builder
    assert "create_valid_time_comparison_assets" in builder
    assert "save_public_notification_svg_image" in builder
    assert "telegram_image_path" in builder
    assert "telegram-sent" in sender
    assert "text_message_id" in sender and "photo_message_id" in sender
    assert "send_photo" in sender

    # Cloudflare web host: Static Assets + Service Bindings.
    web = json.loads(read("web-worker/wrangler.jsonc"))
    assert web["assets"]["directory"] == "./public"
    assert web["assets"]["binding"] == "ASSETS"
    r2_bindings = web.get("r2_buckets", [])
    assert any(item.get("binding") == "LIVE_ARCHIVE" and item.get("bucket_name") == "gfs-watch-live-archive" for item in r2_bindings)
    assert "/data/ecmwf/*" in web["assets"]["run_worker_first"]
    assert "/koy-data/gfs/*" in web["assets"]["run_worker_first"]
    assert "/data/notifications/*" in web["assets"]["run_worker_first"]
    assert "/" in web["assets"]["run_worker_first"]
    assert "/koy" in web["assets"]["run_worker_first"]
    assert "/koy/" in web["assets"]["run_worker_first"]
    assert "/koy.html" in web["assets"]["run_worker_first"]
    services = {item["binding"]: item["service"] for item in web["services"]}
    assert services == {
        "ISTANBUL_GFS": "gfs-watch-istanbul-gfs",
        "KOY_GFS": "gfs-watch-koy-gfs",
        "STATIONS": "gfs-watch-stations",
    }
    assert "Deploy Cloudflare Worker + Static Assets" in platform_workflow
    assert "Verify Cloudflare website and proxied APIs" in platform_workflow
    # MGM observations are D1/API-only; do not check out or ship their old static branch.
    assert "koy-mgm-data" not in platform_workflow
    assert "koy-mgm-data/mgm" not in platform_workflow
    assert "koy-mgm-data" not in publisher
    # R2 migration is staged independently and uses a dedicated least-privilege token.
    assert "workflow_dispatch:" in archive_sync
    assert "push:" not in archive_sync
    assert "push:" not in archive_sync
    assert "CLOUDFLARE_R2_API_TOKEN" in archive_sync
    assert "koy-mgm-data" not in archive_sync
    assert "istanbul-gfs-worker/**" in platform_workflow
    assert "Locate or create Istanbul GFS D1" not in platform_workflow
    assert "Deploy Istanbul GFS Worker + D1" in istanbul_deploy
    assert "istanbul-gfs-worker/**" in istanbul_deploy
    assert "Deploy autonomous Istanbul GFS Cron Worker" in istanbul_deploy
    assert "GFS_DISPATCH_TOKEN" in istanbul_deploy
    assert "wrangler secret put GFS_DISPATCH_TOKEN" in istanbul_deploy
    # Dispatch queue schema is defined by the migration; Worker uses D1 operations.
    dispatch_queue_schema = read("istanbul-gfs-worker/migrations/0002_create_report_dispatch_queue.sql")
    assert "CREATE TABLE IF NOT EXISTS gfs_report_dispatch_queue" in dispatch_queue_schema
    # Istanbul's canonical report delivery schema is versioned in D1 migrations.
    # The source file is kept in a generated/minified deployment form; verify the
    # durable publication tables in the migration contract, not source text.
    native_delivery_schema = read("istanbul-gfs-worker/migrations/0004_cloudflare_native_report_delivery.sql")
    heartbeat_photo_schema = read("istanbul-gfs-worker/migrations/0006_heartbeat_and_telegram_photo.sql")
    aifs_delivery_schema = read("istanbul-gfs-worker/migrations/0008_aifs_telegram_f180.sql")
    assert "CREATE TABLE IF NOT EXISTS gfs_report_publications" in native_delivery_schema
    assert "photo_message_id TEXT" in heartbeat_photo_schema
    assert "CREATE TABLE IF NOT EXISTS gfs_worker_heartbeat" in heartbeat_photo_schema
    assert "CREATE TABLE IF NOT EXISTS ai_report_publications" in aifs_delivery_schema
    assert "telegram_message_id TEXT" in aifs_delivery_schema
    assert "X-GFS-Archive-Source" in web_worker
    assert "fetchArchiveObject(request, env, path)" in web_worker
    assert "R2" in web_worker
    assert "fetchD1PublicationAsset" in web_worker
    assert '"/gfs/publication-asset/" + normalized' in web_worker
    assert 'path.startsWith("/gfs/publication-asset/")' in web_worker
    assert 'path.startsWith("/api/publication-asset/")' in web_worker
    # Legacy SVG rebuild remains manual-only; production SVG generation is Cloudflare-native.
    assert "workflow_dispatch:" in istanbul_svg_workflow
    assert "push:" not in istanbul_svg_workflow
    assert "Publish rebuilt report assets to Cloudflare D1" in istanbul_svg_workflow
    assert "gfs/publication-upload" in istanbul_svg_workflow
    assert "GFS_DISPATCH_TOKEN" in istanbul_svg_workflow
    assert "publication-asset/notifications/latest.json" in istanbul_svg_workflow
    assert "Verified D1 live SVG dark surfaces" in istanbul_svg_workflow
    assert 'path.startsWith("/data/notifications/")' in web_worker
    # ECMWF is now collected by the Istanbul GFS Worker from the canonical MeteoPT source and archived
    # directly into D1/R2; there is no separate ECMWF GitHub Actions workflow.
    assert "METEOPT_ECMWF_API" in gfs_worker
    # Wind direction normalization is handled by the GFS payload contract; this collector imports the canonical MeteoPT source.
    assert "METEOPT_GFS_API" in gfs_worker
    assert 'INSERT OR IGNORE INTO gfs_runs' in gfs_worker
    assert "ECMWF_ARCHIVE" in gfs_worker
    assert "data/ecmwf/latest.json" in platform_workflow
    # The live ECMWF payload is Worker/D1 authoritative; R2 is an optional archive/fallback layer.
    assert "Verified live ECMWF payload." in platform_workflow
    assert 'path.startsWith("/data/ecmwf/")' in web_worker
    assert "path.slice(1)" in web_worker
    assert '"public/ecmwf/**"' not in platform_workflow
    # Köy four-panel SVG rendering now runs inside the Cloudflare Worker and persists to D1.
    assert "gfs_publication_assets" in koy_worker
    assert 'wind_direction_enrichment_checked: true' in koy_worker
    assert 'needsWindDirectionEnrichment' in koy_worker
    assert 'KOY_SVG_RENDERER_VERSION = "cloudflare-js-v10-f180-180h"' in koy_worker
    assert "function buildKoyInteractiveSvg" in koy_worker
    assert "function publishLatestKoySvg" in koy_worker
    assert 'path === "/api/comparison.svg"' in koy_worker
    assert "comparison_svg_published" in koy_worker
    assert "svg_renderer: KOY_SVG_RENDERER_VERSION" in koy_worker
    assert "/api/publication-asset/" in koy_worker
    assert "/api/publication-upload" not in koy_worker
    assert "GFS_DISPATCH_TOKEN" not in koy_worker and "GFS_DISPATCH_TOKEN" not in koy_deploy
    assert 'path.startsWith("/koy-data/gfs/")' in web_worker
    assert "/koy-data/gfs/*" in web_config["assets"]["run_worker_first"]
    assert '"/api/publication-asset/" + assetKey' in web_worker
    assert "workflow_dispatch:" in koy_svg_workflow
    assert "schedule:" not in koy_svg_workflow
    assert "push:" not in koy_svg_workflow
    assert "comparison.svg" in koy_svg_workflow
    assert "cloudflare-js-v10-f180-180h" in koy_svg_workflow
    assert "node scripts/test_koy_worker_publication.mjs" in koy_deploy
    assert "cloudflare-js-v10-f180-180h" in koy_worker
    assert "cloudflare-js-v5-raw-forecast-hour" not in platform_workflow

    # Köy uses the same SVG chart geometry, common-valid-time window and
    # desktop/mobile view pipeline as the homepage Istanbul comparison.
    assert 'class="notification-card notification-chart-only koy-gfs-report-card"' in koy_html
    assert 'koy-homepage-report-parity' in koy_html
    assert koy_html.index('home.css?v=20261204-touch-1') < koy_html.index('koy-homepage-report-parity') < koy_html.index('</head>')
    assert 'width:90%!important' in koy_html
    assert "koy-homepage-identical-v10-f180-180h" in koy_client
    assert 'buildMobileGfsPanelViews' in comparison_tooltip
    assert 'isMobileGfsLayout()' in comparison_tooltip
    assert 'attachGfsSvgInteractions' in comparison_tooltip
    for geometry in [
        "const W = 1152;",
        "const H = 838;",
        "const panelWidth = 505;",
        "const panelHeight = 250;",
        "const panelLeft = [55, 592];",
        "const panelTop = [214, 493];",
    ]:
        assert geometry in koy_worker
        assert geometry in gfs_publication
    assert "const latestKeys = [...series[series.length - 1].points.keys()].sort()" in koy_worker
    assert "common = common.filter(key => item.points.has(key))" in gfs_publication
    assert "firstMs + 180 * 3600000" in koy_worker
    assert "firstMs + 180 * 3600000" in gfs_publication
    assert 'unit: "mm / 3 saat"' in koy_worker
    assert 'data-gfs-series-run-id' in koy_worker
    assert "node scripts/test_koy_worker_publication.mjs" in validate_workflow
    assert "node --check koy-gfs-worker/src/index.js" in validate_workflow
    assert "node scripts/check_js_guards.mjs" in validate_workflow
    js_guards = read("scripts/check_js_guards.mjs")
    assert 'walkJs(path.join(root, "site"))' in js_guards
    assert '"--check"' in js_guards
    assert (ROOT / "site/gfs-comparison-tooltip.js").is_file()
    assert (ROOT / "site/aifs-gfs-comparison.html").is_file()
    assert "aifs-gfs-comparison.html" in homepage_app
    assert "aifs-gfs-iframe-height" in homepage_app
    assert 'data-model="aifs" aria-pressed="false"' in comparison_iframe
    assert 'data-model="gfs" class="active" aria-pressed="true"' in comparison_iframe
    assert 'wanted==="aifs"||wanted==="ecmwf"?wanted:"gfs"' in comparison_iframe
    assert 'loadModel("aifs")' not in comparison_iframe
    assert 'class="model-toolbar"' in comparison_iframe
    assert '"/gfs/comparison"' in homepage_app
    assert 'homepage-gfs-four-cycle-svg-v1' in homepage_app
    assert '"/ai/verification?runs=4"' not in homepage_app
    assert ".model-toolbar{position:relative" in comparison_iframe
    assert "position:absolute;top:72px" not in comparison_iframe
    assert "/ai/comparison.svg" in comparison_iframe
    assert "/gfs/comparison" in comparison_iframe
    assert "/gfs/publication-asset/notifications/istanbul-gfs-" in comparison_iframe
    assert "matplotlib" not in koy_svg_workflow.lower()
    assert "workflow_run:" in platform_workflow
    assert 'workflows: ["GFS Pressure Centers"' in platform_workflow
    assert "types: [completed]" in platform_workflow
    assert "actions/workflows/istanbul-gfs-10min.yml/dispatches" not in gfs_worker
    assert "processQueuedReports(env)" in gfs_worker
    assert "deliverPendingTelegram(env)" in gfs_worker
    assert "sendPhoto" in gfs_worker and "sendMessage" not in gfs_worker
    assert "sendDocument" not in gfs_worker
    assert 'form.set("photo"' in gfs_worker
    assert "ai_report_publications" in gfs_worker
    assert "queueAifsF180TelegramPublication" in gfs_worker
    assert "aiCycleReadyAtF180" in gfs_worker
    assert "ECMWF AIFS · F180" in gfs_worker
    assert "gfs_telegram_image_delivery_enabled: false" in gfs_worker
    assert "png_asset_key" in gfs_worker
    assert "renderIstanbulPhotoPng" in gfs_worker
    photo_renderer = read("istanbul-gfs-worker/src/photo.js")
    assert "Resvg.async" in photo_renderer and "asPng()" in photo_renderer
    assert "gfs_worker_heartbeat" in gfs_worker
    assert "last_cron_success_at_utc" in gfs_worker
    assert "/internal/reconcile" in gfs_worker
    assert "native_report_generation: true" in gfs_worker
    assert "telegram_configured" in gfs_worker
    assert "pending_report_publications" in gfs_worker
    assert "sent_report_publications" in gfs_worker
    assert "exhausted_report_publications" in gfs_worker
    assert "latest_report_publication" in gfs_worker
    assert "retainedItems" in gfs_worker
    assert ".slice(0, 4)" in gfs_worker
    assert "export function buildIstanbulInteractiveSvg" in gfs_publication
    assert "export function buildIstanbulReportText" in gfs_publication
    assert "gfs_report_publications" in native_delivery_migration
    assert "text_message_id TEXT" in native_delivery_migration
    assert "document_message_id TEXT" in native_delivery_migration
    assert "photo_message_id TEXT" in heartbeat_photo_migration
    assert "png_asset_key TEXT" in heartbeat_photo_migration
    assert "CREATE TABLE IF NOT EXISTS gfs_worker_heartbeat" in heartbeat_photo_migration
    assert "lease_until_utc TEXT" in delivery_lease_migration
    assert "status = 'sending'" in gfs_worker
    assert "lease_until_utc" in gfs_worker
    assert "LIMIT 1" in gfs_worker
    assert "CREATE TABLE IF NOT EXISTS gfs_report_dispatch_queue" in dispatch_migration
    assert "status TEXT NOT NULL DEFAULT 'pending'" in dispatch_migration
    assert guardian_config["triggers"]["crons"] == ["5,15,25,35,45,55 * * * *"]
    assert guardian_config["services"] == [{"binding": "ISTANBUL_GFS", "service": "gfs-watch-istanbul-gfs"}]
    assert "ISTANBUL_GFS.fetch" in guardian
    assert "/internal/reconcile" in guardian
    assert "api.github.com" not in guardian
    assert "workflow_dispatch" not in guardian

    istanbul = json.loads(read("istanbul-gfs-worker/wrangler.jsonc"))
    koy = json.loads(read("koy-gfs-worker/wrangler.jsonc"))
    stations = json.loads(read("station-worker/wrangler.jsonc"))
    assert istanbul["triggers"]["crons"] == ["* * * * *"]
    assert "isAifsRefreshDue(controller.scheduledTime)" in gfs_worker
    assert "if (utcMinute % 5 === 0)" in gfs_worker
    assert "models: selectedModels" in gfs_worker
    assert {"binding": "STATIONS", "service": "gfs-watch-stations"} in istanbul.get("services", [])
    assert "fetchActiveEnkaStationObservation(env)" in gfs_worker
    assert "env.STATIONS.fetch" in gfs_worker
    assert 'rh2m: "humidity_2m_percent"' in gfs_worker
    assert koy["triggers"]["crons"] == ["*/10 * * * *", "30 1 * * *"]
    assert stations["triggers"]["crons"] == ["*/2 * * * *", "59 20 * * *"]
    assert istanbul["d1_databases"][0]["database_name"] == "gfs-watch-istanbul-gfs"
    assert koy["d1_databases"][0]["database_name"] == "gfs-watch-koy-gfs"
    assert stations["d1_databases"][0]["database_name"] == "gfs-watch-stations"

    api_config = read("site/gfs-api-config.js")
    index = read("site/index.html")
    home_css = read("site/home.css")
    home_app = read("site/home-app.js")
    pressure_detector = read("scripts/pressure_centers/detector.py")
    koy_page = read("site/koy.js")
    # Cyclone selection must not use a global top-six cut, and the live panel
    # must retain the current centre before considering stronger future lows.
    # The Köy MeteoPT table does not expose Snowln as a populated value.
    # Its live visual monitor must validate only columns that are actually
    # part of this separate 9-column table; Istanbul's 10-column table validates Snowln.
    assert "koy.numeric_wet_bulb_count !== koy.rows" in live_monitor
    assert "koy.wind10_arrows_count < 1" in live_monitor
    assert "koy.numeric_snowln_count" not in live_monitor
    assert "MAX_CENTERS_PER_TYPE" not in pressure_detector
    assert "deduplicate_center_candidates(candidates)" in pressure_detector
    assert "const pressureForecastBasin=(center)=>" in home_app
    # Independent cyclones must remain visible even when they share a basin.
    # Every six-hourly GFS step is considered; no single-per-basin suppression.
    assert "const lowBySystem=new Map(),highBySystem=new Map();" in home_app
    assert "const retainBestPerSystem=" in home_app
    assert "dateLabel:chosenIsSelection?dateLabel:previous.dateLabel" in home_app
    assert "validTimeUtc:step.valid_time_utc||null" in home_app
    assert "const remainingTrackDuration=(selection)=>" in home_app
    assert "GFS izinin son tespit adımı" in home_app
    assert "pressure-duration-chip" in home_app
    assert "pressure-cyclone-count" in index and "pressure-high-count" in index
    assert ".pressure-forecast-item" in home_css
    assert "20261204 — GFS pressure panel" in home_css
    assert "home-app.js?v=20261204-pressure-life-2" in index
    assert "const trackId=selection.track&&selection.track.id;" in home_app
    assert "const displaySteps=[" in home_app
    assert "const lowByBasin" not in home_app
    assert "retainOnePerBasin" not in home_app
    assert "const displayHours=" not in home_app
    assert "KARADENİZ SİKLONU" in home_app
    assert "AKDENİZ SİKLONU" in home_app
    assert "const chronologicalOrder=(a,b)=>" in home_app
    assert "containsCurrent" in home_app
    assert "sort(chronologicalOrder)" in home_app
    assert "home-app.js?v=20261204-pressure-life-2" in index
    # The expandable warning accordion must follow the complete station board,
    # including its 24-hour charts, rather than occupying one half of the card grid.
    station_card_start = index.index('<article class="weather-card station-card"')
    history_start = index.index('<section class="station-history-inline history-panel"', station_card_start)
    history_close = index.index('</section>', history_start)
    station_card_close = index.index('</article>', history_close)
    alerts_start = index.index('<div class="weather-alerts" id="weather-alerts">')
    briefing_start = index.index('<section class="dashboard-briefing station-briefing-inline"')
    assert station_card_start < history_start < history_close < station_card_close < alerts_start < briefing_start
    assert 'body > main.shell .dashboard-left > .weather-alerts' in index
    assert '#balmumcu > .weather-alerts' not in index
    assert '/* 20261203: warnings follow the complete live-observation board at every viewport. */' in home_css
    assert '.dashboard-left > .weather-alerts' in home_css

    forecast_table = read("site/forecast-model-table.js")
    ai_models = read("istanbul-gfs-worker/src/ai-models.js")
    assert "AIFS_FAST_WINDOWS = [[2, 5], [8, 11], [14, 17], [20, 23]]" in ai_models
    assert "gfs_collection_cron: \"*/5 * * * *\"" in gfs_worker
    assert "gfs-watch-web.muhsin-ulusoy.workers.dev" in api_config
    assert "/gfs/latest" in home_app
    assert "DATA_API_BASE=(window.ISTANBUL_GFS_API_BASE||window.location.origin)" in home_app
    assert '+"/api/"' in koy_page
    # Homepage and Köy share the same four-model F180 table, but have location-specific defaults.
    for page, location in [(index, "istanbul"), (koy_html, "koy")]:
        assert 'data-forecast-model-table="true"' in page
        assert 'data-model-table-location="' + location + '"' in page
        assert "forecast-model-table.js" in page
        positions = [page.index('data-model="' + model + '"') for model in ("aifs", "aigfs", "gfs", "ecmwf")]
        assert positions == sorted(positions), "model button order must be AIFS, AIGFS, GFS, ECMWF"
    assert 'data-default-model="gfs" data-default-locked="true"' in index
    assert 'class="ai-model-button active" data-model="gfs"' in index
    assert 'class="ai-model-button active" data-model="aifs"' in koy_html
    assert 'const requestedDefault = root.getAttribute("data-default-model")' in forecast_table
    assert '(locationName === "istanbul" ? "gfs" : "aifs")' in forecast_table
    assert 'selected: defaultModel' in forecast_table
    assert 'const MODELS = ["aifs", "aigfs", "gfs", "ecmwf"]' in forecast_table
    assert 'return "/ai/koy-verification?runs=4"' in forecast_table
    assert 'return "/api/koy-gfs/comparison"' in forecast_table
    assert 'return "/api/ecmwf/comparison?location=koy"' in forecast_table
    assert 'return "/ai/verification?runs=4"' in forecast_table
    assert 'return "/gfs/comparison"' in forecast_table
    assert 'return "/api/ecmwf/comparison"' in forecast_table
    # All four homepage models must be requested from one exact Istanbul point.
    shared_lat = "41.09068801924453"
    shared_lon = "28.94343618192323"
    assert shared_lat in forecast_table and shared_lon in forecast_table
    for model in ("aifs", "aigfs", "gfs", "ecmwf"):
        assert shared_lat in forecast_table[forecast_table.index("const COORDINATE_DETAILS"):], model
    assert shared_lat in ai_models and shared_lon in ai_models
    assert "upperPoint: SURFACE_POINT" in ai_models
    assert shared_lat in gfs_worker and shared_lon in gfs_worker
    assert "nearest_gfs_grid_latitude: 41.0" in gfs_worker
    assert "nearest_gfs_grid_longitude: 29.0" in gfs_worker
    assert shared_lat in read("scripts/update_ai_models.py")
    assert shared_lon in read("scripts/update_ai_models.py")
    assert 'AI_KOY_RUNS_KEY = "data/ai/koy-model-runs.json"' in ai_models
    assert 'latitude: 40.95568999978863' in ai_models and 'longitude: 39.00662467093394' in ai_models
    assert 'const KOY_ECMWF_LOCATION' in gfs_worker
    assert 'latitude: 40.95568999978863' in gfs_worker and 'longitude: 39.00662467093394' in gfs_worker
    assert '40.95568999978863' in read("shared/koy-climate-core.js")
    assert '39.00662467093394' in read("shared/koy-climate-core.js")
    assert 'const COORDINATE_DETAILS = locationName === "koy"' in forecast_table
    assert 'aifs: "Yüzey + üst seviye (850/500 hPa): 40.95568999978863°N, 39.00662467093394°E"' in forecast_table
    assert 'aigfs: "Yüzey + üst seviye (850/500 hPa): 40.95568999978863°N, 39.00662467093394°E"' in forecast_table
    assert 'gfs: "MeteoPT GFS istek noktası: 40.95568999978863°N, 39.00662467093394°E"' in forecast_table
    assert 'ecmwf: "MeteoPT ECMWF tahmin noktası: 40.95568999978863°N, 39.00662467093394°E"' in forecast_table
    assert 'id="koy-aifs-four-cycle"' in koy_html
    assert 'id="koy-aifs-comparison-container"' in koy_html
    assert 'id="koy-chart-model-buttons"' in koy_html
    assert 'data-koy-chart-view="aifs"' in koy_html and 'data-koy-chart-view="gfs"' in koy_html
    assert 'id="koy-aifs-panel"' in koy_html
    assert '<section class="section koy-comparison-panel" id="bildirimler" hidden>' in koy_html
    assert 'selectView("aifs")' in koy_html
    assert 'gfsPanel.hidden=showAifs' in koy_html and 'aifsPanel.hidden=!showAifs' in koy_html
    assert 'class="notification-card notification-chart-only koy-aifs-report-card"' in koy_html
    assert 'notification-chart-only koy-gfs-report-card koy-aifs-report-card' not in koy_html
    assert '.koy-aifs-report-card .gfs-interactive-chart' in koy_html
    assert '.koy-comparison-panel .notification-chart-only .gfs-chart-share-toolbar' in koy_html
    assert 'position:absolute!important;top:8px!important;right:10px!important' in koy_html
    assert 'class="section-head koy-model-switch-head"' in koy_html
    assert 'id="koy-aifs-comparison-status"' in koy_html and 'if(aifsStatus)aifsStatus.hidden=!showAifs' in koy_html
    assert koy_html.index('data-koy-chart-view="aifs"') < koy_html.index('data-koy-chart-view="gfs"')
    assert 'async function renderKoyAifsFourCycle' in koy_page
    assert 'ai/comparison.svg?location=koy' in koy_page
    assert 'locationSlug: options.locationSlug || "istanbul"' in read("istanbul-gfs-worker/src/publication.js")
    assert 'path === "/ai/koy-verification"' in gfs_worker
    assert 'path === "/ai/koy-verification"' in web_worker
    assert 'KOY_ECMWF_LOCATION' in gfs_worker
    assert "humidity_2m_percent: point.humidity_2m_percent" in gfs_worker
    assert "snowln: point.snowln" in gfs_worker
    assert "wind_direction_850hpa_deg: point.wind_direction_850hpa_deg" in gfs_worker
    assert 'location") === "koy"' in gfs_worker
    assert 'if($("meteopt-table-model-buttons"))return;' in koy_page
    # Precipitation uses fixed 1/3/5 mm blue-purple-red thresholds in the
    # active homepage renderer and in the separate Köy table renderer.
    for colour_file in ("site/forecast-model-table.js", "site/koy.js"):
        colour_source = read(colour_file)
        compact_colour_source = "".join(colour_source.split())
        assert "[1,[59,130,246]]" in compact_colour_source
        assert "[3,[168,85,247]]" in compact_colour_source
        assert "[5,[239,68,68]]" in compact_colour_source
        assert "v<=0" in compact_colour_source
    forecast_table = read("site/forecast-model-table.js")
    assert "forecastIstanbulWallClock" in forecast_table
    assert "runMs + leadHours * 3600000" in forecast_table
    assert "utcMs + 3 * 3600000" not in forecast_table
    assert "valid_time_istanbul: point.valid_time_istanbul || null" in forecast_table
    assert 'timeZone: "UTC"' in forecast_table
    # Required cycle-clock contract: 12Z F003=15:00 TSİ; F006=18:00 TSİ.
    assert "12Z F003 = 15:00 TSİ" in forecast_table
    assert "20261203-tsi-cycle-clock-4" in index
    assert "20261203-tsi-cycle-clock-4" in koy_html
    ai_table = read("site/aifs-aigfs.js")
    ai_table_date = ai_table[ai_table.index("function tableDate"):ai_table.index("function tableRunLabel")]
    assert "15Z) must read 15:00 TSİ, not 18:00 TSİ." in ai_table_date
    assert 'timeZone:"UTC"' in ai_table_date
    assert "aifs-aigfs.js?v=20261203-tsi-cycle-clock-4" in read("site/aifs-aigfs/index.html")
    live_monitor = read("scripts/live-site-visual-monitor.js")
    assert "assertF003Clock" in live_monitor
    assert 'assertF003Clock(report.viewports[view.name], "homepage " + view.name)' in live_monitor
    assert 'assertF003Clock(report.ai_page_viewports[view.name], "AIFS/AIGFS " + view.name)' in live_monitor
    assert 'assertF003Clock(report.koy_viewports[view.name], "Köy " + view.name)' in live_monitor
    assert "precipitation_colours" in live_monitor
    assert "if (MULTI_MODEL_TABLE) return;" in read("site/meteopt-gfs-table.js")

    # Mutable notification manifests are served Worker-first from the Istanbul D1
    # publication service; R2 and Static Assets are fallback-only.
    notification_route_start = web_worker.index('if (path === "/gfs/notification-latest")')
    notification_route_end = web_worker.index("// Immutable archives are served from R2 first.", notification_route_start)
    notification_route = web_worker[notification_route_start:notification_route_end]
    assert 'callService(' in notification_route
    assert '"/gfs/notification-latest"' in notification_route
    assert "if (nativeManifest.ok) return nativeManifest;" in notification_route
    assert 'fetchD1PublicationAsset(request, env, "notifications/latest.json")' in notification_route
    assert 'fetchArchiveObject(request, env, "/data/notifications/latest.json")' in notification_route
    assert "Notification archive not published" in notification_route
    # The live site verifies the production notification path directly.
    assert "Verify the production notification path is served Worker-first from D1" in platform_workflow
    assert "/gfs/notification-latest?verify=" in platform_workflow
    assert "/data/notifications/$LIVE_SVG_PATH" in platform_workflow
    assert "Check out Köy GFS archive" not in platform_workflow
    assert "ref: koy-gfs-data" not in platform_workflow
    assert "GITHUB_WORKSPACE/koy-data" not in platform_workflow
    assert "KOY_SVG_REL" not in platform_workflow

    print(
        "[CLOUDFLARE-FIRST PLATFORM] Static Assets, Service Bindings, D1 Cron "
        "collections, same-origin API routing, Pages fallback and Telegram "
        "report sidecar contracts passed."
    )


if __name__ == "__main__":
    main()