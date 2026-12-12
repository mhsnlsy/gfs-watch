(() => {
"use strict";
const API=(window.GFS_WATCH_STATIONS_API||"https://gfs-watch-stations.muhsin-ulusoy.workers.dev")+"/api";
// Köy History v1.1 — published asset marker
const TZ="Europe/Istanbul";
const C={temperature:"#ef4444",wetBulb:"#3b82f6",precipitation1h:"#19a7e0",dailyPrecipitation:"#f97316",feelsLike:"#8b5cf6",humidity:"#16b981",windSpeed:"#10b981",windDirection:"#6366f1",pressure:"#f59e0b",precipitation10m:"#14b8a6",precipitation6h:"#8b5cf6",precipitation12h:"#ec4899",precipitation24h:"#f43f5e"};
const V=[
{id:"temperature",label:"Temperature",color:C.temperature,field:"temperature_c",unit:"°C",digits:1},
{id:"wetBulb",label:"Wet-bulb",color:C.wetBulb,field:"wet_bulb_c",unit:"°C",digits:1},
{id:"precipitation1h",label:"Precipitation 1h",color:C.precipitation1h,field:"rain_1h_mm",unit:"mm",digits:1,rain:true},
{id:"dailyPrecipitation",label:"Daily Precipitation",color:C.dailyPrecipitation,field:"rain_00_now_mm",unit:"mm",digits:1,rain:true},
{id:"feelsLike",label:"Feels Like",color:C.feelsLike,field:"feels_like_c",unit:"°C",digits:1},
{id:"humidity",label:"Relative Humidity",color:C.humidity,field:"humidity_percent",unit:"%",digits:0},
{id:"windSpeed",label:"Wind Speed",color:C.windSpeed,field:"wind_speed_kmh",unit:"km/h",digits:1},
{id:"windDirection",label:"Wind Direction",color:C.windDirection,field:"wind_direction",unit:"°",digits:0},
{id:"pressure",label:"Pressure",color:C.pressure,field:"pressure_hpa",unit:"hPa",digits:1},
{id:"precipitation10m",label:"Precipitation 10m",color:C.precipitation10m,field:"rain_10m_mm",unit:"mm",digits:1,rain:true},
{id:"precipitation6h",label:"Precipitation 6h",color:C.precipitation6h,field:"rain_6h_mm",unit:"mm",digits:1,rain:true},
{id:"precipitation12h",label:"Precipitation 12h",color:C.precipitation12h,field:"rain_12h_mm",unit:"mm",digits:1,rain:true},
{id:"precipitation24h",label:"Precipitation 24h",color:C.precipitation24h,field:"rain_24h_mm",unit:"mm",digits:1,rain:true}
];
const HISTORY_PREFS_KEY="koy-observation-history-prefs-v1";
// Calendar periods in TSİ (UTC+3): this week starts Monday 00:00, this month on the 1st, this year on 1 January.
function periodRange(period){
 const shifted=new Date(Date.now()+3*3600000),y=shifted.getUTCFullYear(),m=shifted.getUTCMonth(),d=shifted.getUTCDate();
 const monday=Date.UTC(y,m,d-((shifted.getUTCDay()+6)%7));
 const spans={week:[monday,null],lastweek:[monday-7*864e5,monday],month:[Date.UTC(y,m,1),null],lastmonth:[Date.UTC(y,m-1,1),Date.UTC(y,m,1)],year:[Date.UTC(y,0,1),null]};
 const [start,end]=spans[period];
 return {start:start-3*3600000,end:end===null?null:end-3*3600000};
}
function periodHours(period){
 const r=periodRange(period);
 return Math.max(24,Math.ceil((Date.now()-r.start)/3600000)+1);
}
function cacheKey(){return state.period?state.period+":"+state.hours:String(state.hours);}
const DEFAULT_HISTORY_PREFS={hours:720,selected:["temperature","dailyPrecipitation","pressure"]};
function loadHistoryPrefs(){
 try{
  const raw=localStorage.getItem(HISTORY_PREFS_KEY);
  if(!raw)return {...DEFAULT_HISTORY_PREFS,selected:[...DEFAULT_HISTORY_PREFS.selected]};
  const p=JSON.parse(raw);
  const period=["week","lastweek","month","lastmonth","year"].includes(p.period)?p.period:null;
  const hours=period?periodHours(period):[24,48,168,720].includes(Number(p.hours))?Number(p.hours):DEFAULT_HISTORY_PREFS.hours;
  const selected=Array.isArray(p.selected)?[...new Set(p.selected.map(id=>id==="windChill"||id==="heatIndex"?"feelsLike":id))].filter(id=>V.some(v=>v.id===id)):[];
  return {hours,period,selected:selected.length?selected:[...DEFAULT_HISTORY_PREFS.selected]};
 }catch(_){return {...DEFAULT_HISTORY_PREFS,selected:[...DEFAULT_HISTORY_PREFS.selected]};}
}
function saveHistoryPrefs(){
 try{localStorage.setItem(HISTORY_PREFS_KEY,JSON.stringify({hours:state.hours,period:state.period,selected:state.selected}));}catch(_){}
}
const savedHistoryPrefs=loadHistoryPrefs();
const state={hours:savedHistoryPrefs.hours,period:savedHistoryPrefs.period||null,zone:"local",selected:savedHistoryPrefs.selected,cache:new Map(),opened:false,loading:new Set(),openPicker:false};
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?"":s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const val=v=>v===null||v===undefined||v===""||!Number.isFinite(Number(v))?null:Number(v);
const fmt=(v,d)=>v===null||!Number.isFinite(v)?"—":v.toLocaleString("tr-TR",{minimumFractionDigits:d,maximumFractionDigits:d});
const tz=()=>TZ;
function dateLabel(v,hours,axis){const d=new Date(v);if(!Number.isFinite(d.getTime()))return "—";if(axis&&hours>48)return new Intl.DateTimeFormat("en-GB",{timeZone:tz(),weekday:"short",day:"2-digit",month:"short"}).format(d);if(axis)return new Intl.DateTimeFormat("en-GB",{timeZone:tz(),hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);return new Intl.DateTimeFormat("en-GB",{timeZone:tz(),weekday:"short",day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);}
function injectStyle(){
 if($("koy-observation-history-style"))return;
 const style=document.createElement("style");style.id="koy-observation-history-style";
 style.textContent=[
 "#koy-observation-history{margin-top:22px;min-width:0}",
 "#koy-observation-history [hidden]{display:none!important}",
 "#koy-observation-history .oh-toggle{width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border:1px solid rgba(125,211,215,.24);border-radius:14px;background:rgba(125,211,215,.07);color:#dbe9ed;font:700 12px DM Sans,sans-serif;cursor:pointer;text-align:left}",
 "#koy-observation-history .oh-toggle:active{background:rgba(125,211,215,.13)}",
 "#koy-observation-history .oh-toggle-icon{font-size:17px;color:#7dd3d7;transition:transform .18s ease}",
 "#koy-observation-history .oh-toggle[aria-expanded=true] .oh-toggle-icon{transform:rotate(180deg)}",
 "#koy-observation-history .oh-content{margin-top:12px}",
 "#koy-observation-history .oh-panel{background:#1b232f;border:1px solid rgba(204,225,239,.11);border-radius:21px;overflow:hidden;box-shadow:0 18px 55px rgba(0,0,0,.12)}",
 "#koy-observation-history .oh-head{padding:18px 20px 0}",
 "#koy-observation-history .oh-title{font:600 15px Manrope,sans-serif;color:#eef5f8}",
 "#koy-observation-history .oh-sub{font-size:10px;color:#8998a7;margin-top:4px}",
 "#koy-observation-history .oh-current-time{font-size:10px;color:#8d99a6;margin-top:17px}",
 "#koy-observation-history .oh-toggle-row{flex-wrap:wrap;display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:14px}",
 "#koy-observation-history .oh-segment,#koy-observation-history .oh-zone{display:flex;flex-wrap:wrap;background:#111821;border:1px solid rgba(204,225,239,.08);border-radius:13px;padding:3px}",
 "#koy-observation-history button{font-family:DM Sans,sans-serif}",
 "#koy-observation-history .oh-segment button{white-space:nowrap;border:0;background:transparent;color:#697786;font-size:10px;font-weight:700;padding:8px 12px;border-radius:10px;cursor:pointer}",
 "#koy-observation-history .oh-segment button.active{background:#202a38;color:#edf5f8;box-shadow:0 2px 10px rgba(0,0,0,.12)}",
 "#koy-observation-history .oh-zone button{border:0;background:transparent;color:#697786;font-size:10px;font-weight:700;padding:8px 15px;border-radius:10px;cursor:pointer}",
 "#koy-observation-history .oh-zone button.active{background:#202a38;color:#edf5f8}",
 "#koy-observation-history .oh-vars{display:flex;flex-wrap:wrap;gap:8px;padding:14px 20px 5px}",
 "#koy-observation-history .oh-chip{display:inline-flex;align-items:center;gap:7px;border:1px solid var(--chip-color);color:#aeb7c2;background:rgba(255,255,255,.015);border-radius:999px;padding:0 12px;min-height:34px;font-size:10px;white-space:nowrap}",
 "#koy-observation-history .oh-chip-dot{width:8px;height:8px;border-radius:50%;background:var(--chip-color);flex:none}",
 "#koy-observation-history .oh-chip-x{border:0;background:transparent;color:#66727f;padding:0 0 0 2px;margin:0;min-height:0!important;min-width:0;height:auto;font-size:15px;line-height:1;cursor:pointer}",
 "#koy-observation-history .oh-add{margin:5px 20px 16px;border:1px dashed rgba(204,225,239,.14);background:#171e28;color:#8d98a6;border-radius:999px;padding:0 14px;min-height:34px!important;font-size:10px;font-weight:600;cursor:pointer}",
 "#koy-observation-history .oh-add:hover{color:#e7eef3;border-color:rgba(125,211,215,.3)}",
 "#koy-observation-history .oh-chart-list{display:grid;gap:8px;padding:0 20px 20px}",
 "#koy-observation-history .oh-chart{background:#202832;border-radius:17px;padding:17px 16px 13px;min-width:0}",
 "#koy-observation-history .oh-chart-head{display:flex;justify-content:space-between;gap:10px;align-items:center}",
 "#koy-observation-history .oh-chart-name{display:flex;align-items:center;gap:8px;color:#aeb7c2;font-size:12px}",
 "#koy-observation-history .oh-chart-dot{width:9px;height:9px;border-radius:50%;flex:none}",
 "#koy-observation-history .oh-value{font:700 15px Manrope,sans-serif;color:var(--chart-color);white-space:nowrap}",
 "#koy-observation-history .oh-graph{height:160px;margin-top:7px;position:relative;touch-action:none}",
 "#koy-observation-history svg{width:100%;height:100%;display:block;overflow:visible}",
 "#koy-observation-history .oh-grid{stroke:rgba(200,220,235,.10);stroke-width:1}",
  "#koy-observation-history .oh-line{fill:none;stroke:var(--chart-color);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}",
  "#koy-observation-history .oh-point{fill:transparent;stroke:transparent;stroke-width:12;cursor:crosshair;pointer-events:none;vector-effect:non-scaling-stroke}",
  "#koy-observation-history .oh-point:hover{fill:transparent;stroke:transparent}",
 "#koy-observation-history .oh-crosshair{stroke:rgba(238,245,248,.42);stroke-width:1;stroke-dasharray:4 4;pointer-events:none;vector-effect:non-scaling-stroke}",
  "#koy-observation-history .oh-chart-tooltip{position:absolute;z-index:20;pointer-events:none;display:none;min-width:120px;max-width:190px;padding:8px 10px;border:1px solid rgba(204,225,239,.18);border-radius:9px;background:rgba(17,24,33,.96);box-shadow:0 8px 25px rgba(0,0,0,.35);color:#eef5f8;font:10px/1.45 DM Sans,sans-serif}",
  "#koy-observation-history .oh-chart-tooltip strong{display:block;color:var(--chart-color);font-size:12px;margin-bottom:2px}",
  "#koy-observation-history .oh-chart-tooltip span{display:block;color:#aeb7c2}",
 "#koy-observation-history .oh-range{font-size:9px;color:#8d99a6;margin-top:1px}",
 "#koy-observation-history .oh-axis{display:flex;justify-content:space-between;gap:5px;color:#7e8a98;font-size:8px;margin-top:7px}",
 "#koy-observation-history .oh-axis span{text-align:center;flex:1;white-space:nowrap}",
 "#koy-observation-history .oh-empty{padding:38px 8px;text-align:center;color:#8b98a6;font-size:11px}",
 "#koy-observation-history .oh-retry{margin-top:12px;border:1px solid rgba(125,211,215,.3);background:rgba(125,211,215,.08);color:#dbe9ed;border-radius:999px;padding:8px 16px;font-size:11px;font-weight:700;cursor:pointer}",
 "#koy-observation-history .oh-picker-backdrop{position:fixed;inset:0;background:rgba(0,0,0,.62);z-index:99990;display:none}",
 "#koy-observation-history .oh-picker-backdrop.open{display:block}",
 "#koy-observation-history .oh-picker{position:fixed;left:0;right:0;bottom:0;z-index:99991;background:#1b232f;border-radius:25px 25px 0 0;border:1px solid rgba(204,225,239,.12);box-shadow:0 -25px 70px rgba(0,0,0,.45);max-height:78vh;overflow:auto;transform:translateY(100%);visibility:hidden;transition:transform .18s ease,visibility 0s .18s}",
 "#koy-observation-history .oh-picker.open{transform:translateY(0);visibility:visible;transition:transform .18s ease}",
 "#koy-observation-history .oh-picker-head{padding:22px 24px 16px;border-bottom:1px solid rgba(204,225,239,.08);font:600 16px Manrope,sans-serif;color:#eef5f8}",
 "#koy-observation-history .oh-option{display:flex;align-items:center;gap:12px;width:100%;padding:15px 24px;border:0;border-bottom:1px solid rgba(204,225,239,.07);background:transparent;color:#e1e8ed;text-align:left;font-size:13px;cursor:pointer}",
 "#koy-observation-history .oh-option:last-child{border-bottom:0}",
 "#koy-observation-history .oh-option:disabled{color:#66727f;cursor:default}",
 "#koy-observation-history .oh-option-dot{width:10px;height:10px;border-radius:50%;background:var(--option-color);flex:none}",
 "@media(max-width:560px){#koy-observation-history{margin-top:18px}#koy-observation-history .oh-head{padding:17px 15px 0}#koy-observation-history .oh-toggle-row{align-items:stretch;flex-direction:column}#koy-observation-history .oh-segment,#koy-observation-history .oh-zone{width:100%}#koy-observation-history .oh-segment button,#koy-observation-history .oh-zone button{flex:1}#koy-observation-history .oh-vars{padding:12px 15px 4px}#koy-observation-history .oh-add{margin-left:15px;margin-right:15px}#koy-observation-history .oh-chart-list{padding-left:15px;padding-right:15px}#koy-observation-history .oh-chart{padding:15px 13px 12px;border-radius:15px}#koy-observation-history .oh-graph{height:145px}#koy-observation-history .oh-value{font-size:13px}}"
 ].join("\n");
 document.head.appendChild(style);
}
function build(){
 if($("koy-observation-history"))return;
 const panel=document.querySelector(".koy-climate-panel");if(!panel)return;
 const root=document.createElement("div");root.id="koy-observation-history";
 root.innerHTML=
 '<button type="button" class="oh-toggle" id="oh-toggle" aria-expanded="false" aria-controls="oh-content"><span>Geçmiş</span><span class="oh-toggle-icon" aria-hidden="true">⌄</span></button>'+
 '<section class="oh-content" id="oh-content" hidden aria-label="Observation History"><div class="oh-panel">'+
 '<div class="oh-head"><div class="oh-title">Observation History</div><div class="oh-sub">Çanakçı MGM · istasyon gözlemleri</div><div class="oh-current-time" id="oh-current-time">Son ölçüm zamanı bekleniyor</div>'+
 '<div class="oh-toggle-row"><div class="oh-segment" id="oh-window">'+
 '<button type="button" data-hours="24" class="active">24h</button><button type="button" data-hours="48">48h</button><button type="button" data-hours="168">7d</button><button type="button" data-hours="720">30d</button><button type="button" data-period="week">This week</button><button type="button" data-period="lastweek">Last week</button><button type="button" data-period="month">This month</button><button type="button" data-period="lastmonth">Last month</button><button type="button" data-period="year">This year</button></div>'+
 '<div class="oh-zone" id="oh-zone"><button type="button" data-zone="local" class="active">TSİ (UTC+3)</button></div></div></div>'+
 '<div class="oh-vars" id="oh-vars"></div><button type="button" class="oh-add" id="oh-add">＋ Add variable</button>'+
 '<div class="oh-chart-list" id="oh-charts"><div class="oh-empty">Geçmiş veriler yükleniyor…</div></div></div></section>'+
 '<div class="oh-picker-backdrop" id="oh-backdrop"></div><div class="oh-picker" id="oh-picker" role="dialog" aria-modal="true" aria-label="Add variable"><div class="oh-picker-head">Add variable</div><div id="oh-options"></div></div>';
 panel.appendChild(root);
 markWindow();
bind();renderChips();renderCharts();
}
function markWindow(){
 $("oh-window").querySelectorAll("button[data-hours]").forEach(x=>x.classList.toggle("active",!state.period&&Number(x.dataset.hours)===state.hours));
 $("oh-window").querySelectorAll("button[data-period]").forEach(x=>x.classList.toggle("active",x.dataset.period===state.period));
}
function bind(){
 $("oh-toggle").addEventListener("click",()=>{
  // Accordion açılırken içeriğin eklenmesi sayfa yüksekliğini değiştirir.
  // Mobil tarayıcılar bu durumda scroll anchoring/focus nedeniyle kullanıcıyı
  // Geçmiş başlığına doğru zıplatabiliyor. Başlığın ekrandaki konumunu sabit tut.
  const beforeTop=$("oh-toggle").getBoundingClientRect().top;
  const beforeScroll=window.scrollY;
  state.opened=!state.opened;
  $("oh-content").hidden=!state.opened;
  $("oh-toggle").setAttribute("aria-expanded",String(state.opened));
  if(state.opened){
    if(state.cache.has(cacheKey()))renderCharts();else load();
  }else if(state.openPicker)closePicker();
  requestAnimationFrame(()=>{
    const afterTop=$("oh-toggle").getBoundingClientRect().top;
    const delta=afterTop-beforeTop;
    if(Math.abs(delta)>1) window.scrollTo({top:beforeScroll+delta,left:0,behavior:"instant"});
  });
});
 $("oh-window").addEventListener("click",e=>{const b=e.target.closest("button[data-hours]");if(!b)return;state.period=null;state.hours=Number(b.dataset.hours);saveHistoryPrefs();markWindow();load();});
 $("oh-window").addEventListener("click",e=>{const b=e.target.closest("button[data-period]");if(!b)return;state.period=b.dataset.period;state.hours=periodHours(state.period);saveHistoryPrefs();markWindow();load();});
 $("oh-zone").addEventListener("click",e=>{const b=e.target.closest("button[data-zone]");if(!b)return;state.zone=b.dataset.zone;$("oh-zone").querySelectorAll("button").forEach(x=>x.classList.toggle("active",x===b));renderCharts();});
 $("oh-charts").addEventListener("click",e=>{if(e.target.closest("[data-retry]"))load();});
 $("oh-add").addEventListener("click",openPicker);$("oh-backdrop").addEventListener("click",closePicker);
 $("oh-options").addEventListener("click",e=>{const b=e.target.closest("button[data-variable]");if(!b||b.disabled)return;const id=b.dataset.variable;if(state.selected.includes(id))return;state.selected.push(id);saveHistoryPrefs();closePicker();renderChips();renderCharts();});
 $("oh-vars").addEventListener("click",e=>{const b=e.target.closest("button[data-remove]");if(!b)return;state.selected=state.selected.filter(id=>id!==b.dataset.remove);saveHistoryPrefs();renderChips();renderCharts();});
 document.addEventListener("keydown",e=>{if(e.key==="Escape"&&state.openPicker)closePicker();});
}
function openPicker(){
 $("oh-options").innerHTML=V.map(v=>{const disabled=state.selected.includes(v.id);return '<button type="button" class="oh-option" data-variable="'+v.id+'" '+(disabled?"disabled":"")+'><span class="oh-option-dot" style="--option-color:'+v.color+'"></span>'+esc(v.label)+'</button>';}).join("");
 $("oh-backdrop").classList.add("open");$("oh-picker").classList.add("open");state.openPicker=true;
}
function closePicker(){$("oh-backdrop").classList.remove("open");$("oh-picker").classList.remove("open");state.openPicker=false;}
function renderChips(){
 $("oh-vars").innerHTML=state.selected.map(id=>{const v=V.find(item=>item.id===id);if(!v)return "";return '<span class="oh-chip" style="--chip-color:'+v.color+'"><span class="oh-chip-dot"></span>'+esc(v.label)+'<button type="button" class="oh-chip-x" data-remove="'+v.id+'" aria-label="Remove '+esc(v.label)+'">×</button></span>';}).join("");
}
async function load(){
 const key=cacheKey(),hoursBack=state.hours,range=state.period?periodRange(state.period):null;if(state.cache.has(key)){renderCharts();return;}if(state.loading.has(key))return;
 state.loading.add(key);$("oh-charts").innerHTML='<div class="oh-empty">Geçmiş veriler yükleniyor…</div>';
 try{
  const bucket=bucketMinutes(hoursBack);
  const response=await fetch(API+"/history-graph/canakci?hours="+hoursBack+"&bucket="+bucket+"&v="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw new Error("HTTP "+response.status);
  const data=await response.json();if(data.ok!==true||!Array.isArray(data.samples))throw new Error(data.error||"Invalid history payload");
  if(range)data.samples=data.samples.filter(x=>{const t=new Date(x.bucket_utc).getTime();return t>=range.start&&(range.end===null||t<range.end);});
  state.cache.set(key,data);renderCharts();
 }catch(error){if(cacheKey()===key)$("oh-charts").innerHTML='<div class="oh-empty">Geçmiş veriler şu anda alınamadı.<br><button type="button" class="oh-retry" data-retry>Tekrar dene</button></div>';console.error("Köy Observation History:",error);}
 finally{state.loading.delete(key);}
}
function bucketMinutes(hours){return hours<=48?10:hours<=168?30:hours<=1500?60:120;}
// Build a running daily total on Istanbul calendar dates. The chart resets at
// TSİ 00:00; the source counter's later rollover (often around 03:00) only
// starts a new counter cycle, so the previous day's value is never carried over.
function localDailyPrecipitation(points){
 const out=[];
 let dayKey="",previousRaw=null,dailyTotal=0;
 for(const p of points){
  const raw=Number(p.value);
  if(!Number.isFinite(raw))continue;
  const local=new Date(new Date(p.time).getTime()+180*60000);
  const key=local.toISOString().slice(0,10);
  if(key!==dayKey){dayKey=key;dailyTotal=0;}
  if(previousRaw===null)dailyTotal=raw;
  else if(raw<previousRaw-0.05)dailyTotal+=Math.max(0,raw);
  else dailyTotal+=Math.max(0,raw-previousRaw);
  out.push({time:p.time,value:dailyTotal});
  previousRaw=raw;
 }
 return out;
}
function hourlyRainPoints(samples,field){
 const hourly=new Map();
 (Array.isArray(samples)?samples:[]).forEach(sample=>{
  const sampleTime=Date.parse(sample.latest_fetched_at_utc||sample.bucket_utc||"");
  const bucketTime=Date.parse(sample.bucket_utc||"");
  const value=val(sample[field]);
  if(!Number.isFinite(sampleTime)||!Number.isFinite(bucketTime)||value===null)return;
  // TSİ is UTC+3, an exact-hour offset; UTC hour buckets therefore align with TSİ.
  const hour=Math.floor((sampleTime+3*3600000)/3600000);
  const previous=hourly.get(hour);
  if(!previous||sampleTime>previous.sampleTime){
   // Represent the selected reading at the start of its TSİ hourly slot.
   // This keeps both the plotted step and its tooltip aligned to :00.
   hourly.set(hour,{time:new Date(hour*3600000-3*3600000).toISOString(),value,sampleTime});
  }
 });
 return [...hourly.values()].sort((a,b)=>a.sampleTime-b.sampleTime).map(({time,value})=>({time,value}));
}
function renderCharts(){
 if(!state.opened)return;
 const data=state.cache.get(cacheKey());
 // Önbellekte olmayan pencere için "kayıt yok" demek yanlış: ya yükleniyordur ya da henüz istenmemiştir.
 if(!data){if(state.loading.has(cacheKey()))$("oh-charts").innerHTML='<div class="oh-empty">Geçmiş veriler yükleniyor…</div>';else load();return;}
 if(!Array.isArray(data.samples)||!data.samples.length){$("oh-current-time").textContent="Bu dönem için kayıt bulunamadı";$("oh-charts").innerHTML='<div class="oh-empty">Bu dönem için kayıt bulunamadı.</div>';return;}
 const latest=data.samples[data.samples.length-1];$("oh-current-time").textContent=dateLabel(latest.latest_fetched_at_utc||latest.bucket_utc,state.hours,false);
 // Tüm grafikler aynı zaman aralığını paylaşır; böylece eksik veri boşlukları sıkışmaz ve
 // imleç grafikler arasında aynı ana denk gelir.
 const times=data.samples.map(s=>new Date(s.bucket_utc).getTime()).filter(Number.isFinite);
 const t0=Math.min.apply(null,times),t1=Math.max.apply(null,times);
 const domain={t0:t0,t1:t1>t0?t1:t0+1,gapMs:bucketMinutes(state.hours)*60000*3.5};
 $("oh-charts").innerHTML=state.selected.map(id=>{const v=V.find(item=>item.id===id);if(!v)return "";let points=id==="precipitation1h"?hourlyRainPoints(data.samples,v.field):data.samples.map(s=>({time:s.bucket_utc,value:val(s[v.field])})).filter(p=>p.value!==null&&Number.isFinite(new Date(p.time).getTime()));if(v.id==="dailyPrecipitation")points=localDailyPrecipitation(points);return renderChart(v,points,state.hours,domain);}).join("");bindChartTooltips();
}
function renderChart(v,points,hours,domain){
 if(!points.length)return '<article class="oh-chart" style="--chart-color:'+v.color+'"><div class="oh-chart-name"><span class="oh-chart-dot" style="background:'+v.color+'"></span>'+esc(v.label)+'</div><div class="oh-empty">Bu değişken için ölçüm bulunmuyor.</div></article>';
 const width=1000,height=180,pad={l:8,r:8,t:8,b:25},values=points.map(p=>p.value),min=Math.min.apply(null,values),max=Math.max.apply(null,values);
 const low=v.rain?0:(max===min?min-.5:min),high=v.rain?Math.max(max,.5):(max===min?max+.5:max);
 const epoch=p=>new Date(p.time).getTime();
 const x=t=>pad.l+((t-domain.t0)/(domain.t1-domain.t0))*(width-pad.l-pad.r),y=value=>pad.t+(1-(value-low)/(high-low))*(height-pad.t-pad.b);
 // Veri boşluğu (örn. toplayıcı kesintisi) olduğunda çizgi iki nokta arasında düz bağlanmaz.
 const gapMs=v.id==="precipitation1h"?90*60000:domain.gapMs;
 const segments=[];let prevT=null;
 points.forEach(p=>{const t=epoch(p);if(prevT===null||t-prevT>gapMs)segments.push([]);segments[segments.length-1].push(p);prevT=t;});
 const path=segments.map(seg=>{
  if(seg.length===1)return "M"+x(epoch(seg[0])).toFixed(2)+" "+y(seg[0].value).toFixed(2)+" l.01 0";
  if(v.id==="precipitation1h"){
   let d="M"+x(epoch(seg[0])).toFixed(2)+" "+y(seg[0].value).toFixed(2);
   for(let i=1;i<seg.length;i++)d+=" H"+x(epoch(seg[i])).toFixed(2)+" V"+y(seg[i].value).toFixed(2);
   return d;
  }
  return seg.map((p,i)=>(i?"L":"M")+x(epoch(p)).toFixed(2)+" "+y(p.value).toFixed(2)).join(" ");
 }).join(" ");
 const grid=[.25,.5,.75].map(f=>{const gy=(pad.t+f*(height-pad.t-pad.b)).toFixed(1);return '<line class="oh-grid" x1="'+pad.l+'" x2="'+(width-pad.r)+'" y1="'+gy+'" y2="'+gy+'"></line>';}).join("");
 const last=points[points.length-1],tickCount=6,ticks=[];
 // Etiketler eşit genişlikli sütunların ortasında durur; zamanı da sütun ortasına göre hesapla.
 for(let i=0;i<tickCount;i++){
  const tickTime=domain.t0+(domain.t1-domain.t0)*(i+.5)/tickCount;
  // 1-hour rainfall labels are anchored to whole TSİ hours, never arbitrary minutes such as :50.
  const labelTime=v.id==="precipitation1h"?Math.round(tickTime/3600000)*3600000:tickTime;
  ticks.push(dateLabel(labelTime,hours,true));
 }
 return '<article class="oh-chart" style="--chart-color:'+v.color+'"><div class="oh-chart-head"><div class="oh-chart-name"><span class="oh-chart-dot" style="background:'+v.color+'"></span>'+esc(v.label)+'</div><div class="oh-value">'+fmt(last.value,v.digits)+' '+v.unit+'</div></div>'+
 '<div class="oh-graph"><svg viewBox="0 0 '+width+' '+height+'" preserveAspectRatio="none" role="img" aria-label="'+esc(v.label)+' history chart">'+grid+'<path class="oh-line" d="'+path+'"></path><line class="oh-crosshair" x1="0" y1="'+pad.t+'" x2="0" y2="'+(height-pad.b)+'" opacity="0"></line>'+points.map(p=>{const px=x(epoch(p)),py=y(p.value),time=dateLabel(p.time,hours,false),value=fmt(p.value,v.digits)+" "+v.unit;return '<circle class="oh-point" cx="'+px.toFixed(2)+'" cy="'+py.toFixed(2)+'" r="8" tabindex="0" data-time="'+esc(time)+'" data-value="'+esc(value)+'" data-epoch="'+new Date(p.time).getTime()+'" aria-label="'+esc(time)+" · "+esc(value)+'"></circle>';}).join("")+'</svg><div class="oh-chart-tooltip" aria-hidden="true"></div></div>'+
 '<div class="oh-range">Lowest '+fmt(min,v.digits)+' · Highest '+fmt(max,v.digits)+' '+v.unit+'</div><div class="oh-axis">'+ticks.map(t=>'<span>'+esc(t)+'</span>').join("")+'</div></article>';
}
function bindChartTooltips(){
 const charts=Array.from(document.querySelectorAll("#koy-observation-history .oh-chart")).map(article=>{
  const svg=article.querySelector(".oh-graph svg");
  const points=Array.from(article.querySelectorAll(".oh-point"));
  const crosshair=svg?.querySelector(".oh-crosshair");
  const tooltip=article.querySelector(".oh-chart-tooltip");
  return {article,svg,points,crosshair,tooltip};
 }).filter(c=>c.svg&&c.points.length&&c.crosshair&&c.tooltip);
 if(!charts.length)return;
 let active=false;
 const nearestByX=(chart,clientX)=>{
  const rect=chart.svg.getBoundingClientRect();
  let best=null,bestD=Infinity;
  chart.points.forEach(point=>{
   const px=rect.left+(Number(point.getAttribute("cx"))/1000)*rect.width;
   const d=Math.abs(clientX-px);
   if(d<bestD){bestD=d;best=point;}
  });
  return best;
 };
 const nearestByTime=(chart,targetTime)=>{
  let best=null,bestD=Infinity;
  chart.points.forEach(point=>{
   const d=Math.abs(Number(point.dataset.epoch)-targetTime);
   if(d<bestD){bestD=d;best=point;}
  });
  return best;
 };
 const hideAll=()=>{
  active=false;
  charts.forEach(c=>{
   c.crosshair.setAttribute("opacity","0");
   c.tooltip.style.display="none";
   c.tooltip.setAttribute("aria-hidden","true");
  });
 };
 const showAll=(sourceEvent)=>{
  const source=charts.find(c=>c.svg===sourceEvent.currentTarget);
  if(!source)return;
  const sourcePoint=nearestByX(source,sourceEvent.clientX);
  if(!sourcePoint)return;
  const targetTime=Number(sourcePoint.dataset.epoch);
  active=true;
  charts.forEach(c=>{
   const point=nearestByTime(c,targetTime);
   if(!point)return;
   const rect=c.svg.getBoundingClientRect();
   const px=Number(point.getAttribute("cx"));
   const clientX=rect.left+(px/1000)*rect.width;
   c.crosshair.setAttribute("x1",px.toFixed(2));
   c.crosshair.setAttribute("x2",px.toFixed(2));
   c.crosshair.setAttribute("y1","0");
   c.crosshair.setAttribute("y2","180");
   c.crosshair.setAttribute("opacity","1");
   const label=c.article.querySelector(".oh-chart-name")?.textContent?.trim()||"";
   const color=c.article.style.getPropertyValue("--chart-color")||"";
   const html="<strong>"+esc(label)+"</strong><span>"+esc(point.dataset.time||"—")+"</span><span>"+esc(point.dataset.value||"—")+"</span>";
   c.tooltip.style.setProperty("--chart-color",color);
   c.tooltip.innerHTML=html;
   c.tooltip.style.display="block";
   c.tooltip.setAttribute("aria-hidden","false");
   const tw=c.tooltip.offsetWidth,th=c.tooltip.offsetHeight;
   let left=(px/1000)*rect.width-tw/2+8;
   let top=6;
   if(left<6)left=6;
   if(left+tw>rect.width-6)left=rect.width-tw-6;
   c.tooltip.style.left=left+"px";
   c.tooltip.style.top=top+"px";
  });
 };
 charts.forEach(c=>{
  c.svg.addEventListener("pointerdown",e=>{c.svg.setPointerCapture?.(e.pointerId);showAll(e);});
  c.svg.addEventListener("pointermove",showAll);
  c.svg.addEventListener("pointerup",e=>{c.svg.releasePointerCapture?.(e.pointerId);});
  c.svg.addEventListener("pointercancel",hideAll);
  c.svg.addEventListener("pointerleave",e=>{if(e.pointerType==="mouse")hideAll();});
 });
}
function start(){injectStyle();build();}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start);else start();
})();