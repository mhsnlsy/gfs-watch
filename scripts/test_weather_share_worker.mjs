import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { webWorkerSource } from "./lib/load-web-worker.mjs";
const source=webWorkerSource();
const store=new Map();
const bucket={
 async put(key,value,opts={}){const bytes=value instanceof Uint8Array?new Uint8Array(value):new Uint8Array(await new Response(value).arrayBuffer());store.set(key,{bytes,customMetadata:opts.customMetadata||{},httpMetadata:opts.httpMetadata||{},uploaded:new Date()});},
 async get(key){const item=store.get(key);if(!item)return null;return{body:new Response(item.bytes).body,httpEtag:'"test-etag"',customMetadata:item.customMetadata,writeHttpMetadata(h){for(const[n,v]of Object.entries(item.httpMetadata)){if(n==="contentType")h.set("Content-Type",v);if(n==="cacheControl")h.set("Cache-Control",v);}}};},
 async list({prefix=""}={}){return{objects:[...store.entries()].filter(([k])=>k.startsWith(prefix)).map(([key,item])=>({key,uploaded:item.uploaded})),truncated:false};},
 async delete(keys){for(const k of Array.isArray(keys)?keys:[keys])store.delete(k);}
};
const assetHtml=path=>path==="/koy.html"?'<html><head><title>Köy Evi</title></head><body><section id="weather-alerts">UYARILAR</section><section id="kar-penceresi" data-latitude="__KOY_LATITUDE__" data-longitude="__KOY_LONGITUDE__"></section></body></html>':'<html><head><title>İstanbul Havası</title></head><body><section id="weather-alerts">UYARILAR</section></body></html>';
const assets={async fetch(request){return new Response(assetHtml(new URL(request.url).pathname),{status:200,headers:{"Content-Type":"text/html; charset=utf-8"}});}};
const sandbox={URL,Request,Response,Headers,TextEncoder,Uint8Array,Date,JSON,console,crypto:{randomUUID,subtle:globalThis.crypto.subtle},setTimeout,clearTimeout};
vm.runInNewContext(source,sandbox);
const worker=sandbox.__worker;
assert.ok(worker&&typeof worker.fetch==="function");
const png=new Uint8Array(24);png.set([137,80,78,71,13,10,26,10]);
const env={LIVE_ARCHIVE:bucket,ASSETS:assets};
const upload=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images?page=koy",{method:"POST",headers:{"Content-Type":"image/png"},body:png}),env);
assert.equal(upload.status,201);
const data=await upload.json();
assert.equal(data.ok,true);
assert.match(data.share_url,/^https:\/\/istanbulunhavasi\.com\/koy\?share=[a-f0-9]{32}#weather-alerts$/);
assert.doesNotMatch(data.share_url,/\/share\//);
assert.match(data.image_url,/^https:\/\/istanbulunhavasi\.com\/api\/weather-share-images\/[a-f0-9]{32}\.png$/);
assert.equal(store.size,1);
const image=await worker.fetch(new Request(data.image_url),env);
assert.equal(image.status,200);assert.match(image.headers.get("Content-Type"),/image\/png/);
assert.deepEqual(new Uint8Array(await image.arrayBuffer()),png);
const direct=await worker.fetch(new Request(data.share_url),env);
assert.equal(direct.status,200);
const html=await direct.text();
assert.match(html,/property="og:image"/);assert.ok(html.includes(data.image_url));
assert.match(html,/Köy Evi · 14 günlük kar uyarısı/);assert.match(html,/id="weather-alerts"/);
assert.match(html,/name="twitter:card" content="summary_large_image"/);
assert.doesNotMatch(html,/\/Users\//);assert.doesNotMatch(html,/\/share\//);
// Sahte Köy koordinatı: geçerli paylaşım bağlantısına sunucu yazar; secret yoksa yer tutucu kalır.
assert.ok(html.includes("__KOY_LATITUDE__"),"secret yokken koordinat yazılmaz");
assert.equal(direct.headers.get("X-Koy-Inject"),null);
const koyEnv={...env,KOY_LATITUDE:"40.123456",KOY_LONGITUDE:"39.654321"};
const directKoy=await worker.fetch(new Request(data.share_url),koyEnv);
const koyHtml=await directKoy.text();
assert.ok(koyHtml.includes('data-latitude="40.123456"')&&koyHtml.includes('data-longitude="39.654321"'),"geçerli Köy paylaşımına koordinat yazılır");
assert.ok(!koyHtml.includes("__KOY_"));
assert.equal(directKoy.headers.get("X-Koy-Inject"),null);
assert.match(directKoy.headers.get("Cache-Control"),/no-store/);
const homeUpload=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images?page=home",{method:"POST",headers:{"Content-Type":"image/png"},body:png}),env);
const homeData=await homeUpload.json();
assert.match(homeData.share_url,/^https:\/\/istanbulunhavasi\.com\/\?share=[a-f0-9]{32}#weather-alerts$/);
const home=await worker.fetch(new Request(homeData.share_url),env);
assert.equal(home.status,200);
const homeHtml=await home.text();
assert.match(homeHtml,/İstanbul Havası · 14 günlük kar uyarısı/);assert.ok(homeHtml.includes(homeData.image_url));
const missing=await worker.fetch(new Request("https://istanbulunhavasi.com/koy?share=ffffffffffffffffffffffffffffffff"),env);
assert.equal(missing.status,404);
const invalid=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images",{method:"POST",headers:{"Content-Type":"text/plain"},body:"no"}),env);
assert.equal(invalid.status,415);
const noBucket=await worker.fetch(new Request("https://istanbulunhavasi.com/api/weather-share-images",{method:"POST",headers:{"Content-Type":"image/png"},body:png}),{});
assert.equal(noBucket.status,503);
console.log("Weather share Worker: direct alerts URL, one OG image preview, home/Köy route and guards passed.");
