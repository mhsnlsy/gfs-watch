import { chromium } from "playwright";
const out = ".tmp-gunun-yapisi/shots";
const browser = await chromium.launch();
const cases = [
  { name: "yatay", w: 1170, h: 540, q: "?gece=0" },
  { name: "dikey", w: 540, h: 1170, q: "?gece=0" },
  { name: "yatay-sultanahmet", w: 1170, h: 540, q: "?gece=0&yapi=sultanahmet" },
  { name: "yatay-uzun-metin", w: 1170, h: 540, q: "?gece=0&yapi=haydarpasa" },
  { name: "dikey-kariye", w: 540, h: 1170, q: "?gece=0&yapi=kariye" },
  { name: "gece", w: 1170, h: 540, q: "?saat=2" },
  { name: "yatay-mevlevihane", w: 1170, h: 540, q: "?gece=0&yapi=galata-mevlevihanesi" },
  { name: "yatay-sokollu", w: 1170, h: 540, q: "?gece=0&yapi=sokollu-kadirga" },
];
const errors = [];
for (const c of cases) {
  const page = await browser.newPage({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: 2, locale: "tr-TR", timezoneId: "Europe/Istanbul" });
  page.on("console", m => { if (m.type() === "error") errors.push(c.name + ": " + m.text()); });
  page.on("pageerror", e => errors.push(c.name + " pageerror: " + e.message));
  try { await page.goto("http://localhost:8080/gunun-yapisi" + c.q, { waitUntil: "load", timeout: 45000 }); } catch (e) { errors.push(c.name + " goto: " + e.message.split("\n")[0]); }
  await page.waitForTimeout(6000);
  await page.screenshot({ path: `${out}/${c.name}.png` });
  const info = await page.evaluate(() => ({ name: document.getElementById("name").textContent, temp: document.getElementById("wx-temp").textContent, sub: document.getElementById("wx-sub").textContent, days: document.getElementById("wx-days").innerText, credit: document.getElementById("credit").textContent, photo: document.getElementById("photo").classList.contains("ready") }));
  console.log(c.name, JSON.stringify(info));
  await page.close();
}
// Bütün fotoğraflar gerçekten yükleniyor mu?
const page = await browser.newPage();
const photos = JSON.parse(await (await fetch("http://localhost:8080/gunun-yapisi-foto.json")).text()).photos;
for (const [id, p] of Object.entries(photos)) {
  const r = await page.request.get(p.url, { headers: { "User-Agent": "gunun-yapisi-test/1.0 (https://istanbulunhavasi.com)" } });
  console.log("foto", id, r.status(), p.width + "x" + p.height, p.file);
}
const items = Object.entries(photos).map(([id, p]) => `<figure><img src="${p.url}"><figcaption>${id}</figcaption></figure>`).join("");
await page.setViewportSize({ width: 1400, height: 1800 });
await page.setContent(`<style>body{margin:0;display:grid;grid-template-columns:repeat(6,1fr);gap:4px;font:12px sans-serif}figure{margin:0}img{width:100%;height:150px;object-fit:cover;display:block}</style>${items}`, { waitUntil: "load", timeout: 90000 }).catch(e => errors.push("sheet " + e.message.split("\n")[0]));
await page.waitForTimeout(3000);
await page.screenshot({ path: out + "/toplu.png", fullPage: true });
console.log("HATALAR", JSON.stringify(errors, null, 1));
await browser.close();
