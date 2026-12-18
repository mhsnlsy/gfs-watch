#!/usr/bin/env python3
"""Cloudflare Linux Container runner for GNSS ISTA and Istanbul radiosonde jobs."""
from __future__ import annotations

import json
import logging
import os
import subprocess
import sys
import threading
import uuid
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

ROOT = Path("/app")
PORT = int(os.environ.get("PORT", "8080"))
MAX_BODY_BYTES = 16 * 1024 * 1024
LOG = logging.getLogger("gfs-observations-container")
logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")

RUN_LOCK = threading.Lock()


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def send_json(handler: BaseHTTPRequestHandler, status: int, payload: dict[str, Any]) -> None:
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    handler.send_response(status)
    handler.send_header("Content-Type", "application/json; charset=utf-8")
    handler.send_header("Content-Length", str(len(body)))
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    handler.wfile.write(body)


def run_command(args: list[str], cwd: Path, env: dict[str, str], label: str) -> tuple[str, str]:
    LOG.info("Starting task=%s command=%s", label, " ".join(args))
    result = subprocess.run(args, cwd=str(cwd), env=env, text=True, capture_output=True, check=False)
    if result.stdout:
        for line in result.stdout.splitlines()[-40:]:
            LOG.info("%s stdout: %s", label, line[:1200])
    if result.stderr:
        for line in result.stderr.splitlines()[-40:]:
            LOG.warning("%s stderr: %s", label, line[:1200])
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "no command output")[-6000:]
        raise RuntimeError(f"{label} exited with code {result.returncode}: {detail}")
    return result.stdout, result.stderr


def run_gnss(request: dict[str, Any]) -> dict[str, Any]:
    mode = request.get("mode")
    if mode not in ("prelim", "final"):
        raise ValueError("GNSS mode must be prelim or final")
    day = request.get("day")
    task_id = str(request.get("task_id") or uuid.uuid4().hex)[:64]
    work = Path("/tmp/gfs-watch-gnss") / task_id
    work.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["GNSS_WORK"] = str(work)
    if not env.get("GNSS_INGEST_URL") or not env.get("GNSS_INGEST_TOKEN"):
        raise RuntimeError("GNSS ingest URL/token is not configured in the Container")
    args = [sys.executable, "ista_job.py", mode]
    if mode == "final":
        if not isinstance(day, str) or len(day) != 10:
            raise ValueError("GNSS final requires day in YYYY-MM-DD format")
        args.append(day)
    stdout, _ = run_command(args, ROOT / "scripts/gnss_ista", env, f"gnss-{mode}")
    if "gönderildi:" in stdout:
        result_status = "uploaded_to_station_worker"
    elif "::notice::" in stdout:
        result_status = "products_not_ready_retry_next_cycle"
    else:
        raise RuntimeError("GNSS script finished without confirming ingest or a not-ready notice")
    return {
        "ok": True,
        "task": "gnss-" + mode,
        "day": day if mode == "final" else None,
        "result": result_status,
        "ingest_url": env["GNSS_INGEST_URL"],
        "stdout_tail": stdout[-3000:],
        "completed_at_utc": utc_now(),
    }


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def run_igra(request: dict[str, Any]) -> dict[str, Any]:
    climate = request.get("climatology")
    climate_path = ROOT / "data/igra-climatology.json"
    if isinstance(climate, dict) and isinstance(climate.get("groups"), dict) and climate["groups"]:
        write_json(climate_path, climate)
    stdout, _ = run_command(
        [sys.executable, "scripts/update_igra_observations.py"],
        ROOT,
        os.environ.copy(),
        "noaa-igra",
    )
    observations = read_json(ROOT / "site/data/igra-observations.json")
    climatology = read_json(climate_path)
    if observations.get("schema") != "istanbul-igra-radiosonde-observations.v1":
        raise RuntimeError("IGRA script returned an unexpected observation schema")
    if observations.get("source", {}).get("station_id") != "TUM00017064":
        raise RuntimeError("IGRA script returned an unexpected station")
    if int(observations.get("sounding_count", 0)) <= 0:
        raise RuntimeError("IGRA script returned no soundings")
    groups = climatology.get("groups")
    if not isinstance(groups, dict) or len(groups) != 12:
        raise RuntimeError("IGRA 1991-2020 climatology is incomplete")
    return {
        "ok": True,
        "task": "igra",
        "observations": observations,
        "climatology": climatology,
        "summary": {
            "sounding_count": observations["sounding_count"],
            "latest_500hpa_observation_utc": observations.get("latest_500hpa_observation_utc"),
            "latest_850hpa_observation_utc": observations.get("latest_850hpa_observation_utc"),
            "climatology_months": len(groups),
            "completed_at_utc": utc_now(),
            "stdout_tail": stdout[-2000:],
        },
    }


def run_gts(request: dict[str, Any]) -> dict[str, Any]:
    igra = request.get("igra_observations")
    previous = request.get("previous_radiosonde")
    if not isinstance(igra, dict) or igra.get("schema") != "istanbul-igra-radiosonde-observations.v1":
        raise ValueError("GTS merge requires the current IGRA observation archive")
    if not isinstance(previous, dict):
        previous = {}
    write_json(ROOT / "site/data/igra-observations.json", igra)
    write_json(ROOT / "site/data/radiosonde-observations.json", previous)
    env = os.environ.copy()
    env["NWSTG_FULL_SCAN"] = "true" if request.get("full_scan") else "false"
    stdout, _ = run_command(
        [sys.executable, "scripts/update_gts_raob_observations.py"],
        ROOT,
        env,
        "nwstg-gts-raob",
    )
    output = read_json(ROOT / "site/data/radiosonde-observations.json")
    if output.get("schema") != "istanbul-radiosonde-observations.v1":
        raise RuntimeError("GTS/IGRA merge returned an unexpected schema")
    if output.get("source", {}).get("wmo_station_id") != "17064":
        raise RuntimeError("GTS/IGRA merge returned an unexpected WMO station")
    if int(output.get("sounding_count", 0)) <= 0:
        raise RuntimeError("GTS/IGRA merge returned no soundings")
    if output.get("climatology", {}).get("period") != "1991-2020":
        raise RuntimeError("GTS/IGRA merge lost the 1991-2020 climatology")
    return {
        "ok": True,
        "task": "gts",
        "radiosonde": output,
        "summary": {
            "sounding_count": output["sounding_count"],
            "latest_500hpa_observation_utc": output.get("latest_500hpa_observation_utc"),
            "latest_850hpa_observation_utc": output.get("latest_850hpa_observation_utc"),
            "live_feed_status": output.get("live_feed", {}).get("status"),
            "source_counts": output.get("source_counts"),
            "full_scan": bool(request.get("full_scan")),
            "completed_at_utc": utc_now(),
            "stdout_tail": stdout[-2000:],
        },
    }


def run_task(request: dict[str, Any]) -> dict[str, Any]:
    task = request.get("task")
    if task in ("gnss-prelim", "gnss-final"):
        normalized = dict(request)
        normalized["mode"] = "prelim" if task == "gnss-prelim" else "final"
        return run_gnss(normalized)
    if task == "igra":
        return run_igra(request)
    if task == "gts":
        return run_gts(request)
    raise ValueError("unsupported observations task")


class Handler(BaseHTTPRequestHandler):
    server_version = "GFSWatchObservations/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        LOG.info("%s - %s", self.address_string(), fmt % args)

    def do_GET(self) -> None:
        if self.path == "/health":
            send_json(self, 200, {
                "ok": True,
                "service": "gfs-watch-observations-container",
                "rtklib": Path("/usr/local/bin/rnx2rtkp").exists(),
                "antenna_file": (ROOT / "scripts/gnss_ista/igs20.atx").exists(),
                "python": sys.version.split()[0],
                "checked_at_utc": utc_now(),
            })
            return
        send_json(self, 404, {"ok": False, "error": "not_found"})

    def do_POST(self) -> None:
        if self.path != "/run":
            send_json(self, 404, {"ok": False, "error": "not_found"})
            return
        try:
            size = int(self.headers.get("Content-Length") or "0")
        except ValueError:
            send_json(self, 400, {"ok": False, "error": "invalid_content_length"})
            return
        if size <= 0 or size > MAX_BODY_BYTES:
            send_json(self, 413, {"ok": False, "error": "invalid_request_size"})
            return
        try:
            request = json.loads(self.rfile.read(size).decode("utf-8"))
            if not isinstance(request, dict):
                raise ValueError("request body must be a JSON object")
        except (UnicodeDecodeError, json.JSONDecodeError, ValueError) as exc:
            send_json(self, 400, {"ok": False, "error": "invalid_request", "detail": str(exc)})
            return

        if not RUN_LOCK.acquire(blocking=False):
            send_json(self, 409, {"ok": False, "error": "container_busy"})
            return
        try:
            result = run_task(request)
            send_json(self, 200, result)
        except Exception as exc:
            LOG.exception("Observation task failed")
            send_json(self, 502, {
                "ok": False,
                "error": "observation_task_failed",
                "detail": str(exc)[:3000],
                "completed_at_utc": utc_now(),
            })
        finally:
            RUN_LOCK.release()


def main() -> None:
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    LOG.info("Observations Container listening on port %s", PORT)
    server.serve_forever(poll_interval=0.5)


if __name__ == "__main__":
    main()
