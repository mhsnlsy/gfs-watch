import { tomorrowLocalWind } from "../../shared/tomorrow-local-wind.js";
import { refreshSst, SST_CRON } from "./sea-temperature.js";

// RADAR CRON LIVE — Cloudflare Paid
// Monitored point chosen by the owner (2026-12-04).
const LAT = 41.090595;
const LON = 28.943603;
// Precipitation inside this circle is tracked; only rain heading for the point alerts.
const ANALYSIS_RADIUS_KM = 40;   // 2026-12-06: was 25; wider so a 90-min arrival is visible
// Alert when the nearest rain is expected to come within this distance of the point.
// RainViewer's finest grid (z7) is ≈0.92 km per pixel here, so 250 m in practice means
// "rain over the pixel that contains the point".
const ALERT_REACH_KM = 0.25;
// 2026-12-07: the rain must also be MOVING along a path that crosses that circle. The echo is a
// pixel-sized square (PIXEL_KM wide), so its swept strip is half a pixel wider on each side:
// a track passing farther than ALERT_REACH_KM + PIXEL_KM/2 from the point never alerts.
// Only warn about arrivals expected within this many minutes.
const ALERT_ETA_MAX_MIN = 90;   // 2026-12-06: was 60; alerts came too late (RainViewer frames lag 10–20 min)
// The nearest rain edge must have closed in by at least this much over the tracked
// frames, so single-pixel radar jitter is not taken for movement (≈2 pixels).
const MIN_CLOSING_KM = 1.0;     // 2026-12-06: was 1.5; still above one 0.92 km pixel step
// Minimum gap between two Telegram radar alerts (persisted in D1 radar_state.last_alert_ts).
const ALERT_COOLDOWN_SEC = 60 * 60;
const THRESHOLD_DBZ_STRONG = 30;
const RADAR_BUILD = "paid-cron-2026-12-07-track-1";
// /health reports the radar as stale when the newest saved frame is older than this.
const RADAR_STALE_SEC = 60 * 60;
const RADAR_CRON = "*/6 * * * *";
const TOMORROW_CRON = "45 16 * * *"; // 19:45 Europe/Istanbul
// Hard gap between tomorrow-weather Telegram sends. Not seeded from today's tests,
// so the next 19:45 cron is allowed through.
const TOMORROW_COOLDOWN_MIN = 1438; // 23h 58m
const TOMORROW_COOLDOWN_SEC = TOMORROW_COOLDOWN_MIN * 60;
// ≈100 min of frames: the approach slope uses the last 45 min, the rest lets the
// cooldown see which intensity level the last alert was for.
const HISTORY_LEN = 10;
// Rain is tracked separately per intensity level (dBZ, see DBZ_CLASSES). A weak echo
// already over the point must not hide a stronger band behind it (2026-12-05: light
// echoes covered the point from 20:00 and the 25–30 dBZ band at 21:30 sent nothing).
export const TRACK_LEVELS = [1, 15, 25, 35, 45];
// RainViewer serves radar tiles only up to zoom 7 (since 2026-01-01). Above that it
// answers 200 with a placeholder image that cannot be analysed, so every scan fails.
const ZOOM = 7;
const TILE_SIZE = 256;
// Web-Mercator ground resolution at the monitored latitude (≈0.92 km/px at z7, 256 px tiles).
const PIXEL_KM = 156543.03392 * Math.cos(LAT * Math.PI / 180) / (2 ** ZOOM) / 1000;
const ANALYSIS_CFG = `${LAT},${LON},${ANALYSIS_RADIUS_KM},${ZOOM}`;
const ANALYSIS_RADIUS_PX = Math.ceil(ANALYSIS_RADIUS_KM / PIXEL_KM);

// RainViewer tile color is scheme 2 (Universal Blue): /{size}/{z}/{x}/{y}/2/1_1.png.
// RGB values are the rain column of https://www.rainviewer.com/api/color-schemes.html
// (CSV: rainviewer_api_colors_table.csv). dBZ 1–14 are tan and semi-transparent;
// their alpha is 78–190, above the analyzer's alpha > 40 gate, so 1–9 dBZ is visible.
const DBZ_HINTS = [
  [1,[133,125,106]],[2,[136,128,108]],[3,[139,130,109]],[4,[142,133,111]],[5,[146,136,113]],
  [6,[158,147,117]],[7,[170,158,121]],[8,[182,169,126]],[9,[194,180,130]],[10,[206,192,135]],
  [11,[210,196,139]],[12,[214,200,143]],[13,[218,204,147]],[14,[222,208,151]],[15,[136,221,238]],
  [16,[108,209,235]],[17,[81,197,232]],[18,[54,186,229]],[19,[27,174,226]],[20,[0,163,224]],
  [21,[0,154,213]],[22,[0,145,202]],[23,[0,136,191]],[24,[0,127,180]],[25,[0,119,170]],
  [26,[0,112,163]],[27,[0,105,156]],[28,[0,98,149]],[29,[0,91,142]],[30,[0,85,136]],
  [31,[0,81,128]],[32,[0,78,120]],[33,[0,74,112]],[34,[0,71,104]],[35,[255,238,0]],
  [36,[255,224,0]],[37,[255,210,0]],[38,[255,197,0]],[39,[255,183,0]],[40,[255,170,0]],
  [41,[255,159,0]],[42,[255,149,0]],[43,[255,139,0]],[44,[255,129,0]],[45,[255,68,0]],
  [46,[242,54,0]],[47,[230,40,0]],[48,[217,27,0]],[49,[205,13,0]],[50,[193,0,0]],
  [51,[168,0,0]],[52,[143,0,0]],[53,[118,0,0]],[54,[93,0,0]],[55,[255,170,255]],
  [56,[255,159,255]],[57,[255,149,255]],[58,[255,139,255]],[59,[255,129,255]],[60,[255,119,255]],
  [61,[255,108,255]],[62,[255,98,255]],[63,[255,88,255]],[64,[255,78,255]]
];

// Lower-inclusive bins on the usual radar rain scale. Rain rate from Marshall–Palmer
// (Z = 200·R^1.6): 15 dBZ ≈ 0.3 mm/h, 25 ≈ 1.3, 35 ≈ 5.6, 45 ≈ 24, 55 ≈ 100 mm/h.
export const DBZ_CLASSES = [
  { min: 1, max: 15, label: "Çok hafif / çisenti", emoji: "🌦️" },
  { min: 15, max: 25, label: "Hafif yağmur", emoji: "☔" },
  { min: 25, max: 35, label: "Orta yağmur", emoji: "🌧️" },
  { min: 35, max: 45, label: "Kuvvetli yağmur", emoji: "⛈️" },
  { min: 45, max: 55, label: "Şiddetli sağanak", emoji: "⚠️" },
  { min: 55, max: null, label: "Çok şiddetli, dolu olabilir", emoji: "🧊" },
];

export function rainRateMmH(dbz) {
  const n = Number(dbz);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.pow(Math.pow(10, n / 10) / 200, 1 / 1.6);
}
function fmtRate(r) {
  if (r == null) return "—";
  if (r < 0.1) return "<0,1";
  return "~" + (r < 10 ? String(Math.round(r * 10) / 10) : String(Math.round(r))).replace(".", ",");
}

export function classifyDbz(dbz) {
  const n = Number(dbz);
  if (!Number.isFinite(n)) return { label: "", emoji: "", min: null, max: null };
  for (const cls of DBZ_CLASSES) {
    if (n >= cls.min && (cls.max === null || n < cls.max)) return cls;
  }
  return { label: "", emoji: "", min: null, max: null };
}

export function formatIntensityLine(dbz) {
  const cls = classifyDbz(dbz);
  const n = Number(dbz);
  const shown = Number.isFinite(n) ? String(Math.round(n)) : "—";
  return "Yağış şiddeti: " + (cls.label || "—") + " (≈" + shown + " dBZ, " + fmtRate(rainRateMmH(n)) + " mm/sa)";
}

function haversine(a,b,c,d){
  const R=6371, p1=a*Math.PI/180, p2=c*Math.PI/180;
  const dp=(c-a)*Math.PI/180, dl=(d-b)*Math.PI/180;
  const x=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
  return 2*R*Math.asin(Math.sqrt(x));
}

function latlonToPixel(lat,lon,z){
  const lr=lat*Math.PI/180, n=2**z;
  return [
    Math.floor((lon+180)/360*n*TILE_SIZE),
    Math.floor((1-Math.asinh(Math.tan(lr))/Math.PI)/2*n*TILE_SIZE)
  ];
}

async function readStream(stream){
  const reader=stream.getReader(), parts=[], total=[];
  let n=0;
  while(true){
    const {value,done}=await reader.read();
    if(done) break;
    parts.push(value); n+=value.length;
  }
  const out=new Uint8Array(n); let o=0;
  for(const p of parts){out.set(p,o);o+=p.length;}
  return out;
}

function paeth(a,b,c){
  const p=a+b-c, pa=Math.abs(p-a), pb=Math.abs(p-b), pc=Math.abs(p-c);
  return pa<=pb&&pa<=pc?a:pb<=pc?b:c;
}

async function decodePng(buf){
  const u=new Uint8Array(buf);
  const sig=[137,80,78,71,13,10,26,10];
  for(let i=0;i<8;i++) if(u[i]!==sig[i]) throw new Error("Invalid PNG");
  let off=8,w=0,h=0,ct=0,bd=0, ids=[], plte=null, trns=null;
  while(off<u.length){
    const len=new DataView(u.buffer,u.byteOffset+off,4).getUint32(0); off+=4;
    const type=String.fromCharCode(...u.slice(off,off+4)); off+=4;
    const data=u.slice(off,off+len); off+=len; off+=4;
    if(type==="IHDR"){const v=new DataView(data.buffer,data.byteOffset,data.byteLength);w=v.getUint32(0);h=v.getUint32(4);bd=data[8];ct=data[9];}
    else if(type==="PLTE") plte=data;
    else if(type==="tRNS") trns=data;
    else if(type==="IDAT") ids.push(data);
    else if(type==="IEND") break;
  }
  // OpenStreetMap base tiles are 8-bit indexed (colour type 3) PNGs.
  if(bd!==8 || (ct!==6 && ct!==2 && ct!==3)) throw new Error("Unsupported PNG format ct="+ct+" bd="+bd);
  if(ct===3 && !plte) throw new Error("Indexed PNG without PLTE");
  const compressed=new Uint8Array(ids.reduce((n,x)=>n+x.length,0)); let o=0;
  for(const x of ids){compressed.set(x,o);o+=x.length;}
  const raw=await readStream(new Response(compressed).body.pipeThrough(new DecompressionStream("deflate")));
  const bpp=ct===6?4:ct===3?1:3, stride=w*bpp, out=new Uint8Array(h*stride);
  let src=0;
  for(let y=0;y<h;y++){
    const filter=raw[src++], row=y*stride;
    for(let x=0;x<stride;x++){
      const a=x>=bpp?out[row+x-bpp]:0;
      const b=y>0?out[row-stride+x]:0;
      const c=(y>0&&x>=bpp)?out[row-stride+x-bpp]:0;
      let v=raw[src++];
      if(filter===1)v=(v+a)&255;
      else if(filter===2)v=(v+b)&255;
      else if(filter===3)v=(v+Math.floor((a+b)/2))&255;
      else if(filter===4)v=(v+paeth(a,b,c))&255;
      else if(filter!==0)throw new Error("Unsupported PNG filter");
      out[row+x]=v;
    }
  }
  if(ct===3){
    const rgba=new Uint8Array(w*h*4);
    for(let p=0;p<w*h;p++){
      const idx=out[p], q=p*4;
      rgba[q]=plte[idx*3]||0; rgba[q+1]=plte[idx*3+1]||0; rgba[q+2]=plte[idx*3+2]||0;
      rgba[q+3]=trns&&idx<trns.length?trns[idx]:255;
    }
    return {w,h,ct:6,data:rgba};
  }
  return {w,h,ct,data:out};
}

export function estimateDbz(r,g,b){
  let best=0, dist=999;
  for(const [dbz,[tr,tg,tb]] of DBZ_HINTS){
    const d=Math.abs(r-tr)+Math.abs(g-tg)+Math.abs(b-tb);
    if(d<dist){dist=d;best=dbz;}
  }
  return dist<80?best:0;
}

function compassFromVector(dx,dy){
  if(dx==null||dy==null) return "—";
  const deg=(Math.atan2(dx,-dy)*180/Math.PI+360)%360;
  const dirs=["K","K-KD","KD","D-KD","D","D-GD","GD","G-GD","G","G-GB","GB","B-GB","B","B-KB","KB","K-KB"];
  return dirs[Math.round(deg/22.5)%16];
}
// Is the nearest rain edge closing in on the point, and when will it be within
// ALERT_REACH_KM? Uses a least-squares slope over the last frames (same cfg only).
function levelDist(entry,level){
  if(!entry) return null;
  if(entry.lv&&level in entry.lv) return entry.lv[level];
  return level===1?(entry.min_dist_km??null):undefined; // undefined: level not recorded
}
// Direction check: fit the motion of the nearest echo pixel over the last frames (px/min,
// least squares) and measure how far the point lies from that path (cross-track miss).
// null when fewer than two positions are known or the echo has not visibly moved.
function trackMiss(c,prev,currentTs,level){
  if(c.near_dx==null||c.near_dy==null) return null;
  const pts=prev.map(p=>{const q=p.lvp&&p.lvp[level];return q&&q[0]!=null?[p.ts/60,q[0],q[1]]:null;}).filter(Boolean).slice(-3);
  pts.push([currentTs/60,c.near_dx,c.near_dy]);
  if(pts.length<2) return null;
  const n=pts.length,mt=pts.reduce((a,p)=>a+p[0],0)/n,mx=pts.reduce((a,p)=>a+p[1],0)/n,my=pts.reduce((a,p)=>a+p[2],0)/n;
  const stt=pts.reduce((a,p)=>a+(p[0]-mt)**2,0);
  if(!(stt>0)) return null;
  const vx=pts.reduce((a,p)=>a+(p[0]-mt)*(p[1]-mx),0)/stt*PIXEL_KM; // km/min, +x east, +y south
  const vy=pts.reduce((a,p)=>a+(p[0]-mt)*(p[2]-my),0)/stt*PIXEL_KM;
  const speed=Math.hypot(vx,vy);
  if(speed<0.02) return null; // under ≈1 km/h: no usable direction
  const rx=c.near_dx*PIXEL_KM, ry=c.near_dy*PIXEL_KM; // echo position relative to the point
  const toward=(-rx*vx-ry*vy)>0;
  const miss=Math.abs(rx*vy-ry*vx)/speed;
  return {miss_km:Math.round(miss*100)/100,on_track:toward&&miss<=ALERT_REACH_KM+PIXEL_KM/2};
}
export function approachMetrics(curr,history,currentTs,level=1){
  const none={level,approaching:false,reached:false,closing_kmh:null,eta_min:null,from_dir:"—"};
  const c=level===1?curr:(curr.levels&&curr.levels[level])||{min_dist_km:null};
  if(c.min_dist_km==null) return none;
  const from_dir=compassFromVector(c.near_dx,c.near_dy);
  const prev=history.filter(p=>p&&p.cfg===ANALYSIS_CFG&&p.ts!=null&&p.ts<currentTs&&currentTs-p.ts<=45*60&&levelDist(p,level)!==undefined);
  const last=prev[prev.length-1];
  const reached=c.min_dist_km<=ALERT_REACH_KM;
  const lastD=levelDist(last,level);
  const newlyReached=reached&&!!last&&(lastD==null||lastD>ALERT_REACH_KM);
  const pts=prev.map(p=>[p.ts/60,levelDist(p,level)]).filter(p=>p[1]!=null).slice(-3);
  pts.push([currentTs/60,c.min_dist_km]);
  if(pts.length<2) return {...none,reached:newlyReached,from_dir,eta_min:newlyReached?0:null,lead_dbz:c.lead_dbz};
  const mx=pts.reduce((s,p)=>s+p[0],0)/pts.length, my=pts.reduce((s,p)=>s+p[1],0)/pts.length;
  const sxx=pts.reduce((s,p)=>s+(p[0]-mx)**2,0);
  const slope=sxx>0?pts.reduce((s,p)=>s+(p[0]-mx)*(p[1]-my),0)/sxx:0; // km per minute
  const closedKm=Math.max(...pts.map(p=>p[1]))-c.min_dist_km;
  const closing=slope<0&&closedKm>=MIN_CLOSING_KM;
  const rate=-slope;
  const eta=reached?0:closing?Math.max(1,Math.round((c.min_dist_km-ALERT_REACH_KM)/rate)):null;
  const track=trackMiss(c,prev,currentTs,level);
  // Without a position track (older history) the rain is assumed to head for the point.
  const onTrack=track==null||track.on_track;
  return {
    track_miss_km:track?track.miss_km:null,
    on_track:onTrack,
    level,
    min_dist_km:c.min_dist_km,
    near_dx:c.near_dx,near_dy:c.near_dy,
    lead_dbz:c.lead_dbz,
    approaching:closing&&!reached&&eta<=ALERT_ETA_MAX_MIN&&onTrack,
    reached:newlyReached,
    closing_kmh:closing?Math.round(rate*60*10)/10:null,
    eta_min:eta,
    from_dir
  };
}

const DIR_NAMES={"K":"kuzey","K-KD":"kuzey-kuzeydoğu","KD":"kuzeydoğu","D-KD":"doğu-kuzeydoğu","D":"doğu","D-GD":"doğu-güneydoğu","GD":"güneydoğu","G-GD":"güney-güneydoğu","G":"güney","G-GB":"güney-güneybatı","GB":"güneybatı","B-GB":"batı-güneybatı","B":"batı","B-KB":"batı-kuzeybatı","KB":"kuzeybatı","K-KB":"kuzey-kuzeybatı"};
function fmtKm(v){ return v==null?"—":String(v<10?Math.round(v*10)/10:Math.round(v)).replace(".",","); }

function analyzeImage(img){
  const [px,py]=latlonToPixel(LAT,LON,ZOOM);
  const localX=(px%TILE_SIZE)+TILE_SIZE, localY=(py%TILE_SIZE)+TILE_SIZE, radius=ANALYSIS_RADIUS_PX;
  const high=[];
  for(let dy=-radius;dy<=radius;dy++){
    for(let dx=-radius;dx<=radius;dx++){
      if(dx*dx+dy*dy>radius*radius) continue;
      const x=localX+dx,y=localY+dy;
      if(x<0||y<0||x>=img.w||y>=img.h) continue;
      const i=(y*img.w+x)*(img.ct===6?4:3);
      const r=img.data[i],g=img.data[i+1],b=img.data[i+2];
      const a=img.ct===6?img.data[i+3]:255;
      if(a<=40) continue;
      const dbz=estimateDbz(r,g,b);
      if(a>40 && (img.ct===6 || dbz>0)) high.push({dx,dy,dist_km:Math.hypot(dx,dy)*PIXEL_KM,dbz});
    }
  }
  if(!high.length)return {levels:Object.fromEntries(TRACK_LEVELS.map(L=>[L,{min_dist_km:null,near_dx:null,near_dy:null,lead_dbz:0}])),max_dbz:0,lead_dbz:0,near_dx:null,near_dy:null,count:0,min_dist_km:null,centroid_dist:null,strong_count:0,strong_max:0,avg_dx:null,avg_dy:null,area_km2:0,width_km:0,height_km:0};
  const avg_dx=high.reduce((s,p)=>s+p.dx,0)/high.length;
  const avg_dy=high.reduce((s,p)=>s+p.dy,0)/high.length;
  const nearest=high.reduce((a,p)=>p.dist_km<a.dist_km?p:a);
  const min_dist_km=nearest.dist_km;
  const max_dbz=Math.max(...high.map(p=>p.dbz));
  // Intensity of the part that will arrive first: rain within 5 km of the nearest edge.
  const lead_dbz=Math.max(...high.filter(p=>p.dist_km<=min_dist_km+5).map(p=>p.dbz));
  const min_dx=Math.min(...high.map(p=>p.dx)), max_dx=Math.max(...high.map(p=>p.dx));
  const min_dy=Math.min(...high.map(p=>p.dy)), max_dy=Math.max(...high.map(p=>p.dy));
  const strong=high.filter(p=>p.dbz>=THRESHOLD_DBZ_STRONG);
  const levels={};
  for(const L of TRACK_LEVELS){
    const set=high.filter(p=>p.dbz>=L);
    if(!set.length){levels[L]={min_dist_km:null,near_dx:null,near_dy:null,lead_dbz:0};continue;}
    const n=set.reduce((a,p)=>p.dist_km<a.dist_km?p:a);
    levels[L]={min_dist_km:Math.round(n.dist_km*100)/100,near_dx:n.dx,near_dy:n.dy,
      lead_dbz:Math.max(...set.filter(p=>p.dist_km<=n.dist_km+5).map(p=>p.dbz))};
  }
  return {levels,max_dbz,lead_dbz,near_dx:nearest.dx,near_dy:nearest.dy,count:high.length,min_dist_km:Math.round(min_dist_km*100)/100,centroid_dist:Math.round(Math.hypot(avg_dx,avg_dy)*PIXEL_KM*10)/10,
    strong_count:strong.length,strong_max:strong.length?Math.max(...strong.map(p=>p.dbz)):0,avg_dx,avg_dy,
    area_km2:Math.round(high.length*PIXEL_KM*PIXEL_KM),
    width_km:Math.round((max_dx-min_dx+1)*PIXEL_KM*10)/10,
    height_km:Math.round((max_dy-min_dy+1)*PIXEL_KM*10)/10};
}

async function telegramText(env,text){
  if(!env.TELEGRAM_TOKEN||!env.CHAT_ID)return {ok:false,status:0,body:"telegram credentials missing"};
  const r=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`,{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({chat_id:env.CHAT_ID,text,parse_mode:"HTML"})
  });
  let body="";
  try{body=await r.text();}catch{}
  return {ok:r.ok,status:r.status,body:body.slice(0,500)};
}

async function telegramPhoto(env,bytes,caption){
  if(!env.TELEGRAM_TOKEN||!env.CHAT_ID)return false;
  const fd=new FormData();
  fd.append("chat_id",env.CHAT_ID);
  fd.append("caption",caption);
  fd.append("parse_mode","HTML");
  fd.append("photo",new File([bytes],"istanbul-radar.png",{type:"image/png"}));
  const r=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendPhoto`,{method:"POST",body:fd});
  if(!r.ok){
    let body="";
    try{body=await r.text();}catch{}
    return {ok:false,status:r.status,body:body.slice(0,500)};
  }
  return {ok:true,status:r.status};
}

async function getState(db){
  const r=await db.prepare("SELECT * FROM radar_state WHERE id=1").first();
  return r||{history_json:"[]",last_alert_ts:0,last_telegram_status:0,last_telegram_error:""};
}

async function saveState(db,s){
  await db.prepare(`INSERT INTO radar_state(id,history_json,last_frame_ts,last_alert_ts,last_intensity,last_telegram_status,last_telegram_error,updated_at)
    VALUES(1,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET history_json=excluded.history_json,last_frame_ts=excluded.last_frame_ts,
    last_alert_ts=excluded.last_alert_ts,last_intensity=excluded.last_intensity,
    last_telegram_status=excluded.last_telegram_status,last_telegram_error=excluded.last_telegram_error,
    updated_at=excluded.updated_at`)
    .bind(JSON.stringify(s.history),s.last_frame_ts||0,s.last_alert_ts||0,s.last_intensity||"",
      s.last_telegram_status||0,s.last_telegram_error||"",new Date().toISOString()).run();
}

function crc32(bytes){
  let c=0xffffffff;
  for(const b of bytes){
    c^=b;
    for(let k=0;k<8;k++) c=(c>>>1)^((c&1)?0xedb88320:0);
  }
  return (c^0xffffffff)>>>0;
}

function pngChunk(type,data){
  const t=new TextEncoder().encode(type);
  const out=new Uint8Array(12+t.length+data.length);
  const dv=new DataView(out.buffer);
  dv.setUint32(0,data.length);
  out.set(t,4); out.set(data,8);
  dv.setUint32(8+t.length+data.length,crc32(new Uint8Array([...t,...data])));
  return out;
}

async function encodePngRGBA(w,h,rgba){
  const raw=new Uint8Array(h*(1+w*4));
  for(let y=0;y<h;y++){const ro=y*(1+w*4),so=y*w*4;raw[ro]=0;raw.set(rgba.subarray(so,so+w*4),ro+1);}
  const compressed=await readStream(new Response(raw).body.pipeThrough(new CompressionStream("deflate")));
  const ihdr=new Uint8Array(13),dv=new DataView(ihdr.buffer);dv.setUint32(0,w);dv.setUint32(4,h);ihdr[8]=8;ihdr[9]=6;
  const sig=new Uint8Array([137,80,78,71,13,10,26,10]);const a=pngChunk("IHDR",ihdr),b=pngChunk("IDAT",compressed),d=pngChunk("IEND",new Uint8Array());
  const out=new Uint8Array(sig.length+a.length+b.length+d.length);let o=0;out.set(sig,o);o+=sig.length;out.set(a,o);o+=a.length;out.set(b,o);o+=b.length;out.set(d,o);return out;
}
function drawLine(rgba,w,x0,y0,x1,y1,color,width=2){x0=Math.round(x0);y0=Math.round(y0);x1=Math.round(x1);y1=Math.round(y1);let dx=Math.abs(x1-x0),sx=x0<x1?1:-1,dy=-Math.abs(y1-y0),sy=y0<y1?1:-1,err=dx+dy,h=rgba.length/(w*4);while(true){for(let yy=-width;yy<=width;yy++)for(let xx=-width;xx<=width;xx++){const x=Math.round(x0+xx),y=Math.round(y0+yy);if(x<0||y<0||x>=w||y>=h)continue;const i=(y*w+x)*4;rgba[i]=color[0];rgba[i+1]=color[1];rgba[i+2]=color[2];rgba[i+3]=255;}if(Math.round(x0)===Math.round(x1)&&Math.round(y0)===Math.round(y1))break;const e2=2*err;if(e2>=dy){err+=dy;x0+=sx;}if(e2<=dx){err+=dx;y0+=sy;}}}
function drawCircle(rgba,w,cx,cy,r,color,width=2){const h=rgba.length/(w*4);for(let a=0;a<360;a++){const rad=a*Math.PI/180,x=Math.round(cx+Math.cos(rad)*r),y=Math.round(cy+Math.sin(rad)*r);for(let k=-width;k<=width;k++){const xx=x+(Math.abs(Math.cos(rad))<0.5?k:0),yy=y+(Math.abs(Math.sin(rad))<0.5?k:0);if(xx<0||yy<0||xx>=w||yy>=h)continue;const i=(yy*w+xx)*4;rgba[i]=color[0];rgba[i+1]=color[1];rgba[i+2]=color[2];rgba[i+3]=255;}}}
function drawMarker(rgba,w,cx,cy){drawCircle(rgba,w,cx,cy,9,[0,92,230],3);drawCircle(rgba,w,cx,cy,4,[255,255,255],2);drawLine(rgba,w,cx-14,cy,cx+14,cy,[255,255,255],1);drawLine(rgba,w,cx,cy-14,cx,cy+14,[255,255,255],1);}
function drawArrow(rgba,w,x0,y0,x1,y1){drawLine(rgba,w,x0,y0,x1,y1,[255,255,255],3);const ang=Math.atan2(y1-y0,x1-x0),len=14;drawLine(rgba,w,x1,y1,x1-len*Math.cos(ang-0.5),y1-len*Math.sin(ang-0.5),[255,255,255],3);drawLine(rgba,w,x1,y1,x1-len*Math.cos(ang+0.5),y1-len*Math.sin(ang+0.5),[255,255,255],3);}
function compositeRadar(base,radar){const rgba=new Uint8Array(base.w*base.h*4),bb=base.ct===6?4:3,rb=radar.ct===6?4:3;for(let p=0,i=0;p<base.w*base.h;p++,i+=4){const bi=p*bb,ri=p*rb;rgba[i]=base.data[bi]||0;rgba[i+1]=base.data[bi+1]||0;rgba[i+2]=base.data[bi+2]||0;rgba[i+3]=255;const a=(radar.ct===6?(radar.data[ri+3]||0):255)/255;if(a>0){rgba[i]=Math.round((radar.data[ri]||0)*a+rgba[i]*(1-a));rgba[i+1]=Math.round((radar.data[ri+1]||0)*a+rgba[i+1]*(1-a));rgba[i+2]=Math.round((radar.data[ri+2]||0)*a+rgba[i+2]*(1-a));}}return rgba;}
async function makeRadarReportPng(base,radar,curr){const rgba=compositeRadar(base,radar),w=base.w,h=base.h,[px,py]=latlonToPixel(LAT,LON,ZOOM),cx=(px%TILE_SIZE)+TILE_SIZE,cy=(py%TILE_SIZE)+TILE_SIZE;drawCircle(rgba,w,cx,cy,Math.round(ANALYSIS_RADIUS_KM/PIXEL_KM),[255,255,255],2);drawMarker(rgba,w,cx,cy);if(curr.near_dx!=null){const mx=cx+curr.near_dx,my=cy+curr.near_dy;drawCircle(rgba,w,mx,my,8,[255,255,255],2);drawArrow(rgba,w,cx,cy,mx,my);}return encodePngRGBA(w,h,rgba);}

async function check(env){
  const timeline=await (await fetch("https://api.rainviewer.com/public/weather-maps.json",{cf:{cacheTtl:0}})).json();
  const past=timeline?.radar?.past||[];
  if(!past.length) return {status:"no_past_frames"};
  const latest=past[past.length-1], path=latest.path, ts=latest.time;
  const host=timeline.host||"https://tilecache.rainviewer.com";
  const [px,py]=latlonToPixel(LAT,LON,ZOOM), tx=Math.floor(px/TILE_SIZE), ty=Math.floor(py/TILE_SIZE);
  const tiles=[];
  for(let oy=-1;oy<=1;oy++) for(let ox=-1;ox<=1;ox++){
    const u=`${host}${path}/${TILE_SIZE}/${ZOOM}/${tx+ox}/${ty+oy}/2/1_1.png`;
    const r=await fetch(u,{cf:{cacheTtl:0}});
    if(!r.ok) return {status:"tile_download_failed",frame_ts:ts};
    tiles.push({ox,oy,bytes:await r.arrayBuffer()});
  }
  const decoded=await Promise.all(tiles.map(async t=>({...t,img:await decodePng(t.bytes)})));
  // Build only the radar mosaic needed for detection first. The expensive
  // OSM/base-map fetch and PNG compositing are deferred until an alert is
  // actually going to be sent. This keeps the six-minute Cron well below
  // the Worker CPU budget during normal (no-alert) scans.
  const mosaic={w:TILE_SIZE*3,h:TILE_SIZE*3,ct:decoded[0].img.ct,data:new Uint8Array(TILE_SIZE*TILE_SIZE*9*(decoded[0].img.ct===6?4:3))};
  const bpp=mosaic.ct===6?4:3;
  for(const t of decoded){
    for(let y=0;y<TILE_SIZE;y++){
      const src=(y*TILE_SIZE)*bpp;
      const dst=((y+(t.oy+1)*TILE_SIZE)*mosaic.w+(t.ox+1)*TILE_SIZE)*bpp;
      mosaic.data.set(t.img.data.subarray(src,src+TILE_SIZE*bpp),dst);
    }
  }
  const img=mosaic;
  const curr=analyzeImage(img), state=await getState(env.RADAR_DB);
  const history=JSON.parse(state.history_json||"[]");
  if(history.length&&history[history.length-1].ts===ts)return {status:"duplicate_frame",frame_ts:ts};
  const hBefore = history.slice(-HISTORY_LEN);
  const previous = hBefore.length ? hBefore[hBefore.length - 1] : null;
  const rainDetected = curr.count > 0 && curr.min_dist_km != null;
  // Strongest level whose rain is heading for (or has just reached) the point.
  const byLevel = TRACK_LEVELS.map(L => approachMetrics(curr,hBefore,ts,L));
  const triggered = byLevel.filter(m => m.approaching || m.reached);
  const motionInfo = triggered.length ? triggered[triggered.length-1] : byLevel[0];
  // Weaker rain already over the point while a stronger band approaches.
  const alreadyAtPoint = byLevel.filter(m => m.min_dist_km!=null && m.min_dist_km<=ALERT_REACH_KM && m.level<motionInfo.level);
  const entry = {ts,cfg:ANALYSIS_CFG,avg_dx:curr.avg_dx,avg_dy:curr.avg_dy,min_dist_km:curr.min_dist_km,centroid_dist:curr.centroid_dist,max_dbz:curr.max_dbz,approaching:motionInfo.approaching,
    lv:Object.fromEntries(TRACK_LEVELS.map(L=>[L,curr.levels[L].min_dist_km])),
    lvp:Object.fromEntries(TRACK_LEVELS.filter(L=>curr.levels[L].near_dx!=null).map(L=>[L,[curr.levels[L].near_dx,curr.levels[L].near_dy]]))};
  history.push(entry);
  const h=history.slice(-HISTORY_LEN);

  // RainViewer detects precipitation approaching Istanbul -> send Telegram.
  // Quiet hours (01:00–06:59 Europe/Istanbul) suppress Telegram sends only.
  // Intensity, pixel count, radius and cooldown are deliberately not filters.
  // No cooldown, episode gate, dBZ threshold, pixel-count threshold or distance gate.
  // Every six-minute scan that detects precipitation approaching Istanbul may alert.
  // Rain inside the 25 km circle that is approaching the centre, at most one
  // Telegram alert per 45 minutes.
  const nowSec=Math.floor(Date.now()/1000);
  const lastAlert=Number(state.last_alert_ts||0);
  let cooldownRemainingSec=lastAlert>0?Math.max(0,ALERT_COOLDOWN_SEC-(nowSec-lastAlert)):0;
  // Stronger rain than the last alert announced is never held back by the cooldown.
  const lastAlertLevel=Math.max(0,...hBefore.filter(p=>p.al&&p.ts>=lastAlert-15*60).map(p=>p.al));
  if(motionInfo.level>lastAlertLevel) cooldownRemainingSec=0;
  const withinRadius = rainDetected && curr.min_dist_km<=ANALYSIS_RADIUS_KM;
  // Rain whose track crosses the 250 m circle around the point (expected within ≤90 min), or rain that has
  // just reached the point without an earlier warning.
  const wouldAlert = withinRadius && (motionInfo.approaching || motionInfo.reached);

  // Quiet hours: do not send RainViewer Telegram alerts from 01:00 through 06:59
  // Europe/Istanbul local time. Radar analysis/history continues normally.
  const localHour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Istanbul",
    hour: "2-digit",
    hourCycle: "h23"
  }).format(new Date()));
  const quietHours = localHour >= 1 && localHour < 7;
  const alert = wouldAlert && cooldownRemainingSec===0 && !quietHours;

  const shownDbz = (triggered.length ? motionInfo.lead_dbz : curr.lead_dbz) || curr.lead_dbz;
  const intensityClass = classifyDbz(shownDbz);
  const intensity = intensityClass.label;
  const emoji = intensityClass.emoji || "🌦️";
  const intensityLine = formatIntensityLine(shownDbz);
  const nowAtPoint = alreadyAtPoint.length ? classifyDbz(Math.max(...alreadyAtPoint.map(m=>m.lead_dbz||m.level))).label : "";

  const now=Math.floor(Date.now()/1000);
  let sent=false, telegramStatus=0, telegramError="";
  if(alert){ try{
    const dirName = DIR_NAMES[motionInfo.from_dir] || motionInfo.from_dir;
    const caption = motionInfo.reached
      ? `${emoji} <b>${nowAtPoint?"YAĞIŞ ŞİDDETLENDİ":"YAĞIŞ ULAŞTI"}</b>\n${escapeHtml(intensityLine)}\n🧭 Geldiği yön: ${escapeHtml(dirName)}\n📡 RainViewer: ${new Date(ts*1000).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul"})}`
      : `${emoji} <b>${nowAtPoint?"DAHA KUVVETLİ YAĞIŞ YAKLAŞIYOR":"YAĞIŞ YAKLAŞIYOR"}</b>\n${escapeHtml(intensityLine)}\n${nowAtPoint?"🌂 Şu an noktada: "+escapeHtml(nowAtPoint)+"\n":""}📍 Uzaklık: ${fmtKm(motionInfo.min_dist_km)} km, ${escapeHtml(dirName)} tarafında\n💨 Yaklaşma hızı: ${fmtKm(motionInfo.closing_kmh)} km/sa\n⏱️ Tahmini varış: ~${motionInfo.eta_min} dakika\n⚠️ Varış süresi tahminidir.\n📡 RainViewer: ${new Date(ts*1000).toLocaleString("tr-TR",{timeZone:"Europe/Istanbul"})}`;
    let reportPhotoBytes=null;
    try{
    const baseTiles=await Promise.all(tiles.map(async t=>{const u=`https://tile.openstreetmap.org/${ZOOM}/${tx+t.ox}/${ty+t.oy}.png`;const r=await fetch(u,{cf:{cacheTtl:3600},headers:{"User-Agent":"gfs-watch-radar-monitor/1.0 (+https://github.com/mhsnlsy/gfs-watch)"}});if(!r.ok)throw new Error("base_map_tile_download_failed");return {...t,bytes:await r.arrayBuffer()};}));
    const baseDecoded=await Promise.all(baseTiles.map(async t=>({...t,img:await decodePng(t.bytes)})));
    const baseMosaic={w:TILE_SIZE*3,h:TILE_SIZE*3,ct:baseDecoded[0].img.ct,data:new Uint8Array(TILE_SIZE*TILE_SIZE*9*(baseDecoded[0].img.ct===6?4:3))};
    const baseBpp=baseMosaic.ct===6?4:3;
    for(const t of baseDecoded){
      for(let y=0;y<TILE_SIZE;y++){
        const src=(y*TILE_SIZE)*baseBpp;
        const dst=((y+(t.oy+1)*TILE_SIZE)*baseMosaic.w+(t.ox+1)*TILE_SIZE)*baseBpp;
        baseMosaic.data.set(t.img.data.subarray(src,src+TILE_SIZE*baseBpp),dst);
      }
    }
    reportPhotoBytes=await makeRadarReportPng(baseMosaic,mosaic,{...curr,near_dx:motionInfo.near_dx??curr.near_dx,near_dy:motionInfo.near_dy??curr.near_dy});
    }catch(e){
      console.error("radar_photo_failed: "+(e&&e.message||e));
      telegramError="photo_failed: "+(e&&e.message||e);
    }
    const photoResult=reportPhotoBytes?await telegramPhoto(env,reportPhotoBytes,caption):false;
    if(typeof photoResult==="object"){
      telegramStatus=photoResult.status||0;
      telegramError=photoResult.ok?"":(photoResult.body||"");
      sent=photoResult.ok;
    }else{
      sent=Boolean(photoResult);
    }
    if(!sent){
      const textResult=await telegramText(env,caption);
      telegramStatus=textResult.status||telegramStatus;
      telegramError=textResult.ok?"":(textResult.body||telegramError);
      sent=textResult.ok;
    }
    state.last_telegram_status=telegramStatus;
    state.last_telegram_error=telegramError;
    if(sent) {state.last_alert_ts=now;state.last_intensity=intensity;entry.al=motionInfo.level;}
  }catch(e){
    state.last_telegram_status=0;
    state.last_telegram_error="alert_failed: "+String(e&&e.message||e).slice(0,300);
    console.error(e&&e.stack||e);
  } }
  state.history=h;state.last_frame_ts=ts;
  await saveState(env.RADAR_DB,state);
  return {status:"ok",build:RADAR_BUILD,frame_ts:ts,alert,would_alert:wouldAlert,quiet_hours:quietHours,local_hour:localHour,cooldown_remaining_sec:cooldownRemainingSec,rain_detected:rainDetected,alert_level:motionInfo.level,already_at_point:nowAtPoint,levels:Object.fromEntries(byLevel.map(m=>[m.level,{d:m.min_dist_km,approaching:m.approaching,reached:m.reached,eta:m.eta_min}])),approaching:motionInfo.approaching,reached:motionInfo.reached,from_direction:motionInfo.from_dir,closing_kmh:motionInfo.closing_kmh,eta_min:motionInfo.eta_min,pixel_count:curr.count,max_dbz:curr.max_dbz,lead_dbz:curr.lead_dbz,intensity,intensity_line:intensityLine,area_km2:curr.area_km2,width_km:curr.width_km,height_km:curr.height_km,min_dist_km:curr.min_dist_km,previous_min_dist_km:previous?.min_dist_km??null,centroid_dist:curr.centroid_dist,telegram_sent:sent,telegram_status:telegramStatus,telegram_error:telegramError};
}

// ---------------------------------------------------------------------------
// Watchdog: after every six-minute scan, check that the alert chain itself works
// (scans succeed, RainViewer frames are fresh, the last alert reached Telegram).
// A problem is reported once on Telegram, repeated every 6 h while it lasts, and
// a recovery message follows. Same quiet hours as the rain alerts; a message held
// back at night goes out at 07:00. The GitHub workflow radar-watchdog.yml watches
// this watchdog from outside (Worker down, Cron stopped, Telegram unreachable).
// ---------------------------------------------------------------------------
const WD_SCAN_FAIL_LIMIT = 3;          // ≈18 min of failed scans
const WD_FRAME_STALE_SEC = 45 * 60;    // RainViewer frames normally arrive every 10 min
const WD_REMIND_SEC = 6 * 60 * 60;

function istanbulHour(d = new Date()) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Istanbul", hour: "2-digit", hourCycle: "h23" }).format(d));
}
function isQuietHour(d = new Date()) { const h = istanbulHour(d); return h >= 1 && h < 7; }
function escapeHtml(s) { return String(s).replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c])); }
function fmtMinutes(sec) {
  const m = Math.max(0, Math.round(sec / 60));
  return m < 90 ? m + " dk" : Math.floor(m / 60) + " sa " + (m % 60) + " dk";
}

async function ensureWatchdogTable(db) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS radar_watchdog (
    id INTEGER PRIMARY KEY CHECK (id = 1), fail_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT NOT NULL DEFAULT '', open_keys TEXT NOT NULL DEFAULT '',
    notified_keys TEXT NOT NULL DEFAULT '', since_ts INTEGER NOT NULL DEFAULT 0,
    last_notify_ts INTEGER NOT NULL DEFAULT 0, last_send_status INTEGER NOT NULL DEFAULT 0,
    last_send_error TEXT NOT NULL DEFAULT '', checked_at INTEGER NOT NULL DEFAULT 0)`).run();
}
async function getWatchdog(db) {
  await ensureWatchdogTable(db);
  const r = await db.prepare("SELECT * FROM radar_watchdog WHERE id=1").first();
  return r || { fail_count: 0, last_error: "", open_keys: "", notified_keys: "", since_ts: 0, last_notify_ts: 0, last_send_status: 0, last_send_error: "", checked_at: 0 };
}
async function saveWatchdog(db, w) {
  await db.prepare(`INSERT INTO radar_watchdog(id,fail_count,last_error,open_keys,notified_keys,since_ts,last_notify_ts,last_send_status,last_send_error,checked_at)
    VALUES(1,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET fail_count=excluded.fail_count,last_error=excluded.last_error,
    open_keys=excluded.open_keys,notified_keys=excluded.notified_keys,since_ts=excluded.since_ts,last_notify_ts=excluded.last_notify_ts,
    last_send_status=excluded.last_send_status,last_send_error=excluded.last_send_error,checked_at=excluded.checked_at`)
    .bind(w.fail_count || 0, w.last_error || "", w.open_keys || "", w.notified_keys || "", w.since_ts || 0,
      w.last_notify_ts || 0, w.last_send_status || 0, w.last_send_error || "", w.checked_at || 0).run();
}

// Pure: which parts of the alert chain are broken right now.
export function detectRadarProblems({ failCount, lastError, lastFrameTs, lastTelegramError, lastTelegramStatus, telegramConfigured, nowSec }) {
  const problems = [];
  if (failCount >= WD_SCAN_FAIL_LIMIT)
    problems.push({ key: "scan", text: `RainViewer taraması art arda ${failCount} kez başarısız oldu (son hata: ${lastError || "bilinmiyor"}).` });
  if (lastFrameTs > 0 && nowSec - lastFrameTs > WD_FRAME_STALE_SEC)
    problems.push({ key: "stale", text: `En yeni radar karesi ${fmtMinutes(nowSec - lastFrameTs)} eski; RainViewer verisi güncellenmiyor.` });
  if (!telegramConfigured)
    problems.push({ key: "telegram", text: "Telegram bilgileri (TELEGRAM_TOKEN / CHAT_ID) Worker'da tanımlı değil." });
  else if (lastTelegramError)
    problems.push({ key: "telegram", text: `Son yağış uyarısı Telegram'a gönderilemedi (HTTP ${lastTelegramStatus || "—"}): ${String(lastTelegramError).slice(0, 200)}` });
  return problems;
}

async function runWatchdog(env, result) {
  const db = env.RADAR_DB;
  const nowSec = Math.floor(Date.now() / 1000);
  const w = await getWatchdog(db);
  const scanOk = result && (result.status === "ok" || result.status === "duplicate_frame");
  w.fail_count = scanOk ? 0 : Number(w.fail_count || 0) + 1;
  if (!scanOk) w.last_error = String((result && (result.error || result.status)) || "bilinmeyen hata").slice(0, 300);
  const state = await getState(db);
  const problems = detectRadarProblems({
    failCount: w.fail_count, lastError: w.last_error, lastFrameTs: Number(state.last_frame_ts || 0),
    lastTelegramError: state.last_telegram_error || "", lastTelegramStatus: Number(state.last_telegram_status || 0),
    telegramConfigured: Boolean(env.TELEGRAM_TOKEN && env.CHAT_ID), nowSec,
  });
  const keys = problems.map(p => p.key).sort().join(",");
  w.open_keys = keys;
  const quiet = isQuietHour();
  let text = null;
  if (keys) {
    if (!w.since_ts) w.since_ts = nowSec;
    const isNew = keys !== w.notified_keys;
    if (isNew || nowSec - Number(w.last_notify_ts || 0) >= WD_REMIND_SEC) {
      text = `🚨 <b>Radar uyarı sistemi ${isNew ? "arızalı" : "hâlâ arızalı"}</b>\n` +
        problems.map(p => "• " + escapeHtml(p.text)).join("\n") +
        `\n⏱️ Süre: ${fmtMinutes(nowSec - w.since_ts)}\n` +
        "Bu sürede yaklaşan yağış için uyarı gelmeyebilir.";
    }
  } else if (w.notified_keys) {
    text = `✅ <b>Radar uyarı sistemi yeniden çalışıyor</b>\nArıza süresi: ${fmtMinutes(nowSec - Number(w.since_ts || nowSec))}.`;
  } else {
    w.since_ts = 0;
  }
  if (text && !quiet) {
    const r = await telegramText(env, text);
    w.last_send_status = r.status || 0;
    w.last_send_error = r.ok ? "" : String(r.body || "").slice(0, 300);
    if (r.ok) {
      w.notified_keys = keys;
      w.last_notify_ts = nowSec;
      if (!keys) w.since_ts = 0;
    }
  }
  w.checked_at = nowSec;
  await saveWatchdog(db, w);
  return { watchdog_problems: keys, watchdog_sent: Boolean(text && !quiet), watchdog_held_quiet: Boolean(text && quiet) };
}

async function scanAndWatch(env) {
  let result;
  try { result = await check(env); }
  catch (e) { console.error(e && e.stack || e); result = { status: "error", error: String(e && e.message || e).slice(0, 300) }; }
  try { Object.assign(result, await runWatchdog(env, result)); }
  catch (e) { console.error("watchdog_failed: " + (e && e.stack || e)); }
  return result;
}

// ---------------------------------------------------------------------------
// Daily 19:45 (Europe/Istanbul) tomorrow-weather Telegram message.
// Ported from scripts/build_tomorrow_weather_notification.mjs +
// scripts/send_tomorrow_weather_telegram.py (formerly a GitHub Actions cron).
// Every send path claims radar_tomorrow_send.last_tomorrow_ts in D1 before Telegram.
// ---------------------------------------------------------------------------
const TW_TZ = "Europe/Istanbul";
const TW_API = "https://api.meteopt.com/ecmwf/json";
const TW_LAT = 41.09068801924453;
const TW_LON = 28.94343618192323;
const TW_RAIN_THRESHOLD_MM = 0.1; // Ignore trace precipitation below 0.1 mm per forecast interval.
function twFinite(v){ const n=Number(v); return Number.isFinite(n)?n:null; }
function twDateKey(d){ return new Intl.DateTimeFormat("en-CA",{timeZone:TW_TZ,year:"numeric",month:"2-digit",day:"2-digit"}).format(d); }
function twHour(d){ return Number(new Intl.DateTimeFormat("en-GB",{timeZone:TW_TZ,hour:"2-digit",hourCycle:"h23"}).format(d)); }
function twFmt(v){ return String(Math.round(Math.abs(v)*10)/10).replace(".",","); }
function twTempFmt(v){ const n=Math.round(v*10)/10; return (n<0?"−":"")+String(Math.abs(n)).replace(".",","); }
function twClock(d){
  const p=new Intl.DateTimeFormat("en-GB",{timeZone:TW_TZ,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(d);
  return p.find(x=>x.type==="hour").value+":"+p.find(x=>x.type==="minute").value;
}
function twLocalMidnight(dateKey){
  // Istanbul is UTC+03:00 year-round; constructing the local boundary explicitly avoids UTC-date drift.
  return new Date(dateKey+"T00:00:00+03:00");
}
async function twFetchRun(date,run){
  const params=new URLSearchParams({lat:String(TW_LAT),lon:String(TW_LON),date,run:String(run).padStart(2,"0"),lang:"en"});
  const r=await fetch(TW_API+"?"+params.toString(),{headers:{"User-Agent":"IstanbulunHavasi-TomorrowPush/3.0 (Cloudflare Worker)","Cache-Control":"no-cache"},cf:{cacheTtl:0}});
  if(!r.ok) throw new Error("MeteoPT ECMWF HTTP "+r.status);
  const doc=await r.json();
  if(!doc||!doc.run||!doc.steps||!Array.isArray(doc.steps.values)||!doc.data) throw new Error("MeteoPT ECMWF response is invalid");
  const digits=String(doc.run).replace(/\D/g,"").slice(0,10);
  const expected=date+String(run).padStart(2,"0");
  if(digits!==expected) throw new Error("MeteoPT ECMWF returned "+digits+", expected "+expected);
  const cycle=new Date(Date.UTC(+digits.slice(0,4),+digits.slice(4,6)-1,+digits.slice(6,8),+digits.slice(8,10)));
  const d=doc.data,tmp=(d.tmp2m&&d.tmp2m.values)||[],apcp=(d.apcp&&d.apcp.values)||[];
  const points=[];
  let previousLead=0;
  doc.steps.values.forEach((s,i)=>{
    const lead=twFinite(s);
    if(lead===null||lead<=0)return;
    const valid=new Date(cycle.getTime()+lead*3600000);
    points.push({lead,intervalHours:lead-previousLead,valid,date:twDateKey(valid),hour:twHour(valid),
      temp:twFinite(tmp[i]),precip:twFinite(apcp[i])});
    previousLead=lead;
  });
  if(!points.some(p=>p.temp!==null)) throw new Error("MeteoPT ECMWF run has no temperature values");
  return {digits,cycle,points};
}
async function twFetchBestRun(nowDate){
  const utcDate=nowDate.toISOString().slice(0,10).replace(/-/g,"");
  const candidates=[];
  const nowHour=nowDate.getUTCHours();
  if(nowHour>=12)candidates.push([utcDate,12]);
  candidates.push([utcDate,0]);
  const previous=new Date(Date.UTC(+utcDate.slice(0,4),+utcDate.slice(4,6)-1,+utcDate.slice(6,8))-86400000);
  const previousKey=previous.toISOString().slice(0,10).replace(/-/g,"");
  candidates.push([previousKey,12],[previousKey,0]);
  const errors=[];
  for(const [date,run] of candidates){
    try{return await twFetchRun(date,run);}
    catch(e){errors.push(String(e&&e.message||e));}
  }
  throw new Error("MeteoPT ECMWF tahmini alınamadı: "+errors.join(" | "));
}
function twRainPeriods(points,tomorrow){
  const dayStart=twLocalMidnight(tomorrow),dayEnd=new Date(dayStart.getTime()+24*3600000);
  const intervals=[];
  for(const p of points){
    if(p.precip===null||p.precip<TW_RAIN_THRESHOLD_MM||p.intervalHours<=0)continue;
    const rawStart=new Date(p.valid.getTime()-p.intervalHours*3600000);
    const start=new Date(Math.max(rawStart.getTime(),dayStart.getTime()));
    const end=new Date(Math.min(p.valid.getTime(),dayEnd.getTime()));
    if(end>start)intervals.push({start,end});
  }
  intervals.sort((a,b)=>a.start-b.start);
  const merged=[];
  for(const item of intervals){
    const last=merged[merged.length-1];
    if(last&&item.start.getTime()<=last.end.getTime()+5*60*1000)last.end=new Date(Math.max(last.end,item.end));
    else merged.push({...item});
  }
  return merged.map(x=>twClock(x.start)+"–"+twClock(x.end));
}
async function buildTomorrowWeather(nowDate=new Date()){
  const today=twDateKey(nowDate);
  const tomorrow=twDateKey(new Date(nowDate.getTime()+24*3600000));
  const main=await twFetchBestRun(nowDate);
  const tomorrowPoints=main.points.filter(p=>p.date===tomorrow&&p.temp!==null);
  if(!tomorrowPoints.length)throw new Error("ECMWF run "+main.digits+" has no tomorrow temperature points");
  // Use today's 00Z ECMWF run for a complete same-day maximum; fall back to available main-run points.
  let todayPoints=[];
  const utcDate=nowDate.toISOString().slice(0,10).replace(/-/g,"");
  try{
    const r00=await twFetchRun(utcDate,0);
    todayPoints=r00.points.filter(p=>p.date===today&&p.temp!==null);
  }catch(e){}
  if(!todayPoints.length)todayPoints=main.points.filter(p=>p.date===today&&p.temp!==null);
  if(!todayPoints.length)throw new Error("ECMWF run has no today temperature points");
  const todayMax=Math.max(...todayPoints.map(p=>p.temp));
  const tomorrowMin=Math.min(...tomorrowPoints.map(p=>p.temp));
  const tomorrowMax=Math.max(...tomorrowPoints.map(p=>p.temp));
  const delta=tomorrowMax-todayMax;
  const tempSentence=Math.abs(delta)<0.05?"bugünle aynı maksimum sıcaklıkta":"bugünden "+twFmt(delta)+"°C daha "+(delta>0?"sıcak":"soğuk");
  const rainPeriods=twRainPeriods(main.points,tomorrow);
  const temperatureLine="Yarın hava "+twTempFmt(tomorrowMin)+"–"+twTempFmt(tomorrowMax)+"°C arasında, "+tempSentence+".";
  const rainLine=rainPeriods.length?"🌧️ Yağmur: "+rainPeriods.join(", "):"🌧️ Yağış beklenmiyor.";
  const title="İstanbul";
  const summary=temperatureLine+"\n\n"+rainLine;
  return {title,summary,text:"🌤️ "+title+"\n\n"+summary,metadata:{
    run_id_utc:main.cycle.toISOString(),source:"MeteoPT ECMWF",
    forecast_date_istanbul:tomorrow,today_max_c:todayMax,tomorrow_min_c:tomorrowMin,
    tomorrow_max_c:tomorrowMax,delta_max_c:Math.round(delta*10)/10,
    precipitation_expected:rainPeriods.length>0,rain_periods:rainPeriods,
    rain_threshold_mm:TW_RAIN_THRESHOLD_MM
  }};
}
async function telegramPlain(env,text){
  if(!env.TELEGRAM_TOKEN||!env.CHAT_ID)return {ok:false,status:0,body:"telegram credentials missing"};
  const r=await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({chat_id:env.CHAT_ID,text,disable_web_page_preview:true})});
  let body=""; try{body=await r.text();}catch{}
  return {ok:r.ok,status:r.status,body:body.slice(0,500)};
}
async function ensureTomorrowTable(db){
  await db.prepare(`CREATE TABLE IF NOT EXISTS radar_tomorrow_send (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last_tomorrow_ts INTEGER NOT NULL DEFAULT 0
  )`).run();
  // Empty (0) on purpose: do not backfill today's test sends, or 19:45 tomorrow would be inside the 23h58m window.
  await db.prepare(`INSERT INTO radar_tomorrow_send(id, last_tomorrow_ts) VALUES (1, 0) ON CONFLICT(id) DO NOTHING`).run();
}
async function readTomorrowTs(db){
  await ensureTomorrowTable(db);
  const row=await db.prepare(`SELECT last_tomorrow_ts FROM radar_tomorrow_send WHERE id=1`).first();
  return Number(row&&row.last_tomorrow_ts||0);
}
// Atomic check-and-set. Only one concurrent caller can observe a row change.
async function claimTomorrowSend(db){
  await ensureTomorrowTable(db);
  const nowSec=Math.floor(Date.now()/1000);
  const cutoff=nowSec-TOMORROW_COOLDOWN_SEC;
  const result=await db.prepare(`UPDATE radar_tomorrow_send SET last_tomorrow_ts=? WHERE id=1 AND last_tomorrow_ts<?`).bind(nowSec,cutoff).run();
  const changes=Number(result&&result.meta&&result.meta.changes||0);
  if(changes>0) return {claimed:true,last_tomorrow_ts:nowSec,cooldown_remaining_sec:TOMORROW_COOLDOWN_SEC};
  const last=await readTomorrowTs(db);
  const remaining=last>0?Math.max(0,TOMORROW_COOLDOWN_SEC-(nowSec-last)):0;
  return {claimed:false,last_tomorrow_ts:last,cooldown_remaining_sec:remaining};
}
async function sendTomorrowWeather(env){
  const w=await buildTomorrowWeather();
  const claim=await claimTomorrowSend(env.RADAR_DB);
  if(!claim.claimed){
    return {status:"cooldown",telegram_status:0,telegram_error:null,summary:w.summary,metadata:w.metadata,last_tomorrow_ts:claim.last_tomorrow_ts,cooldown_remaining_sec:claim.cooldown_remaining_sec};
  }
  const r=await telegramPlain(env,w.text);
  return {status:r.ok?"sent":"telegram_failed",telegram_status:r.status,telegram_error:r.ok?null:r.body,summary:w.summary,metadata:w.metadata,last_tomorrow_ts:claim.last_tomorrow_ts,cooldown_remaining_sec:claim.cooldown_remaining_sec};
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);

    if (url.pathname === "/telegram-test") {
      const r = await telegramText(env, "🧪 <b>RainViewer Telegram bağlantı testi</b>\nCloudflare Worker Telegram API erişimi çalışıyor.");
      return new Response(JSON.stringify({ok:r.ok,status:r.status,error:r.ok?null:r.body}), {headers: {"content-type":"application/json"}});
    }

    if (url.pathname === "/tomorrow-preview") {
      try{ const w=await buildTomorrowWeather(); return new Response(JSON.stringify({ok:true,...w}),{headers:{"content-type":"application/json; charset=utf-8"}}); }
      catch(e){ return new Response(JSON.stringify({ok:false,error:String(e&&e.message||e)}),{status:500,headers:{"content-type":"application/json"}}); }
    }

    if (url.pathname === "/tomorrow-test") {
      try{ const r=await sendTomorrowWeather(env); return new Response(JSON.stringify({ok:r.status==="sent",...r}),{headers:{"content-type":"application/json; charset=utf-8"}}); }
      catch(e){ return new Response(JSON.stringify({ok:false,error:String(e&&e.message||e)}),{status:500,headers:{"content-type":"application/json"}}); }
    }

    if (url.pathname === "/internal/sst/refresh" && request.method === "POST") {
      const expected = String(env.GFS_DISPATCH_TOKEN || "");
      const supplied = String(request.headers.get("Authorization") || "");
      if (!expected || supplied !== "Bearer " + expected) {
        return new Response(JSON.stringify({ ok: false, error: "unauthorized" }), {
          status: 401, headers: { "content-type": "application/json" }
        });
      }
      try {
        const result = await refreshSst(env);
        return new Response(JSON.stringify(result), { headers: { "content-type": "application/json" } });
      } catch (error) {
        console.error("Manual SST refresh failed:", error && error.stack ? error.stack : error);
        return new Response(JSON.stringify({ ok: false, error: String(error && error.message || error) }), {
          status: 502, headers: { "content-type": "application/json" }
        });
      }
    }

    if (url.pathname === "/health") {
      const state = await getState(env.RADAR_DB);
      const health = {
        ok: true,
        service: "radar-monitor",
        interval: "6m",
        build: RADAR_BUILD,
        alert_rule: "En yakın yağış, hareket yönüne göre 90 dk içinde noktanın 250 m yarıçapından geçecekse (veya ulaştıysa) uyarır; yönü çemberden ıskalıyorsa uyarmaz. 40 km içinde izlenir, 60 dk cooldown, 01:00–06:59 sessiz",
        info: DBZ_CLASSES.map(cls => (cls.min + "–" + (cls.max === null ? "∞" : cls.max) + " dBZ: " + cls.label)).join("; "),
        intensity_classes: DBZ_CLASSES.map(cls => ({
          min_dbz: cls.min,
          max_dbz_exclusive: cls.max,
          label: cls.label,
          emoji: cls.emoji,
        })),
        center: { lat: LAT, lon: LON, analysis_radius_km: ANALYSIS_RADIUS_KM, alert_reach_km: ALERT_REACH_KM, alert_eta_max_min: ALERT_ETA_MAX_MIN, pixel_km: Math.round(PIXEL_KM * 1000) / 1000, zoom: ZOOM, cooldown_min: ALERT_COOLDOWN_SEC / 60 },
        crons: [RADAR_CRON, TOMORROW_CRON, SST_CRON],
        sea_temperature_cron: SST_CRON,
        tomorrow_cooldown_min: TOMORROW_COOLDOWN_MIN,
        last_tomorrow_ts: await readTomorrowTs(env.RADAR_DB),
        last_frame_ts: Number(state.last_frame_ts || 0),
        radar_stale: Math.floor(Date.now() / 1000) - Number(state.last_frame_ts || 0) > RADAR_STALE_SEC,
        state_saved_at: state.updated_at || "",
        last_alert_ts: Number(state.last_alert_ts || 0),
        last_intensity: state.last_intensity || "",
        telegram_configured: Boolean(env.TELEGRAM_TOKEN && env.CHAT_ID),
        last_telegram_status: Number(state.last_telegram_status || 0),
        last_telegram_error: state.last_telegram_error || ""
      };
      const wd = await getWatchdog(env.RADAR_DB);
      health.watchdog = {
        checked_at: Number(wd.checked_at || 0),
        scan_fail_count: Number(wd.fail_count || 0),
        last_scan_error: wd.last_error || "",
        open_problems: wd.open_keys || "",
        notified_problems: wd.notified_keys || "",
        problem_since: Number(wd.since_ts || 0),
        last_send_status: Number(wd.last_send_status || 0),
        last_send_error: wd.last_send_error || "",
      };
      return new Response(JSON.stringify(health), {
        headers: { "content-type": "application/json" }
      });
    }

    return new Response(JSON.stringify({
      ok: true,
      service: "radar-monitor",
      interval: "6m"
    }), {
      headers: { "content-type": "application/json" }
    });
  },
  async scheduled(event,env,ctx){
    const cron = event && event.cron;
    const job = cron === TOMORROW_CRON
      ? sendTomorrowWeather(env)
      : cron === SST_CRON
        ? refreshSst(env)
        : scanAndWatch(env);
    ctx.waitUntil(job.then(r=>console.log(JSON.stringify(r))).catch(e=>console.error(e.stack||e.message||e)));
  }
};
