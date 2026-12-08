// Long-lived browser caching for the assembled static site (never the sources).
//
// Every local .js/.css file referenced from an HTML page is copied to
// /_v/<content-hash>/<original path> and the page is pointed at that copy.
// Because the URL changes whenever the file's bytes change, those copies can be
// cached for a year ("immutable"); a forgotten ?v= bump can no longer serve a
// stale file. Run after build_ios12.mjs so the hash covers the final bytes.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, existsSync, copyFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const VERSIONED_PREFIX = "/_v/";
export const HEADERS_RULE = `${VERSIONED_PREFIX}*\n  Cache-Control: public, max-age=31536000, immutable\n`;

function htmlFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) {
      if (name !== "data" && name !== "_v") htmlFiles(file, out);
    } else if (name.endsWith(".html")) out.push(file);
  }
  return out;
}

// Returns the rewritten HTML and the files that were fingerprinted.
export function fingerprintHtml(html, htmlFile, root, copied = new Map()) {
  const attr = /(\b(?:src|href)\s*=\s*)(["'])([^"']+?\.(?:js|css))((?:\?[^"']*)?)\2/gi;
  return html.replace(attr, (all, lead, quote, url, query) => {
    if (/^(?:[a-z]+:)?\/\//i.test(url) || url.startsWith(VERSIONED_PREFIX)) return all;
    const local = url.startsWith("/")
      ? path.join(root, url)
      : path.join(path.dirname(htmlFile), url);
    if (!existsSync(local) || !statSync(local).isFile()) return all;
    const relative = path.relative(root, local).split(path.sep).join("/");
    if (relative.startsWith("..")) return all;
    let target = copied.get(relative);
    if (!target) {
      const hash = createHash("sha256").update(readFileSync(local)).digest("hex").slice(0, 10);
      target = `${VERSIONED_PREFIX}${hash}/${relative}`;
      const destination = path.join(root, target);
      mkdirSync(path.dirname(destination), { recursive: true });
      copyFileSync(local, destination);
      copied.set(relative, target);
    }
    return lead + quote + target + query + quote;
  });
}

export function fingerprintSite(root) {
  const copied = new Map();
  for (const file of htmlFiles(root)) {
    const html = readFileSync(file, "utf8");
    const next = fingerprintHtml(html, file, root, copied);
    if (next !== html) writeFileSync(file, next);
  }
  const headersFile = path.join(root, "_headers");
  const existing = existsSync(headersFile) ? readFileSync(headersFile, "utf8") : "";
  if (!existing.includes(`${VERSIONED_PREFIX}*`)) {
    writeFileSync(headersFile, (existing && !existing.endsWith("\n") ? existing + "\n" : existing) + HEADERS_RULE);
  }
  return copied;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(process.argv[2] || "web-worker/public");
  const copied = fingerprintSite(root);
  console.log(`Fingerprinted ${copied.size} JS/CSS files under ${VERSIONED_PREFIX} in ${root}`);
}
