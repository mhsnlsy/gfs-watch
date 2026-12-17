#!/usr/bin/env python3
"""HTTP adapter for the existing, canonical NOAA GFS GRIB2 pressure pipeline.

The detector and track-building implementation are imported unchanged from
scripts/pressure_centers. This service accepts one exact GFS cycle per request.
"""
from __future__ import annotations

import json
import logging
import os
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent / "pressure_centers"))
import fetch_pressure_centers as pipeline

HOST = "0.0.0.0"
PORT = int(os.environ.get("PORT", "8080"))
MAX_BODY_BYTES = 32 * 1024

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(message)s",
)
logger = logging.getLogger("gfs-grib-container")


def parse_cycle(value: Any) -> datetime:
    if not isinstance(value, str) or not value:
        raise ValueError("cycle_utc is required")

    normalized = value[:-1] + "+00:00" if value.endswith("Z") else value
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ValueError("cycle_utc must be an ISO-8601 UTC timestamp") from exc

    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("cycle_utc must include a UTC timezone")

    parsed = parsed.astimezone(timezone.utc)
    if parsed.minute or parsed.second or parsed.microsecond or parsed.hour not in (0, 6, 12, 18):
        raise ValueError("cycle_utc must be aligned to a 00Z/06Z/12Z/18Z GFS cycle")

    # Keep the request strictly within the five-cycle window used by the
    # canonical production collector. The Worker performs this same selection.
    now = datetime.now(timezone.utc)
    candidates = pipeline.candidate_cycles(now)
    if parsed not in candidates:
        raise ValueError("cycle_utc is outside the five most recent GFS cycles")

    return parsed


def send_json(handler: BaseHTTPRequestHandler, status: int, payload: dict[str, Any]) -> None:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    handler.wfile.write(body)


class Handler(BaseHTTPRequestHandler):
    server_version = "IstanbulHavasiGRIB/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        logger.info("%s - %s", self.address_string(), fmt % args)

    def do_GET(self) -> None:
        if self.path == "/health":
            send_json(self, 200, {
                "ok": True,
                "service": "gfs-grib-container",
                "detector_version": pipeline.DETECTOR_VERSION,
                "tracking_version": pipeline.TRACKING_VERSION,
                "forecast_hours": pipeline.FORECAST_HOURS,
                "checked_at_utc": datetime.now(timezone.utc).isoformat(),
            })
            return
        send_json(self, 404, {"ok": False, "error": "not_found"})

    def do_POST(self) -> None:
        if self.path != "/analyze":
            send_json(self, 404, {"ok": False, "error": "not_found"})
            return

        content_length = self.headers.get("Content-Length")
        try:
            size = int(content_length or "0")
        except ValueError:
            send_json(self, 400, {"ok": False, "error": "invalid_content_length"})
            return

        if size <= 0 or size > MAX_BODY_BYTES:
            send_json(self, 413, {"ok": False, "error": "invalid_request_size"})
            return

        try:
            request_doc = json.loads(self.rfile.read(size).decode("utf-8"))
            if not isinstance(request_doc, dict):
                raise ValueError("request body must be a JSON object")
            cycle = parse_cycle(request_doc.get("cycle_utc"))
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            send_json(self, 400, {"ok": False, "error": "invalid_request", "detail": str(exc)})
            return

        cycle_text = cycle.strftime("%Y-%m-%dT%H:%M:%SZ")
        logger.info("Starting NOAA GFS GRIB2 analysis for %s", cycle_text)

        try:
            result = pipeline.analyze_cycle(cycle)
            if result.get("status") != "ok":
                raise RuntimeError("canonical pipeline returned a non-ok result")
            if result.get("cycle_utc") != cycle_text:
                raise RuntimeError("canonical pipeline returned a different GFS cycle")
            if len(result.get("forecast_steps", [])) != len(pipeline.FORECAST_HOURS):
                raise RuntimeError("canonical pipeline returned an incomplete forecast")
            logger.info(
                "Completed cycle=%s steps=%s download_bytes=%s centers=%s tracks=%s",
                cycle_text,
                len(result["forecast_steps"]),
                result.get("download_bytes"),
                len(result.get("analysis", {}).get("centers", [])),
                len(result.get("tracks", [])),
            )
            send_json(self, 200, result)
        except Exception as exc:
            logger.exception("GRIB2 analysis failed for %s", cycle_text)
            send_json(self, 502, {
                "ok": False,
                "error": "grib2_analysis_failed",
                "cycle_utc": cycle_text,
                "detail": str(exc)[:1200],
            })


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    logger.info("GRIB2 container listening on %s:%s", HOST, PORT)
    server.serve_forever(poll_interval=0.5)


if __name__ == "__main__":
    main()
