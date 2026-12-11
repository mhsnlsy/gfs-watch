import { chromium } from "playwright";
const b = await chromium.launch(); const errs = [];
for (const [n,w,h] of [["canli-yatay",1170,540],["canli-dikey",540,1170]]) {
  const p = await b.newPage({ viewport:{width:w,height:h}, deviceScaleFactor:2, timezoneId:"Europe/Istanbul", locale:"tr-TR" });
  p.on("pageerror", e => errs.push(n+": "+e.message)); p.on("console", m => { if (m.type()==="error") errs.push(n+": "+m.text()); });
  await p.goto("https://istanbulunhavasi.com/gunun-yapisi?gece=0", { waitUntil:"load" }); await p.waitForTimeout(8000);
  await p.screenshot({ path: n+".png" });
  console.log(n, await p.evaluate(() => [document.getElementById("name").textContent, document.getElementById("wx-temp").textContent, document.getElementById("wx-days").innerText.replace(/\n/g," | "), document.getElementById("photo").classList.contains("ready")].join(" ;; ")));
}
console.log("HATALAR", JSON.stringify(errs)); await b.close();
