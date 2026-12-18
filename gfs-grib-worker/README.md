# Cloudflare GFS GRIB2 pressure-center pipeline

This is a new, isolated producer for the existing `site/data/gfs-pressure-centers.json` contract.

## Runtime

- Cloudflare Worker Cron checks every 10 minutes for a new NOAA GFS 0.25° f120 GRIB2 file.
- It checks the five most recent 00Z/06Z/12Z/18Z cycles, newest first.
- It opens one Durable Object-managed Linux Container only when a newer f120 file is available.
- The Container runs the existing Python `eccodes` + NumPy pipeline from `scripts/pressure_centers/`. Those detector and track-building files are copied into the image unchanged.
- The Worker validates the complete 21-step f000–f120 payload and writes it to `gfs-watch-live-archive/data/gfs-pressure-centers.json`.
- The existing website Worker serves that R2 object at the same-origin URL `/data/gfs-pressure-centers.json`. If the R2 object is absent, the existing static JSON remains the fallback.

## Deployment

The `.github/workflows/deploy-gfs-grib-worker.yml` workflow deploys this Worker and Container. It expects these repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `GFS_DISPATCH_TOKEN` (also stored as the Worker secret `GRIB_DISPATCH_TOKEN`)

The Cloudflare API token must include **Account > Containers > Edit** for the exact account identified by `CLOUDFLARE_ACCOUNT_ID`. It also needs the existing Worker deployment permissions (Workers Scripts Edit) and access to the target R2 bucket. A successful deployment of the website Worker alone does not prove that the token has Containers access.

Containers are available on the **Workers Paid** plan. Confirm that Workers Paid is active on the same Cloudflare account ID used by this workflow, not a different account in the Cloudflare account switcher.

The deployment workflow now probes the Containers API before building and deploying. If access is denied, it prints the API response and stops with a targeted permission/plan diagnostic rather than waiting for the later Wrangler error.

Manual reconciliation is available at `POST /internal/reconcile` with `Authorization: Bearer <GFS_DISPATCH_TOKEN>`. Health is available at `GET /health`.

## Production cutover — 2026-12-18

The Cloudflare Container is the production GRIB2 pressure-center publisher.

Verified on 2026-12-18 for GFS cycle `2026-12-18T12:00:00Z`:

- Container health is `ok`; the latest published cycle is present in R2.
- Exactly 21 forecast steps (F000–F120) are published.
- Detector version: `2026-12-08-v15-cyclone-pressure-ceiling`.
- Tracking version: `2026-11-25-track-v3`.
- The live website responds with `X-GFS-Archive-Source: R2`.
- The R2 Worker payload, production website payload, and legacy GitHub-generated JSON passed an exact deep JSON comparison for the same cycle.
- The verified payload contained 41 cyclone tracks.

The legacy `.github/workflows/gfs-pressure-centers.yml` schedule has been retired. The workflow remains available through `workflow_dispatch` as a manual fallback, but it no longer runs every 10 minutes or automatically on source changes.

The production schedule is the Cloudflare Worker Cron `*/10 * * * *`. Keep the legacy workflow manual-only unless deliberately performing a rollback. The website continues to prefer R2 for `/data/gfs-pressure-centers.json`.
