import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fingerprintSite, VERSIONED_PREFIX } from "./fingerprint_assets.mjs";

const root = mkdtempSync(path.join(tmpdir(), "fp-"));
mkdirSync(path.join(root, "basit-hava"));
mkdirSync(path.join(root, "data"));
writeFileSync(path.join(root, "app.js"), "console.log(1)");
writeFileSync(path.join(root, "site.css"), "body{}");
writeFileSync(path.join(root, "basit-hava", "basit.js"), "x()");
writeFileSync(path.join(root, "index.html"),
  '<link rel="stylesheet" href="./site.css?v=1"><script src="./app.js?v=2&app=1-ios12" defer></script>' +
  '<script src="https://cdn.example.com/lib.js"></script><script src="./missing.js"></script>');
writeFileSync(path.join(root, "basit-hava", "index.html"),
  '<script src="/basit-hava/basit.js?v=3"></script><script src="../app.js"></script>');
writeFileSync(path.join(root, "data", "skip.html"), '<script src="../app.js"></script>');

const copied = fingerprintSite(root);
const index = readFileSync(path.join(root, "index.html"), "utf8");
const basit = readFileSync(path.join(root, "basit-hava", "index.html"), "utf8");

assert.equal(copied.size, 3);
assert.match(index, /href="\/_v\/[0-9a-f]{10}\/site\.css\?v=1"/);
assert.match(index, /src="\/_v\/[0-9a-f]{10}\/app\.js\?v=2&app=1-ios12"/, "query string is kept");
assert.match(index, /src="https:\/\/cdn\.example\.com\/lib\.js"/, "external files are untouched");
assert.match(index, /src="\.\/missing\.js"/, "missing files are untouched");
assert.match(basit, /src="\/_v\/[0-9a-f]{10}\/basit-hava\/basit\.js\?v=3"/);
assert.equal(basit.match(/_v\/([0-9a-f]{10})\/app\.js/)[1], index.match(/_v\/([0-9a-f]{10})\/app\.js/)[1], "one copy per file");
assert.match(readFileSync(path.join(root, "data", "skip.html"), "utf8"), /\.\.\/app\.js/, "data/ is not rewritten");
for (const target of copied.values()) assert.ok(existsSync(path.join(root, target)), target + " exists");
assert.match(readFileSync(path.join(root, "_headers"), "utf8"), /^\/_v\/\*\n  Cache-Control: public, max-age=31536000, immutable/m);

// Same bytes -> same URL; changed bytes -> new URL.
const again = mkdtempSync(path.join(tmpdir(), "fp-"));
writeFileSync(path.join(again, "app.js"), "console.log(2)");
writeFileSync(path.join(again, "index.html"), '<script src="./app.js"></script>');
fingerprintSite(again);
assert.notEqual(readFileSync(path.join(again, "index.html"), "utf8").match(/_v\/([0-9a-f]{10})/)[1],
  index.match(/_v\/([0-9a-f]{10})\/app\.js/)[1]);
assert.ok(VERSIONED_PREFIX === "/_v/");
console.log("Fingerprint tests passed: hashed paths, kept queries, external/missing untouched, immutable headers.");
