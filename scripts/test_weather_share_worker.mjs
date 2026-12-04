import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const source=fs.readFileSync("web-worker/src/index.js","utf8").replace("export default {","globalThis.__worker = {");
const store=new Map();
const bucket={
  async put(key,value,opts={}){const bytes=value instanceof Uint8Array?new Uint8Array(value):new Uint8Array(await new Response(value).arrayBuffer());store.set(key,{bytes,customMetadata:opts.customMetadata||{},httpMetadata:opts.httpMetadata||{},uploaded:new Date()});},
  async get(key){const item=store.get(key);if(!item)return null;return {body:new Response(item.bytes).body,httpEtag:'"test-etag"',customMetadata:item.customMetadata,writeHttpMetadata(h){for(const [k,v] of Object.entries(item.httpMetadata)){if(k==="contentType")h.set("Content-Type",v);if(k==="cacheControl")h.set("Cache-Control",v);}}};},
  async list({prefix=""}={}){return {objects:[...store.entries()].filter(([k])=>k.startsWith(prefix)).map(([key,item])=>({key,uploaded:item.uploaded})),truncated:false};},
  async delete(keys){for(const key of Array.isArray(keys)?keys:[keys])store.delete(key);}
};
const sandbox={URL,Request,Response,Headers,TextEncoder,Uint8Array,Date,JSON,console,crypto:{randomUUID},setTimeout,clearTimeout};
vm.runInNewContext(source,sandbox);
const worker=sandbox.__worker;
assert.ok(worker&&typeof worker.fetch==="function");
const png=new Uint8Array(24);png.set([137,80,78,71,13,10,26,10]);
const env={LIVE_ARCHIVE:bucket};
const upload=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images?page=koy",{method:"POST",headers:{"Content-Type":"image/png"},body:png}),env);
assert.equal(upload.status,201);
const data=await upload.json();
assert.equal(data.ok,true);
assert.match(data.share_url,/^https:\/\/istanbulunhavasi\.com\/share\/[a-f0-9]{32}$/);
assert.match(data.image_url,/^https:\/\/istanbulunhavasi\.com\/api\/weather-share-images\/[a-f0-9]{32}\.png$/);
assert.equal(store.size,1);
const image=await worker.fetch(new Request(data.image_url),env);
assert.equal(image.status,200);assert.match(image.headers.get("Content-Type"),/image\/png/);
assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
const page=await worker.fetch(new Request(data.share_url),env);
assert.equal(page.status,200);
const html=await page.text();
assert.match(html,/property="og:image"/);assert.ok(html.includes(data.image_url));
assert.match(html,/Köy Evi · 7 günlük kar uyarısı/);
assert.ok(html.includes('href="https://istanbulunhavasi.com/koy#weather-alerts"'));
assert.match(html,/name="twitter:card" content="summary_large_image"/);
assert.doesNotMatch(html,/\/Users\//);
const missing=await worker.fetch(new Request("https://istanbulunhavasi.com/share/ffffffffffffffffffffffffffffffff"),env);
assert.equal(missing.status,404);
const invalid=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images",{method:"POST",headers:{"Content-Type":"text/plain"},body:"no"}),env);
assert.equal(invalid.status,415);
const noBucket=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images",{method:"POST",headers:{"Content-Type":"image/png"},body:png}),{});
assert.equal(noBucket.status,503);
console.log("Weather share Worker: R2 upload, OG preview, Köy target and request guards passed.");
