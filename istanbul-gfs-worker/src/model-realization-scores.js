import { calculateModelRealization } from "./model-realization-score-core.js";

const SITE_BASE = "https://istanbulunhavasi.com";
const HISTORY_PATH = "/api/history/eyupsultan";
const CONTESTS = [
  {
    id: "2026-12-02",
    snapshot: "model-realization-snapshot.json",
    upper: "model-realization-upper.json",
    scores: "model-realization-scores.json",
  },
  {
    id: "2026-12-08",
    snapshot: "model-realization-2026-12-08-snapshot.json",
    upper: "model-realization-2026-12-08-upper.json",
    scores: "model-realization-2026-12-08-scores.json",
  },
];

async function fetchJson(url, fetcher, attempts = 4, allowMissing = false) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetcher(url, {
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache, no-store",
          "Pragma": "no-cache",
          "User-Agent": "Istanbul-Havasi-Model-Realization/1.0",
        },
      });
      if (allowMissing && response.status === 404) return null;
      if (!response.ok) throw new Error("HTTP " + response.status + " · " + url);
      return await response.json();
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError || new Error("Veri alınamadı: " + url);
}

async function readStoredScore(env, contest, fetcher) {
  const key = "data/" + contest.scores;
  if (env.ECMWF_ARCHIVE) {
    try {
      const object = await env.ECMWF_ARCHIVE.get(key);
      if (object) {
        const stored = await object.json();
        if (stored && stored.schema === "istanbul-model-realization-scores.v1") return stored;
      }
    } catch (error) {
      console.warn("[MODEL REALIZATION] R2 score read failed:", contest.id, String(error?.message || error));
    }
  }
  try {
    return await fetchJson(SITE_BASE + "/data/" + contest.scores, fetcher, 1, true);
  } catch (error) {
    console.warn("[MODEL REALIZATION] static score fallback unavailable:", contest.id, String(error?.message || error));
    return null;
  }
}

async function collectContestScore(env, contest, nowMs, fetcher) {
  const stored = await readStoredScore(env, contest, fetcher);
  if (stored?.final === true) {
    return { contest_id: contest.id, status: "final_preserved", updated: false };
  }

  const [snapshot, soundingsDoc, upper] = await Promise.all([
    fetchJson(SITE_BASE + "/data/" + contest.snapshot, fetcher),
    fetchJson(SITE_BASE + "/data/radiosonde-observations.json", fetcher),
    fetchJson(SITE_BASE + "/data/" + contest.upper, fetcher, 2, true),
  ]);
  if (snapshot?.schema !== "istanbul-model-realization.v1") {
    throw new Error("Frozen forecast snapshot schema is invalid: " + contest.snapshot);
  }
  if (!env.STATIONS?.fetch) throw new Error("Station Worker Service Binding is unavailable");

  const hours = Math.ceil((nowMs - Date.parse(snapshot.started_at_utc)) / 3600000) + 2;
  if (!Number.isFinite(hours) || hours < 1) throw new Error("Contest start time is invalid");
  const historyUrl = new URL(HISTORY_PATH, "https://stations.internal");
  historyUrl.searchParams.set("hours", String(hours));
  const historyResponse = await env.STATIONS.fetch(new Request(historyUrl, {
    headers: { "Cache-Control": "no-cache, no-store", "Pragma": "no-cache" },
  }));
  if (!historyResponse.ok) {
    throw new Error("Eyüpsultan history service HTTP " + historyResponse.status);
  }
  const history = await historyResponse.json();
  if (history.ok === false) throw new Error(history.error || "Eyüpsultan history service returned an error");
  if (history.station_key !== "eyupsultan") {
    throw new Error("Wrong station history: expected eyupsultan, got " + String(history.station_key));
  }
  if (!Array.isArray(history.samples) || history.samples.length < 10) {
    throw new Error("Eyüpsultan observation archive is incomplete; preserving the previous score");
  }
  const stationIds = [...new Set(history.samples
    .map(sample => String(sample.station_id || ""))
    .filter(Boolean))];
  if (!stationIds.length || stationIds.some(id => id !== "18101")) {
    throw new Error("Observation archive station id is not 18101: " + stationIds.join(","));
  }

  const soundings = Array.isArray(soundingsDoc?.soundings) ? soundingsDoc.soundings : [];
  const result = calculateModelRealization(snapshot, history.samples, nowMs, soundings, upper);
  result.station.updated_at_utc = history.updated_at_utc || null;
  result.station.latest_observation_utc = history.samples
    .map(sample => sample.observed_at_utc || sample.source_observed_at_utc || "")
    .filter(Boolean)
    .sort()
    .at(-1) || null;

  const matchedCounts = result.observations?.matched_times_by_model || {};
  const everyModelMatched = ["gfs", "ecmwf", "aifs", "aigfs"]
    .every(model => Number(matchedCounts[model]) > 0);
  if (!everyModelMatched) {
    throw new Error("Not all four models have valid station matches; preserving previous score: " +
      JSON.stringify(matchedCounts));
  }
  const missingCoreMetrics = Object.entries(result.models || {})
    .filter(([, model]) => !model.t?.n || !model.w?.n)
    .map(([key]) => key);
  if (missingCoreMetrics.length) {
    throw new Error("Models without temperature/wind matches: " + missingCoreMetrics.join(","));
  }

  if (!env.ECMWF_ARCHIVE) throw new Error("R2 archive binding is unavailable");
  const body = JSON.stringify(result, null, 2) + "\n";
  await env.ECMWF_ARCHIVE.put("data/" + contest.scores, body, {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "no-store, max-age=0",
    },
  });

  return {
    contest_id: contest.id,
    status: result.final ? "final_published" : "published",
    updated: true,
    updated_at_utc: result.updated_at_utc,
    station_samples: result.observations.fetched_samples,
    unique_observation_times: result.observations.unique_observation_times,
    matched_times_by_model: matchedCounts,
    models: Object.fromEntries(Object.entries(result.models).map(([key, model]) => [key, {
      score: model.score,
      provisional: model.provisional,
      temperature_n: model.t?.n || 0,
      precipitation_n: model.r?.n || 0,
      wind_n: model.w?.n || 0,
    }])),
  };
}

export async function refreshModelRealizationScoreArchives(env, nowMs = Date.now(), fetcher = fetch) {
  const results = [];
  for (const contest of CONTESTS) {
    try {
      results.push(await collectContestScore(env, contest, nowMs, fetcher));
    } catch (error) {
      const message = String(error?.message || error).slice(0, 300);
      console.error("[MODEL REALIZATION] score refresh failed:", contest.id, message);
      results.push({ contest_id: contest.id, status: "error", error: message, updated: false });
    }
  }
  return results;
}
