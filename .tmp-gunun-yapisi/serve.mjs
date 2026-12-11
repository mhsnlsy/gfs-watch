// Geçici test sunucusu: site/ dosyalarını sunar, /api/* isteklerini canlı siteye yönlendirir.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
const ROOT = path.resolve("site");
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".svg": "image/svg+xml", ".css": "text/css" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname.startsWith("/api/")) {
    try {
      const r = await fetch("https://istanbulunhavasi.com" + url.pathname + url.search, { headers: { "User-Agent": "gunun-yapisi-test" } });
      res.writeHead(r.status, { "Content-Type": r.headers.get("content-type") || "application/json" });
      res.end(Buffer.from(await r.arrayBuffer()));
    } catch (e) { res.writeHead(502); res.end(String(e)); }
    return;
  }
  let p = url.pathname === "/gunun-yapisi" ? "/gunun-yapisi.html" : url.pathname;
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    res.end(body);
  } catch { res.writeHead(404); res.end("yok"); }
}).listen(8080, () => console.log("http://localhost:8080"));
