import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const sandbox = { console, Object, RegExp };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("site/basit-hava/i18n.js", "utf8"), sandbox);
const I = sandbox.BasitI18n;
assert.ok(I);
assert.equal(I.lang, "tr", "belge yokken varsayılan Türkçe");
const { tr, en } = I.packs;

// Dil seçimi
assert.equal(I.pick("?lang=en", null), "en");
assert.equal(I.pick("?x=1&lang=tr", "en"), "tr");
assert.equal(I.pick("", "en"), "en");
assert.equal(I.pick("", null), "tr");
assert.equal(I.pick("?lang=de", null), "tr");
assert.equal(I.pick("", "de"), "tr");

// İki dilde aynı anahtarlar ve aynı türler
const keys = pack => Object.keys(pack).sort().join(",");
assert.equal(keys(tr), keys(en), "tr ve en aynı anahtarlara sahip olmalı");
for (const key of Object.keys(tr)) {
  assert.equal(typeof tr[key], typeof en[key], key + " türü eşleşmeli");
  if (typeof tr[key] === "function") assert.equal(tr[key].length, en[key].length, key + " parametre sayısı eşleşmeli");
  if (Array.isArray(tr[key])) assert.equal(tr[key].length, en[key].length, key + " dizi uzunluğu eşleşmeli");
  if (tr[key] && typeof tr[key] === "object" && !Array.isArray(tr[key])) assert.equal(keys(tr[key]), keys(en[key]), key + " alt anahtarları eşleşmeli");
}

// basit.js'in kullandığı her L.xxx anahtarı tanımlı olmalı
const used = new Set([...fs.readFileSync("site/basit-hava/basit.js", "utf8").matchAll(/\bL\.([A-Za-z0-9_]+)/g)].map(m => m[1]));
assert.ok(used.size > 40, "beklenen sayıda anahtar kullanılıyor: " + used.size);
for (const key of used) { assert.ok(key in tr, "tr'de eksik: " + key); assert.ok(key in en, "en'de eksik: " + key); }
// index.html'deki data-i18n anahtarları
const html = fs.readFileSync("site/basit-hava/index.html", "utf8");
for (const m of html.matchAll(/data-i18n(?:-aria)?="([A-Za-z0-9]+)"/g)) assert.ok(m[1] in en && m[1] in tr, "data-i18n anahtarı eksik: " + m[1]);

// İngilizce metinlerde Türkçe karakter kalmamalı (marka adı ve istasyon adı hariç)
const allowed = /Eyüpsultan|Güzeltepe|Türkçe/g;
function walk(value, path) {
  if (typeof value === "string") {
    assert.ok(!/[çğıöşüÇĞİÖŞÜâ]/.test(value.replace(allowed, "")), "İngilizce metinde Türkçe karakter: " + path + " = " + value);
  } else if (typeof value === "function") {
    const out = value("a", "b", "c", "d", "e");
    if (typeof out === "string") assert.ok(!/[çğıöşüÇĞİÖŞÜâ]/.test(out.replace(allowed, "")), "İngilizce işlevde Türkçe karakter: " + path + " → " + out);
  } else if (Array.isArray(value)) value.forEach((v, i) => walk(v, path + "[" + i + "]"));
  else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, path + "." + k);
}
walk(Object.fromEntries(Object.entries(en).filter(([k]) => !["langTitle"].includes(k))), "en");
// Cümle kuran işlevler
assert.equal(en.startsAt("Rain", true, "14:00"), "Rain may start around 14:00 today.");
assert.equal(en.diffText("2.0", false), "2.0° cooler than today.");
assert.equal(tr.diffText("2,0", true), "Bugünden 2,0° daha sıcak.");
console.log("Basit i18n tests passed: language pick, tr/en key parity, used keys defined, no Turkish left in English.");
