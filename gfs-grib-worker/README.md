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

The `.github/workflows/deploy-gfs-grib-worker.yml` workflow deploys this Worker and Container. It expects the repository secrets already used by the other Cloudflare deploy workflows:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `GFS_DISPATCH_TOKEN` (also stored as the Worker secret `GRIB_DISPATCH_TOKEN`)

The target R2 bucket already used by the site is `gfs-watch-live-archive`. The account must have Workers Paid enabled because Containers are not available on the Workers Free plan.

Manual reconciliation is available at `POST /internal/reconcile` with `Authorization: Bearer <GFS_DISPATCH_TOKEN>`. Health is available at `GET /health`.

## Safe cutover

Do not disable `.github/workflows/gfs-pressure-centers.yml` until all of these are confirmed:

1. The new Worker reports a published cycle and exactly 21 forecast steps.
2. Its JSON has the expected detector/tracking versions and the required 10 m wind-vorticity audit.
3. The website URL `/data/gfs-pressure-centers.json` returns `X-GFS-Archive-Source: R2`.
4. The R2 payload has been compared with the current GitHub-generated JSON for the same GFS cycle.

The first production deployment intentionally leaves the existing GitHub Actions schedule active. This is a parallel-run stage, not a cutover.
