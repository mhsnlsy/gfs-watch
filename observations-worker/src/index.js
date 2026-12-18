import { DurableObject, WorkflowEntrypoint } from "cloudflare:workers";

const PORT = 8080;
const SITE_ORIGIN_DEFAULT = "https://istanbulunhavasi.com";
const OUTPUT_KEYS = {
  igra: "data/igra-observations.json",
  climatology: "data/igra-climatology.json",
  radiosonde: "data/radiosonde-observations.json",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

function tokenMatches(request, env) {
  const expected = String(env.GFS_DISPATCH_TOKEN || "");
  const supplied = String(request.headers.get("Authorization") || "");
  if (!expected || !supplied.startsWith("Bearer ")) return false;
  const token = supplied.slice(7);
  if (token.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  return diff === 0;
}

async function readJsonR2(env, key, fallbackPath = null) {
  if (env.LIVE_ARCHIVE) {
    const object = await env.LIVE_ARCHIVE.get(key).catch(() => null);
    if (object) {
      try { return await object.json(); } catch { return null; }
    }
  }
  if (fallbackPath) {
    try {
      const response = await fetch(new URL(fallbackPath, env.SITE_ORIGIN || SITE_ORIGIN_DEFAULT), {
        headers: { "Accept": "application/json", "Cache-Control": "no-cache" },
        signal: AbortSignal.timeout(30_000),
      });
      if (response.ok) return await response.json();
    } catch (error) {
      console.warn("Observations static fallback failed for", key, String(error?.message || error));
    }
  }
  return null;
}

async function writeJsonR2(env, key, document, schema) {
  if (!env.LIVE_ARCHIVE || typeof env.LIVE_ARCHIVE.put !== "function") {
    throw new Error("LIVE_ARCHIVE R2 binding is unavailable");
  }
  const serialized = JSON.stringify(document);
  await env.LIVE_ARCHIVE.put(key, serialized, {
    httpMetadata: { contentType: "application/json; charset=utf-8", cacheControl: "no-store, max-age=0" },
    customMetadata: {
      schema,
      updated_at_utc: document.generated_at_utc || document.updated_at_utc || new Date().toISOString(),
      source: "Cloudflare-Observations-Workflow",
    },
  });
  return new TextEncoder().encode(serialized).byteLength;
}

function validateIgra(document, climatology) {
  if (!document || document.schema !== "istanbul-igra-radiosonde-observations.v1" ||
      document.source?.station_id !== "TUM00017064" || document.source?.version !== "IGRA 2.2" ||
      !(Number(document.sounding_count) > 0) ||
      document.climatology?.period !== "1991-2020" ||
      !climatology || climatology.period !== "1991-2020" ||
      !climatology.groups || Object.keys(climatology.groups).length !== 12) {
    throw new Error("IGRA observation/climatology contract failed");
  }
  return true;
}

function validateRadiosonde(document) {
  if (!document || document.schema !== "istanbul-radiosonde-observations.v1" ||
      document.source?.station_id !== "TUM00017064" || document.source?.wmo_station_id !== "17064" ||
      !(Number(document.sounding_count) > 0) ||
      document.climatology?.period !== "1991-2020" ||
      !["station_report_found", "feed_available_no_station_report", "feed_unavailable"].includes(document.live_feed?.status)) {
    throw new Error("GTS/IGRA merged radiosonde contract failed");
  }
  return true;
}

function scheduledTask(cron) {
  if (cron === "25 * * * *") return "gnss-prelim";
  if (cron === "40 19 * * *") return "gnss-final";
  if (cron === "30 3 * * *") return "igra";
  if (cron === "7,37 * * * *") return "gts";
  return null;
}

async function waitForContainer(stub, timeoutMs = 120_000) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const response = await stub.fetch("https://container/health");
      if (response.ok) return await response.json();
      lastError = new Error("Container health HTTP " + response.status);
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error("Observations Container did not become ready: " + String(lastError?.message || lastError));
}

async function executeContainerTask(env, task, args = {}) {
  const id = env.OBSERVATIONS_CONTAINER.idFromName(
    "observations-" + task + "-" + (args.task_id || crypto.randomUUID())
  );
  const stub = env.OBSERVATIONS_CONTAINER.get(id);
  await waitForContainer(stub);
  const response = await stub.fetch(new Request("https://container/run", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Accept": "application/json" },
    body: JSON.stringify({ ...args, task }),
  }));
  const body = await response.text();
  let result;
  try { result = JSON.parse(body); }
  catch { throw new Error("Observations Container returned non-JSON HTTP " + response.status + ": " + body.slice(0, 600)); }
  if (!response.ok || result.ok !== true) {
    throw new Error("Observations Container HTTP " + response.status + ": " + String(result.detail || result.error || body).slice(0, 3000));
  }
  return result;
}

async function runTask(env, task, args = {}) {
  const taskId = args.task_id || crypto.randomUUID();
  if (task === "gnss-prelim") {
    return await executeContainerTask(env, task, { ...args, task_id: taskId });
  }
  if (task === "gnss-final") {
    const day = args.day || new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    return await executeContainerTask(env, task, { ...args, day, task_id: taskId });
  }
  if (task === "igra") {
    const climatology = await readJsonR2(env, OUTPUT_KEYS.climatology);
    const result = await executeContainerTask(env, task, { climatology, task_id: taskId });
    validateIgra(result.observations, result.climatology);
    const observationBytes = await writeJsonR2(env, OUTPUT_KEYS.igra, result.observations, result.observations.schema);
    const climateBytes = await writeJsonR2(env, OUTPUT_KEYS.climatology, result.climatology, "noaa-igra-climatology-1991-2020.v1");
    return {
      ...result.summary,
      task: "igra",
      r2: { observations_key: OUTPUT_KEYS.igra, observations_bytes: observationBytes, climatology_key: OUTPUT_KEYS.climatology, climatology_bytes: climateBytes },
    };
  }
  if (task === "gts") {
    const [igra, previous] = await Promise.all([
      readJsonR2(env, OUTPUT_KEYS.igra, "/data/igra-observations.json"),
      readJsonR2(env, OUTPUT_KEYS.radiosonde, "/data/radiosonde-observations.json"),
    ]);
    if (!igra) throw new Error("IGRA observations archive unavailable; GTS merge is not safe to run");
    const result = await executeContainerTask(env, task, {
      igra_observations: igra,
      previous_radiosonde: previous || {},
      full_scan: Boolean(args.full_scan),
      task_id: taskId,
    });
    validateRadiosonde(result.radiosonde);
    const bytes = await writeJsonR2(env, OUTPUT_KEYS.radiosonde, result.radiosonde, result.radiosonde.schema);
    return { ...result.summary, task: "gts", r2: { key: OUTPUT_KEYS.radiosonde, bytes } };
  }
  throw new Error("Unsupported observations task: " + task);
}

export class ObservationsContainer extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.starting = null;
    this.monitoring = null;
    this.jobPromise = null;
    if (ctx.container?.running) this.observeExit();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      await this.ensureStarted();
      const response = await this.ctx.container.getTcpPort(PORT).fetch("http://container/health");
      return response;
    }
    if (request.method !== "POST" || url.pathname !== "/run") return json({ ok: false, error: "not_found" }, 404);
    if (this.jobPromise) return json({ ok: false, error: "container_busy" }, 409);
    this.jobPromise = this.forward(request);
    try { return await this.jobPromise; }
    finally { this.jobPromise = null; }
  }

  async forward(request) {
    await this.ensureStarted();
    const url = new URL(request.url);
    url.protocol = "http:";
    url.host = "container";
    const forwarded = new Request(url, request);
    forwarded.headers.delete("host");
    return this.ctx.container.getTcpPort(PORT).fetch(forwarded);
  }

  async ensureStarted() {
    this.starting ??= this.startAndWait().finally(() => { this.starting = null; });
    await this.starting;
  }

  async startAndWait() {
    const container = this.ctx.container;
    if (!container) throw new Error("Observations Container binding is unavailable");
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: "standard-1",
        enableInternet: true,
        env: {
          GNSS_INGEST_URL: this.env.GNSS_INGEST_URL || "https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api/gnss/ista",
          GNSS_INGEST_TOKEN: this.env.INDOOR_INGEST_TOKEN || "",
        },
      });
    }
    this.observeExit();
    await container.setInactivityTimeout(30_000);
    const port = container.getTcpPort(PORT);
    for (let attempt = 0; attempt < 180; attempt += 1) {
      try {
        const response = await port.fetch("http://container/health", { signal: AbortSignal.timeout(2500) });
        const body = await response.json().catch(() => null);
        if (response.ok && body?.ok && body?.rtklib && body?.antenna_file) return;
      } catch {
        // Wait while Linux image boots and starts its HTTP server.
      }
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error("Observations Container did not become ready on port " + PORT);
  }

  observeExit() {
    if (this.monitoring || !this.ctx.container) return;
    const monitor = this.ctx.container.monitor()
      .then(() => console.log("Observations Container exited"))
      .catch(error => console.error("Observations Container failed:", String(error?.message || error)))
      .finally(() => { if (this.monitoring === monitor) this.monitoring = null; });
    this.monitoring = monitor;
    this.ctx.waitUntil(monitor);
  }
}

export class ObservationsWorkflow extends WorkflowEntrypoint {
  async run(event, step) {
    const payload = event?.payload && typeof event.payload === "object" ? event.payload : {};
    const task = payload.task || scheduledTask(event?.schedule?.cron);
    if (!task) return { ok: false, status: "ignored_schedule", cron: event?.schedule?.cron || null };
    if (!["gnss-prelim", "gnss-final", "igra", "gts"].includes(task)) {
      throw new Error("Unsupported workflow task: " + task);
    }

    if (task === "gnss-prelim") {
      return await step.do("GNSS preliminary 24-hour window", () =>
        runTask(this.env, task, { task_id: crypto.randomUUID() })
      );
    }
    if (task === "gnss-final") {
      const baseDay = new Date().toISOString().slice(0, 10);
      const days = payload.day ? [payload.day] : [
        new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
        new Date(Date.now() - 1 * 86_400_000).toISOString().slice(0, 10),
      ];
      const results = [];
      for (const day of days) {
        const result = await step.do("GNSS final " + day, () =>
          runTask(this.env, task, { day, task_id: crypto.randomUUID() })
        );
        results.push(result);
      }
      return { ok: true, task, days, results };
    }
    if (task === "igra") {
      const result = await step.do("NOAA IGRA 45-day archive and 1991-2020 climatology", () =>
        runTask(this.env, task, { task_id: crypto.randomUUID() })
      );
      const merged = await step.do("Merge fresh IGRA with NWSTG GTS TEMP", () =>
        runTask(this.env, "gts", { full_scan: true, task_id: crypto.randomUUID() })
      );
      return { ok: true, task: "igra-and-gts", igra: result, gts: merged };
    }
    return await step.do("NWSTG GTS TEMP and IGRA fallback merge", () =>
      runTask(this.env, "gts", { full_scan: Boolean(payload.full_scan), task_id: crypto.randomUUID() })
    );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if ((request.method === "GET" || request.method === "HEAD") && path === "/health") {
      return json({
        ok: Boolean(env.LIVE_ARCHIVE && env.OBSERVATIONS_CONTAINER && env.OBSERVATIONS_FLOW),
        service: "gfs-watch-observations",
        runtime: "Cloudflare Workflows + Linux Container + R2",
        scheduled_workflows: "not enabled in first deployment; kept manual until R2 parity is verified",
        checked_at_utc: new Date().toISOString(),
      });
    }
    if (request.method === "POST" && path === "/internal/run") {
      if (!tokenMatches(request, env)) return json({ ok: false, error: "unauthorized" }, 401);
      let body;
      try { body = await request.json(); }
      catch { return json({ ok: false, error: "invalid_json" }, 400); }
      const task = body?.task;
      if (!["gnss-prelim", "gnss-final", "igra", "gts"].includes(task)) {
        return json({ ok: false, error: "invalid_task" }, 400);
      }
      const id = "manual-" + task + "-" + crypto.randomUUID();
      const instance = await env.OBSERVATIONS_FLOW.create({
        id,
        params: {
          task,
          day: typeof body.day === "string" ? body.day : undefined,
          full_scan: body.full_scan === true,
        },
      });
      return json({ ok: true, workflow_id: instance.id, task, status: "queued" }, 202);
    }
    if (request.method === "GET" && path === "/internal/status") {
      if (!tokenMatches(request, env)) return json({ ok: false, error: "unauthorized" }, 401);
      const id = url.searchParams.get("id");
      if (!id || !id.startsWith("manual-")) return json({ ok: false, error: "invalid_workflow_id" }, 400);
      try {
        const instance = await env.OBSERVATIONS_FLOW.get(id);
        const status = await instance.status();
        return json({ ok: true, workflow_id: id, status });
      } catch {
        return json({ ok: false, error: "workflow_not_found" }, 404);
      }
    }
    return json({ ok: false, error: "not_found" }, 404);
  },
};
