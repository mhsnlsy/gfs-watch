// /gunun-yapisi ekranındaki her yapı için fotoğrafı ve atfını Wikimedia'dan çözer.
// Kaynak: site/gunun-yapisi-data.js içindeki "wiki" (İngilizce Vikipedi madde adı).
// Maddenin ana görseli alınır, Commons'tan çeken kişi ve lisans okunur, özgür lisanslı olmayanlar atlanır.
// Çıktı: site/gunun-yapisi-foto.json. Sayfa bu dosyayı okur; tarayıcı yalnızca upload.wikimedia.org'dan resmi indirir.
// Kullanım: node scripts/resolve_gunun_yapisi_photos.mjs [çıktı-yolu]
import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const DATA = "site/gunun-yapisi-data.js";
const OUT = process.argv[2] || "site/gunun-yapisi-foto.json";
const UA = "istanbulunhavasi-gunun-yapisi/1.0 (https://istanbulunhavasi.com)";
const WIDTH = 1920;
// Sayfa satırı başına ayrı fotoğraf seçmek gerekirse: { id: "File:...jpg" }.
const OVERRIDES = JSON.parse(readFileSync("scripts/gunun-yapisi-foto-secim.json", "utf8"));

function loadBuildings() {
  const sandbox = {};
  vm.runInNewContext(readFileSync(DATA, "utf8"), { window: sandbox, globalThis: sandbox });
  return sandbox.ISTANBUL_YAPILAR;
}

async function api(host, params) {
  const url = new URL("https://" + host + "/w/api.php");
  for (const [k, v] of Object.entries({ format: "json", formatversion: "2", ...params })) url.searchParams.set(k, v);
  for (let attempt = 1; attempt <= 4; attempt++) {
    const response = await fetch(url, { headers: { "User-Agent": UA } });
    if (response.ok) return response.json();
    await new Promise(r => setTimeout(r, attempt * 2000));
  }
  throw new Error("API hatası: " + url);
}

const stripHtml = s => String(s || "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"')
  .replace(/&#0?39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

const buildings = loadBuildings();
const problems = [];
const titles = buildings.map(b => b.wiki);
const pageImage = {};
for (let i = 0; i < titles.length; i += 40) {
  const doc = await api("en.wikipedia.org", { action: "query", prop: "pageimages", piprop: "name", redirects: "1", titles: titles.slice(i, i + 40).join("|") });
  const map = {};
  for (const r of [...(doc.query.normalized || []), ...(doc.query.redirects || [])]) map[r.from] = r.to;
  for (const page of doc.query.pages || []) {
    for (const t of titles) {
      let resolved = t; for (let k = 0; k < 3 && map[resolved]; k++) resolved = map[resolved];
      if (resolved === page.title && page.pageimage) pageImage[t] = "File:" + page.pageimage;
    }
  }
}

// Ana görseli olmayan maddelerde Wikidata'daki "görsel" (P18) kullanılır.
for (const t of titles.filter(t => !pageImage[t])) {
  const doc = await api("en.wikipedia.org", { action: "query", prop: "pageprops", ppprop: "wikibase_item", redirects: "1", titles: t });
  const qid = doc.query.pages && doc.query.pages[0] && doc.query.pages[0].pageprops && doc.query.pages[0].pageprops.wikibase_item;
  if (!qid) continue;
  const wd = await api("www.wikidata.org", { action: "wbgetclaims", entity: qid, property: "P18" });
  const claim = wd.claims && wd.claims.P18 && wd.claims.P18[0];
  const name = claim && claim.mainsnak && claim.mainsnak.datavalue && claim.mainsnak.datavalue.value;
  if (name) pageImage[t] = "File:" + name;
}

// Hâlâ eksikse: Türkçe Vikipedi maddesinin ana görseli (trwiki), sonra Commons'ta dosya araması (ara).
for (const b of buildings.filter(b => !pageImage[b.wiki])) {
  if (b.trwiki) {
    const doc = await api("tr.wikipedia.org", { action: "query", prop: "pageimages", piprop: "name", redirects: "1", titles: b.trwiki });
    const page = doc.query.pages && doc.query.pages[0];
    if (page && page.pageimage) { pageImage[b.wiki] = "File:" + page.pageimage; continue; }
  }
  if (b.ara) {
    const doc = await api("commons.wikimedia.org", { action: "query", list: "search", srnamespace: "6", srlimit: "15", srsearch: b.ara + " filetype:bitmap" });
    const hits = (doc.query.search || []).filter(h => /\.jpe?g$/i.test(h.title) && !/plan|gurlitt|drawing|map|çizim|engraving|gravür|interior|mihrab|minbar|tile|çini/i.test(h.title));
    console.log(b.id + " adayları: " + hits.map(h => h.title).join(" | "));
    const hit = hits[0];
    if (hit) { pageImage[b.wiki] = hit.title; problems.push(b.id + ": Commons aramasından seçildi, kontrol et (" + hit.title + ")"); }
  }
}

const result = {};
for (const b of buildings) {
  const file = OVERRIDES[b.id] || pageImage[b.wiki];
  if (!file) { problems.push(b.id + ": maddede ana görsel yok"); continue; }
  const doc = await api("commons.wikimedia.org", { action: "query", prop: "imageinfo", iiprop: "url|size|extmetadata", iiurlwidth: String(WIDTH), titles: file });
  const page = doc.query.pages && doc.query.pages[0];
  const info = page && page.imageinfo && page.imageinfo[0];
  if (!info) { problems.push(b.id + ": Commons'ta bulunamadı (" + file + ")"); continue; }
  const meta = info.extmetadata || {};
  const license = stripHtml(meta.LicenseShortName && meta.LicenseShortName.value);
  const nonFree = String(meta.NonFree && meta.NonFree.value || "").toLowerCase() === "true";
  const free = !nonFree && /^(cc[ -]|public domain|pd|attribution|gfdl|cc0|fal|free art|no restrictions)/i.test(license);
  if (!free) { problems.push(b.id + ": lisans uygun değil (" + license + ")"); continue; }
  result[b.id] = {
    file: page.title,
    url: info.thumburl || info.url,
    width: info.thumbwidth || info.width,
    height: info.thumbheight || info.height,
    page: info.descriptionurl,
    artist: stripHtml(meta.Artist && meta.Artist.value).slice(0, 120) || "Bilinmiyor",
    license,
    license_url: (meta.LicenseUrl && meta.LicenseUrl.value) || null,
  };
}

writeFileSync(OUT, JSON.stringify({ schema: "istanbul-havasi.gunun-yapisi-foto.v1", source: "Wikimedia Commons", photos: result }, null, 1) + "\n");
console.log("Fotoğraf bulunan yapı: " + Object.keys(result).length + "/" + buildings.length);
for (const p of problems) console.log("UYARI " + p);
