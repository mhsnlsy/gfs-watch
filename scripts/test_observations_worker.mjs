import assert from "node:assert/strict";
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("observations-worker/wrangler.jsonc", "utf8"));
assert.equal(config.name, "gfs-watch-observations");
assert.ok(config.workflows.some(item => item.binding === "OBSERVATIONS_FLOW" && item.class_name === "ObservationsWorkflow"));
assert.ok(config.containers.some(item => item.class_name === "ObservationsContainer"));
assert.ok(config.r2_buckets.some(item => item.binding === "LIVE_ARCHIVE" && item.bucket_name === "gfs-watch-live-archive"));

const source = fs.readFileSync("observations-worker/src/index.js", "utf8");
for (const task of ["gnss-prelim", "gnss-final", "igra", "gts"]) assert.ok(source.includes(task));
assert.match(source, /class ObservationsWorkflow extends WorkflowEntrypoint/);
assert.match(source, /class ObservationsContainer extends DurableObject/);
assert.match(source, /INDOOR_INGEST_TOKEN/);
assert.match(source, /data\/igra-observations\.json/);
assert.match(source, /data\/radiosonde-observations\.json/);
assert.match(source, /new Date\(Date\.now\(\) - 2 \* 86_400_000\)/);
assert.match(source, /runTask\(this\.env, "gts"/);

const docker = fs.readFileSync("observations-worker/Dockerfile", "utf8");
for (const item of ["hatanaka==2.8.0", "numpy==2.1.3", "fm35_decoder==2.0.2", "RTKLIB", "rnx2rtkp", "igs20.atx"]) {
  assert.ok(docker.includes(item), "Dockerfile missing " + item);
}

const server = fs.readFileSync("observations-worker/container/server.py", "utf8");
for (const item of ["run_gnss", "run_igra", "run_gts", "istanbul-igra-radiosonde-observations.v1", "istanbul-radiosonde-observations.v1"]) {
  assert.ok(server.includes(item), "Container server missing " + item);
}
console.log("Observations Worker architecture contract passed.");
