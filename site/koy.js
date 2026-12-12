(function(){const hideEmptyBadges=function(){document.querySelectorAll('[class*="badge"],[class*="Badge"]').forEach(function(el){const text=(el.textContent||"").replace(/\u00a0/g," ").trim();if(!text&&el.dataset.min===undefined){if(!el.hidden)el.dataset.emptyBadgeHidden="1";el.hidden=true;}else if(el.hidden&&el.dataset.emptyBadgeHidden==="1"){el.hidden=false;delete el.dataset.emptyBadgeHidden;}})};function start(){hideEmptyBadges();if(window.MutationObserver){new MutationObserver(hideEmptyBadges).observe(document.body,{subtree:true,childList:true,characterData:true});}}if(document.body)start();else document.addEventListener('DOMContentLoaded',start);})();

(function(){
  if(!Promise.allSettled){
    Promise.allSettled=function(items){
      return Promise.all(items.map(function(item){
        return Promise.resolve(item).then(function(value){
          return {status:"fulfilled",value:value};
        },function(reason){
          return {status:"rejected",reason:reason};
        });
      }));
    };
  }
  if(!Array.prototype.flatMap){
    Array.prototype.flatMap=function(fn){
      var out=[];
      for(var i=0;i<this.length;i++){
        var v=fn(this[i],i,this);
        if(Array.isArray(v)) out.push.apply(out,v); else out.push(v);
      }
      return out;
    };
  }
  if(!String.prototype.padStart){
    String.prototype.padStart=function(len,fill){
      var s=String(this),f=fill==null?" ":String(fill);
      while(s.length<len)s=f+s;
      return s.slice(-len);
    };
  }
})();

(() => {
"use strict";
const GFS_CYCLE_THEME=window.GFS_CYCLE_THEME||{colors:["#b38be8","#f1c98b","#8abce8","#7dd3d7"],latestStrokeWidth:6,previousStrokeWidth:1.8,previousStrokeDasharray:"5 4"};
const KoyApiOrigin=window.GFS_WATCH_API_BASE||window.location.origin;
const KoyDirectWorker="https://gfs-watch-koy-gfs.muhsin-ulusoy.workers.dev";
const KoyUsesDedicatedWorker=window.location.hostname==="gfs-watch-koy-gfs.muhsin-ulusoy.workers.dev";
// Köy GFS has a dedicated Worker. Use it directly for the public Köy page
// so the page never depends on the apex Service Binding/gateway path.
// The dedicated Köy Worker is the canonical GFS runtime. Use it first on
// production so the page does not inherit a stale/broken apex Service Binding.
// The apex gateway remains a fallback inside get().
const BASE=(KoyUsesDedicatedWorker||window.location.hostname.endsWith(".github.io"))
 ? (KoyUsesDedicatedWorker?KoyDirectWorker:KoyApiOrigin)+"/api/"
 : KoyDirectWorker+"/api/";
const COLORS=GFS_CYCLE_THEME.colors;
const STATIONS_API=(window.GFS_WATCH_API_BASE||window.location.origin)+"/api";
const $=id=>document.getElementById(id);
const num=v=>v==null||v===""||!Number.isFinite(Number(v))?null:Number(v);
const fmt=(v,d=1)=>v==null?"—":Number(v).toLocaleString("tr-TR",{minimumFractionDigits:d,maximumFractionDigits:d});
const esc=s=>String(s == null ? "" : s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
// Run (döngü) times are written like the model table's run label: UTC, "06:00Z".
const tsRun=v=>{if(!v)return "—";const d=new Date(v);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d)+"Z":"—"};
const ts=v=>{if(!v)return "—";const d=new Date(v);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(d)+" TSİ":"—"};
const tsGfsValid=v=>{if(!v)return "—";const d=new Date(v);if(!Number.isFinite(d.getTime()))return "—";const weekday=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Istanbul",weekday:"short"}).format(d);const month=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Istanbul",month:"short"}).format(d);const day=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Istanbul",day:"numeric"}).format(d);const hour=new Intl.DateTimeFormat("en-US",{timeZone:"Europe/Istanbul",hour:"2-digit",hourCycle:"h23"}).format(d);return weekday+" "+day+" "+month+" "+hour+" TSİ"};
// Köy forecast sentence source: MeteoPT ECMWF at the Köy point. Labels follow the Köy ECMWF
// table clock (the published UTC valid time shown as TSİ, like forecast-model-table.js).
const tsEcmwfValid=v=>{const d=new Date(v||"");if(!v||!Number.isFinite(d.getTime()))return "—";const datePart=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",weekday:"short",day:"numeric",month:"short"}).format(d);const hour=new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(d);return datePart+" "+hour+" TSİ"};
function koyEcmwfRainBrief(run,precipitationPhase,nowMs=Date.now()){
 if(!run||!Array.isArray(run.forecast_6_hourly))return "MeteoPT ECMWF tahmini bekleniyor.";
 // Same clock as the table: valid timestamps are compared on the TSİ-labelled UTC clock.
 const clockNow=nowMs+3*3600000;
 const pts=run.forecast_6_hourly
  .map(p=>({p,stamp:Date.parse(p&&p.valid_time_utc||""),mm:num(p&&(p.precipitation_6h_mm!=null?p.precipitation_6h_mm:p.precipitation_interval_mm))}))
  .filter(x=>Number.isFinite(x.stamp)&&x.mm!=null&&Number(x.p.forecast_hour)>0&&x.stamp>clockNow&&x.stamp<=clockNow+120*3600000)
  .sort((a,b)=>a.stamp-b.stamp);
 if(!pts.length)return "MeteoPT ECMWF verisi yeterli değil; yağış zamanı hesaplanamıyor.";
 const firstRainIndex=pts.findIndex(x=>x.mm>0.1);
 if(firstRainIndex<0)return "MeteoPT ECMWF tahmininde önümüzdeki 120 saatte anlamlı yağış görünmüyor.";
 const firstRain=pts[firstRainIndex];
 const firstDry=pts.slice(firstRainIndex+1).find(x=>Number(x.mm.toFixed(1))===0);
 return precipitationPhase==="none"
  ?"MeteoPT ECMWF tahminine göre ilk yağışlı zaman: "+tsEcmwfValid(firstRain.p.valid_time_utc)+"."
  :firstDry
   ?"MeteoPT ECMWF tahminine göre ilk kuru zaman: "+tsEcmwfValid(firstDry.p.valid_time_utc)+"."
   :"MeteoPT ECMWF tahminine göre yağış tahmin süresinin sonuna kadar devam ediyor.";
}
// Kuvvetli yağış / kar uyarısı: yalnızca ECMWF (ana sayfayla aynı kural, heavy-rain.js).
function koyEcmwfHeavyBrief(run,nowMs=Date.now()){
 const heavy=window.GFSHeavyRain;
 if(!heavy||!run||!Array.isArray(run.forecast_6_hourly))return "";
 const clockNow=nowMs+3*3600000;
 const rules=window.IstanbulHavasiPrecipitationRules;
 let previousHour=0;
 const items=[];
 for(const p of run.forecast_6_hourly){
  const stamp=Date.parse(p&&p.valid_time_utc||"");
  const hour=Number(p&&p.forecast_hour);
  const mm=num(p&&(p.precipitation_interval_mm!=null?p.precipitation_interval_mm:p.precipitation_6h_mm));
  let hours=num(p&&p.precipitation_interval_hours);
  if(!(hours>0))hours=Number.isFinite(hour)&&hour>previousHour?hour-previousHour:6;
  if(Number.isFinite(hour))previousHour=hour;
  if(!Number.isFinite(stamp)||mm==null||!(hour>0))continue;
  const t=num(p.temperature_2m_c),rh=num(p.humidity_2m_percent);
  const kind=rules&&typeof rules.classify==="function"&&t!=null?rules.classify(mm,t,wetBulb(t,rh)).category:"unknown";
  items.push({start:stamp-hours*3600000,end:stamp,mm,hours,kind,validIso:p.valid_time_utc});
 }
 const hit=heavy.find(items,clockNow);
 if(!hit)return "";
 return heavy.sentence(hit,hit.active?"Şu anda":tsEcmwfValid(hit.slice.validIso)+" itibarıyla");
}
const dayKey=v=>{const d=new Date(v);return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("en-CA",{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(d):"—"};
const dayLabel=k=>{const p=k.split("-");return p[2]+"."+p[1]};
let busy=false, f180=null, ecmwfKoy=null, ecmwfKoyAt=0, comparison=null, stationHistory=null, rainHistory=null, evObservation=null, evHistory=null, stationMode="home";
let aifsComparisonBusy=false,aifsComparisonLastAt=0;
// Köy Ev is the only initial state. Do not derive the initial station from DOM, cache, or prior UI state.
window.__KOY_DEFAULT_STATION="home";
async function get(path){
 const bases=[BASE];
 // Apex service-binding path can return 503 while the dedicated Köy Worker
 // itself is healthy. Try the canonical dedicated Worker before declaring
 // the Köy GFS unavailable.
 if(!KoyUsesDedicatedWorker && !window.location.hostname.endsWith(".github.io")){
  bases.push(KoyDirectWorker+"/api/");
 }
 let lastError=null;
 for(const base of bases){
  const url=base+path;
  try{
   const r=await fetch(url+"?v="+Date.now(),{cache:"no-store"});
   if(!r.ok)throw Error("HTTP "+r.status+" · "+url);
   return await r.json();
  }catch(error){lastError=error;}
 }
 throw lastError||Error("Köy GFS API unavailable");
}
async function getEcmwfKoy(){
 if(ecmwfKoy&&Date.now()-ecmwfKoyAt<180000)return ecmwfKoy;
 const urls=[(window.GFS_WATCH_API_BASE||window.location.origin)+"/api/ecmwf/comparison?location=koy","https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/ecmwf/comparison?location=koy"];
 for(const url of urls){
  try{
   const r=await fetch(url+(url.includes("?")?"&":"?")+"v="+Date.now(),{cache:"no-store"});
   if(!r.ok)continue;
   const doc=await r.json();
   const run=doc&&Array.isArray(doc.runs)?doc.runs.filter(x=>x&&Array.isArray(x.forecast_6_hourly)&&x.forecast_6_hourly.length).sort((a,b)=>Date.parse(b.run_id_utc)-Date.parse(a.run_id_utc))[0]:null;
   if(run){ecmwfKoy=run;ecmwfKoyAt=Date.now();return run;}
  }catch(_){}
 }
 return ecmwfKoy;
}
async function getStation(path){
 const bases=[STATIONS_API,"https://gfs-watch-stations.muhsin-ulusoy.workers.dev/api"];
 let lastError=null,doc=null;
 for(const base of bases){
  const url=base+path+(path.includes("?")?"&":"?")+"v="+Date.now();
  try{
   const r=await fetch(url,{cache:"no-store"});
   if(!r.ok)throw Error("HTTP "+r.status+" · "+url);
   doc=await r.json();
   break;
  }catch(error){lastError=error;}
 }
 if(!doc)throw lastError||Error("Station API unavailable");
 if(path.includes("/history/")&&Array.isArray(doc.samples)){
  doc.samples=doc.samples.map(s=>({...s,
   observed_at_utc:s.observed_at_utc || s.source_observed_at_utc || s.logged_at_utc || s.fetched_at_utc || null,
   logged_at_utc:s.logged_at_utc || s.observed_at_utc || s.source_observed_at_utc || s.fetched_at_utc || null,
   temperature_2m_c:s.temperature_2m_c == null ? s.temperature_c : s.temperature_2m_c,
   humidity_percent:s.humidity_percent,
   pressure_hpa:s.pressure_hpa == null ? (s.station_pressure_hpa == null ? s.actual_station_pressure_hpa : s.station_pressure_hpa) : s.pressure_hpa,
   wind_speed_10m_kmh:s.wind_speed_10m_kmh == null ? s.wind_speed_kmh : s.wind_speed_10m_kmh,
   wind_direction_deg:s.wind_direction_deg == null ? s.wind_direction : s.wind_direction_deg,
   precipitation_1h_mm:s.precipitation_1h_mm == null ? s.rain_1h_mm : s.precipitation_1h_mm,
   precipitation_10m_mm:s.precipitation_10m_mm == null ? s.rain_10m_mm : s.precipitation_10m_mm,
   precipitation_6h_mm:s.precipitation_6h_mm == null ? s.rain_6h_mm : s.precipitation_6h_mm,
   precipitation_12h_mm:s.precipitation_12h_mm == null ? s.rain_12h_mm : s.precipitation_12h_mm,
   precipitation_24h_mm:s.precipitation_24h_mm == null ? s.rain_24h_mm : s.precipitation_24h_mm
  }));
 }
 if(path==="/stations/canakci"&&doc.station){
  const s=doc.station;
  doc.station={...s,
   temperature_2m_c:s.temperature_2m_c == null ? s.temperature_c : s.temperature_2m_c,
   humidity_percent:s.humidity_percent,
   pressure_hpa:s.pressure_hpa == null ? (s.station_pressure_hpa == null ? s.actual_station_pressure_hpa : s.station_pressure_hpa) : s.pressure_hpa,
   wind_speed_10m_kmh:s.wind_speed_10m_kmh == null ? s.wind_speed_kmh : s.wind_speed_10m_kmh,
   wind_direction_deg:s.wind_direction_deg == null ? (s.wind_direction_degrees == null ? s.wind_direction : s.wind_direction_degrees) : s.wind_direction_deg,
   wind_direction_degrees:s.wind_direction_degrees == null ? (s.wind_direction_deg == null ? s.wind_direction : s.wind_direction_deg) : s.wind_direction_degrees,
   precipitation_1h_mm:s.precipitation_1h_mm == null ? s.rain_1h_mm : s.precipitation_1h_mm,
   precipitation_10m_mm:s.precipitation_10m_mm == null ? s.rain_10m_mm : s.precipitation_10m_mm,
   precipitation_6h_mm:s.precipitation_6h_mm == null ? s.rain_6h_mm : s.precipitation_6h_mm,
   precipitation_12h_mm:s.precipitation_12h_mm == null ? s.rain_12h_mm : s.precipitation_12h_mm,
   precipitation_24h_mm:s.precipitation_24h_mm == null ? s.rain_24h_mm : s.precipitation_24h_mm
  };
 }
 return doc;
}
function pointsOf(run,max=180){return (run && run.forecast_6_hourly||[]).filter(p=>{const h=Number(p.forecast_hour);return Number.isFinite(h)&&h>=3&&h<=max&&h%3===0}).sort((a,b)=>Number(a.forecast_hour)-Number(b.forecast_hour))}
const HOME_ELEVATION_M=363;
const MGM_STATION_ELEVATION_M=146;
const HOME_DELTA_M=HOME_ELEVATION_M-MGM_STATION_ELEVATION_M;
const HOME_STANDARD_LAPSE_K_PER_KM=6.5;
const MGM_HOME_TEMP_CORRECTION_C=HOME_DELTA_M/1000*HOME_STANDARD_LAPSE_K_PER_KM;

function buildVirtualHomeObservation(source){
 if(!source)return null;
 const t=num(source.temperature_2m_c),rh=num(source.humidity_percent),wind=num(source.wind_speed_10m_kmh);
 if(t==null)return null;
 const correctedT=Number((t-MGM_HOME_TEMP_CORRECTION_C).toFixed(1));
 const p=num(source.pressure_hpa == null ? (source.station_pressure_hpa == null ? source.actual_station_pressure_hpa : source.station_pressure_hpa) : source.pressure_hpa);
 let correctedP=null;
 if(p!=null){
  const tk=t+273.15,tev=correctedT+273.15,L=HOME_STANDARD_LAPSE_K_PER_KM/1000;
  correctedP=Number((p*Math.pow(tev/tk,9.80665/(287.05*L))).toFixed(1));
 }
 return {...source,schema:"koy-mgm.virtual-home-observation.v1",station_id:"KOY-EV-363M",station_name:"Köy Ev",elevation_m:HOME_ELEVATION_M,source_station_name:"Çanakçı",source_station_elevation_m:MGM_STATION_ELEVATION_M,elevation_delta_m:HOME_DELTA_M,virtual_station:true,adjustment_method:"6.5 K/km environmental lapse rate",temperature_2m_c:correctedT,pressure_hpa:correctedP,feels_like_c:feelsLike(correctedT,rh,wind)};
}
function buildVirtualHomeHistory(source){
 if(!source||!Array.isArray(source.samples))return null;
 const samples=source.samples.map(s=>{
  const t=num(s.temperature_2m_c),rh=num(s.humidity_percent),wind=num(s.wind_speed_10m_kmh);
  if(t==null)return null;
  const correctedT=Number((t-MGM_HOME_TEMP_CORRECTION_C).toFixed(1));
  const p=num(s.pressure_hpa);
  let correctedP=null;
  if(p!=null){const tk=t+273.15,tev=correctedT+273.15,L=HOME_STANDARD_LAPSE_K_PER_KM/1000;correctedP=Number((p*Math.pow(tev/tk,9.80665/(287.05*L))).toFixed(1));}
  return {...s,temperature_2m_c:correctedT,pressure_hpa:correctedP,feels_like_c:feelsLike(correctedT,rh,wind)};
 }).filter(Boolean);
 const recent=samples.filter(s=>{const stamp=Date.parse(s.observed_at_utc||s.logged_at_utc||"");return Number.isFinite(stamp)&&stamp>=Date.now()-24*3600000;});
 const feels=recent.map(s=>num(s.feels_like_c)).filter(v=>v!=null);
 return {...source,schema:"koy-mgm.virtual-home-history.v1",station_id:"KOY-EV-363M",station_name:"Köy Ev",source_station_name:"Çanakçı",source_station_elevation_m:MGM_STATION_ELEVATION_M,elevation_m:HOME_ELEVATION_M,elevation_delta_m:HOME_DELTA_M,adjustment_method:"6.5 K/km environmental lapse rate",feels_like_24h_min_c:feels.length?Number(Math.min(...feels).toFixed(1)):null,feels_like_24h_max_c:feels.length?Number(Math.max(...feels).toFixed(1)):null,samples};
}
// Köy GFS uses one canonical MeteoPT source point only.
// Coordinate: not kept in the repository; the server writes it into the page (see KOY_POINT).
// IMPORTANT: raw GFS values are passed through unchanged. No altitude,
// temperature, pressure, humidity, wind, precipitation or other correction
// is applied to the GFS dataset used by the table, charts or briefing.
function homeGfsDocument(doc){
 return doc;
}
function homeGfsComparison(doc){
 return doc;
}
let activeGfsTooltip=null;
document.addEventListener("pointerdown",event=>{
 if(activeGfsTooltip&&!activeGfsTooltip.host.contains(event.target))activeGfsTooltip.hide();
},true);
function windDir(deg){const n=Number(deg);if(deg==null||deg===""||!Number.isFinite(n))return "—";const dirs=["N","NE","E","SE","S","SW","W","NW"];return dirs[Math.round((((n%360)+360)%360)/45)%8]}
/* feels-like:start */
function feelsLike(tempC, humidity, windKmh) {
  if (!Number.isFinite(tempC)) return null;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const rh = Number.isFinite(humidity) ? clamp(humidity, 0, 100) : 50;
  const wind = Number.isFinite(windKmh) ? Math.max(0, windKmh) : 0;
  // Base: Australian Apparent Temperature (Steadman, shade), used from 10 to 27 C.
  const vapour = (rh / 100) * 6.105 * Math.exp((17.27 * tempC) / (237.7 + tempC));
  const apparent = tempC + 0.348 * vapour - 0.7 * (wind / 3.6) - 4.25;
  let value = apparent;
  // Cold (fades in between 10 and 8 C): wind chill, fading in with wind 4.8-9.8 km/h.
  const cold = clamp((10 - tempC) / 2, 0, 1);
  if (cold > 0) {
    const p = Math.pow(Math.max(wind, 0.1), 0.16);
    const chill = 13.12 + 0.6215 * tempC - 11.37 * p + 0.3965 * tempC * p;
    const target = tempC + (chill - tempC) * clamp((wind - 4.8) / 5, 0, 1);
    value = apparent * (1 - cold) + target * cold;
  }
  // Hot (fades in between 27 and 29 C): NWS heat index, fading in with humidity 40-50 %.
  const hot = clamp((tempC - 27) / 2, 0, 1);
  if (hot > 0) {
    const t = tempC * 9 / 5 + 32;
    let hi = -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh
      - 0.00683783 * t * t - 0.05481717 * rh * rh + 0.00122874 * t * t * rh
      + 0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh;
    if (rh > 85 && t >= 80 && t <= 87) hi += ((rh - 85) / 10) * ((87 - t) / 5);
    const index = (hi - 32) * 5 / 9;
    const humid = clamp((rh - 40) / 10, 0, 1);
    value = value * (1 - hot) + (apparent * (1 - humid) + index * humid) * hot;
  }
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}
/* feels-like:end */
function wetBulb(t,rh){const T=t==null?NaN:Number(t),H=rh==null?NaN:Number(rh);if(!Number.isFinite(T)||!Number.isFinite(H)||T< -20||T>50||H<5||H>100)return null;if(H===100)return T;const R=Math.min(H,99);const v=T*Math.atan(0.151977*Math.sqrt(R+8.313659))+Math.atan(T+R)-Math.atan(R-1.676331)+0.00391838*Math.pow(R,1.5)*Math.atan(0.023101*R)-4.686035;return Number.isFinite(v)?Math.min(T,v):null}
const KOY_WIND_BADGE_MIN_KMH=10.5;
// Anasayfadaki kural: Karayel (KB), Poyraz (KD), Lodos (GB) etiketleri, en az 10,5 km/sa rüzgârda.
function koyWindBadge(speedKmh,directionDeg){
 if(!Number.isFinite(speedKmh)||speedKmh<KOY_WIND_BADGE_MIN_KMH||!Number.isFinite(directionDeg))return "";
 const names=["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"];
 const c=names[Math.round((((directionDeg%360)+360)%360)/22.5)%16];
 if(c==="NNW"||c==="NW"||c==="WNW")return "Karayel hakim";
 if(c==="NNE"||c==="NE"||c==="ENE")return "Poyraz hakim";
 if(c==="N")return "Rüzgarlı";
 if(c==="S"||c==="SSW"||c==="SW"||c==="SSE"||c==="WSW"||c==="W")return "Lodos hakim";
 return "";
}
// Gün doğumu / batımı: Köy'ün kendi koordinatları (MeteoPT GFS noktası).
// Köy koordinatı depoda ve herkese açık dosyalarda yoktur: sunucu, yetkili /koy sayfasına
// #kar-penceresi data-latitude / data-longitude olarak yazar. Yoksa null kalır.
const KOY_POINT=(()=>{
 const section=document.getElementById("kar-penceresi");
 const lat=section&&section.dataset.latitude,lon=section&&section.dataset.longitude;
 const latitude=lat===undefined||lat===""?NaN:Number(lat),longitude=lon===undefined||lon===""?NaN:Number(lon);
 return Number.isFinite(latitude)&&Number.isFinite(longitude)?{latitude,longitude}:null;
})();
const KOY_LATITUDE=KOY_POINT?KOY_POINT.latitude:null,KOY_LONGITUDE=KOY_POINT?KOY_POINT.longitude:null;
function koySourceUrl(){
 return "https://www.meteopt.com/modelos/gfs"+(KOY_POINT?"?lat="+KOY_POINT.latitude+"&lon="+KOY_POINT.longitude:"");
}
function updateStationSky(){
 const line=$("station-sun-times"),api=window.IstanbulSky;
 if(!line||!api||typeof api.istanbulSky!=="function"||!KOY_POINT)return;
 line.textContent=api.istanbulSky(new Date(),KOY_LATITUDE,KOY_LONGITUDE).text;
}
updateStationSky();
window.addEventListener("load",updateStationSky);
window.setInterval(updateStationSky,60000);
function renderMgmObservation(o,history,f180){
 if(!o)return;
 updateStationSky();
 const isHome=stationMode==="home";
 const stationName=isHome?"Köy Ev":"Çanakçı MGM";
 const t=num(o.temperature_2m_c),rh=num(o.humidity_percent),wind=num(o.wind_speed_10m_kmh),rain=num(o.precipitation_1h_mm),press=num(o.pressure_hpa);
 // Rain is always sourced from the real Çanakçı MGM station observation.
 // For Köy Ev, use the displayed elevation-corrected temperature to choose rain vs snow.
 const mgmObservation=window.__koyMgmObservation||o;
 const mgmRain=num((mgmObservation && mgmObservation.precipitation_1h_mm != null ? mgmObservation.precipitation_1h_mm : (mgmObservation && mgmObservation.rain_1h_mm != null ? mgmObservation.rain_1h_mm : rain)));
 // Site genelindeki ortak kural (precipitation-type.js): 2 m sıcaklığı >= 3,2 °C ise yağmur; altında ıslak termometre <= 0,9 °C kar, üstü sulu kar.
 // Kural yüklenmemişse eski sıcaklık eşiği (2 °C) yedek olarak kalır.
 let precipitationPhase="none";
 if(mgmRain!=null&&mgmRain>0){
  const rules=window.IstanbulHavasiPrecipitationRules;
  const kind=rules&&typeof rules.classify==="function"?rules.classify(mgmRain,t,wetBulb(t,rh)).category:"unknown";
  precipitationPhase=kind==="snow"||kind==="mixed"||kind==="rain"?kind:(t!=null&&t<2.0?"snow":"rain");
 }
 const weatherSymbol=$("weather-symbol");
 if(weatherSymbol){
  // Anasayfadaki simge kuralı: kar 🌨️, sulu kar 🌧️, 1 mm altı yağmur 🌦️; kuru havada ⛅.
  weatherSymbol.textContent=precipitationPhase==="snow"?"🌨️":precipitationPhase==="mixed"?"🌧️"
   :precipitationPhase==="rain"?(mgmRain>=5?"🌧️":"🌦️"):"⛅";
  weatherSymbol.title=precipitationPhase==="snow"?"Kar yağışı · Çanakçı MGM gözlemi"
   :precipitationPhase==="mixed"?"Sulu kar · Çanakçı MGM gözlemi"
   :precipitationPhase==="rain"?"Yağmur · Çanakçı MGM gözlemi":"Şu anda yağış tespit edilmedi";
 }
 $("temperature").textContent=fmt(t)+"°";
 const cachedObservation=o.fetch_status==="stale_cached";
 const observedAt=o.observed_at_utc||o.fetched_at_utc||o.last_attempt_utc;
 const observedMs=Date.parse(observedAt||"");
 const observedText=Number.isFinite(observedMs)?new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",dateStyle:"short",timeStyle:"short"}).format(new Date(observedMs)):"zaman bilinmiyor";
 const ageMinutes=Number.isFinite(observedMs)?Math.max(0,Math.floor((Date.now()-observedMs)/60000)):null;
 const ageText=ageMinutes===null?"":ageMinutes<60?ageMinutes+" dk önce":(ageMinutes/60).toFixed(1).replace(".",",")+" saat önce";
 // MGM kaynağı yeni ölçüm yayınlamıyorsa (ana sayfadaki gibi 90 dk üstü) kart "canlı" görünmemeli.
 const sourceStale=ageMinutes!==null&&ageMinutes>90;
 $("station-observation-meta").textContent=(sourceStale?"Gecikmeli ölçüm":"Son ölçüm")+" · "+observedText+" TSİ · "+ageText+" · "+(isHome?"Çanakçı MGM +217 m":"Çanakçı MGM");
 $("freshness").textContent=cachedObservation?"MGM YANITI BEKLENİYOR":sourceStale?"ÖLÇÜM ESKİ":"CANLI ÖLÇÜM";
 $("freshness").classList.toggle("stale",cachedObservation||sourceStale);
 const currentFeels=num(o.feels_like_c)!=null?num(o.feels_like_c):feelsLike(t,rh,wind);
 $("feels-like").innerHTML=fmt(currentFeels)+'<span class="unit">°</span>';
 const rangeSamples=Array.isArray(history && history.samples)?history.samples:[];
 const rangeNow=Date.now(),rangeCutoff=rangeNow-24*3600000;
 const recentRangeSamples=rangeSamples.filter(s=>{
  const stamp=Date.parse(s.observed_at_utc||s.logged_at_utc||"");
  return Number.isFinite(stamp)&&stamp>=rangeCutoff&&stamp<=rangeNow+300000;
 });
 const feelsLiveRangeEl=$("station-live-feels-range");
 if(feelsLiveRangeEl){
  const vals=recentRangeSamples.map(s=>{
   const stored=num(s.feels_like_c);
   return stored!=null?stored:feelsLike(num(s.temperature_2m_c),num(s.humidity_percent),num(s.wind_speed_10m_kmh));
  }).filter(v=>v!=null);
  if(vals.length){feelsLiveRangeEl.textContent="min "+fmt(Math.min(...vals),1)+"° · maks "+fmt(Math.max(...vals),1)+"°";feelsLiveRangeEl.hidden=false}else{feelsLiveRangeEl.hidden=true}
 }
 const feelsRangeEl=$("feels-like-24h");
 if(feelsRangeEl){
  const now=Date.now(),cutoff=now-24*3600000;
  const values=(Array.isArray(history && history.samples)?history.samples:[]).filter(s=>{
   const stamp=Date.parse(s.observed_at_utc||s.logged_at_utc||"");
   return Number.isFinite(stamp)&&stamp>=cutoff&&stamp<=now+300000;
  }).map(s=>{
   const stored=num(s.feels_like_c);
   return stored!=null?stored:feelsLike(num(s.temperature_2m_c),num(s.humidity_percent),num(s.wind_speed_10m_kmh));
  }).filter(v=>v!=null);
  const min24=values.length?Math.min(...values):null;
  const max24=values.length?Math.max(...values):null;
  if(min24!=null&&max24!=null){
   // Anasayfadaki gibi metin doğrudan rozete yazılır (home.css ::after yansımasını kapatmıştır).
   feelsRangeEl.hidden=false;
   feelsRangeEl.removeAttribute("hidden");
   feelsRangeEl.textContent="min "+fmt(min24,1)+"° · maks "+fmt(max24,1)+"°";
  }else{
   feelsRangeEl.hidden=true;
   feelsRangeEl.textContent="";
  }
 }
 $("wind").innerHTML=fmt(wind,1)+'<span class="unit">km/sa</span>';
 $("wind-direction").textContent=windDir(o.wind_direction_deg);
 $("humidity").innerHTML=fmt(rh,0)+'<span class="unit">%</span>';
 $("wetbulb-value").innerHTML=fmt(wetBulb(t,rh))+'<span class="unit">°</span>';
 $("rain").innerHTML=fmt(rain)+'<span class="unit">mm</span>';
 $("rain-detail").textContent="Son 1 saat";
 $("pressure").innerHTML=fmt(press,1)+'<span class="unit">hPa</span>';
 const validationEl=$("station-alert");
 if(validationEl){
  const v=o && o.validation;
  validationEl.classList.toggle("station-alert-ok",isHome&&v && v.status==="PASS");
  if(sourceStale){
   // Kaynak MGM ise bunu açıkça söyle: toplama sistemimiz çalışıyor, MGM yeni ölçüm yayınlamıyor.
   validationEl.classList.remove("station-alert-ok");
   validationEl.hidden=false;
   validationEl.textContent="⚠ Sorun MGM kaynağında: Çanakçı istasyonu "+observedText+" TSİ'den beri yeni ölçüm yayınlamıyor. Bizim veri toplama sistemimiz çalışıyor; MGM veriyi yenileyince kart ve grafikler kendiliğinden devam eder.";
  }else if(isHome&&v && v.status==="FAIL"){
   validationEl.hidden=false;
   validationEl.textContent="Köy Ev hesap kontrolü: "+(Array.isArray(v.checks)?v.checks.join(", "):"tutarsızlık")+" · değerler yeniden hesaplanmalı.";
  }else if(isHome&&v && v.status==="PASS"){
   validationEl.hidden=false;
   validationEl.textContent="✓ Köy Ev hesap doğrulandı · +217 m rakım · hissedilen ve basınç tutarlı";
  }else{
   validationEl.hidden=true;
   validationEl.textContent="";
  }
 }
 const samples=Array.isArray(history && history.samples)?history.samples:[];
 // Anasayfadaki gibi: şimdiki sıcaklık, 24 saat önceki ölçümle (en yakın, en çok 3 saat sapmalı) karşılaştırılır.
 const diffEl=$("station-24h-diff");
 if(diffEl){
  diffEl.textContent="";
  if(t!=null){
   const target=Date.now()-86400000;
   let best=null,bestDiff=Infinity;
   for(const s of samples){
    const stamp=Date.parse(s.observed_at_utc||s.logged_at_utc||"");
    const temp=num(s.temperature_2m_c);
    if(!Number.isFinite(stamp)||temp==null)continue;
    const gap=Math.abs(stamp-target);
    if(gap<bestDiff&&gap<3*3600000){bestDiff=gap;best=temp;}
   }
   if(best!==null){
    const delta=t-best,absDelta=Math.abs(delta);
    diffEl.textContent=absDelta<0.05?"Son 24 saatle aynı":"Son 24 saatten "+fmt(absDelta,1)+"° "+(delta>0?"daha sıcak":"daha soğuk");
   }
  }
 }
 if(sourceStale)$("rain-brief-current").textContent="Çanakçı MGM ölçümü "+(ageMinutes/60).toFixed(1).replace(".",",")+" saattir güncellenmedi; yağış bilgisi güncel değil.";
 else if(mgmRain==null)$("rain-brief-current").textContent="Çanakçı MGM yağış verisi şu anda alınamıyor.";
 else{
  // Anasayfadaki gibi: "Yağış yok · Lodos hakim" / "Yağışlı · 0,4 mm / son 1 saat · Karayel hakim"
  const rainWord=precipitationPhase==="snow"?"Kar yağışı":precipitationPhase==="mixed"?"Sulu kar":"Yağışlı";
  const rainLabel=mgmRain>0?rainWord+" · "+fmt(mgmRain,1)+" mm / son 1 saat":"Yağış yok";
  const windBadge=koyWindBadge(wind,num(o.wind_direction_deg));
  $("rain-brief-current").textContent=windBadge?rainLabel+" · "+windBadge:rainLabel;
 }
 $("rain-brief-forecast").textContent=koyEcmwfRainBrief(ecmwfKoy,precipitationPhase);
 {const heavyEl=$("rain-brief-heavy");if(heavyEl){const heavyText=koyEcmwfHeavyBrief(ecmwfKoy);heavyEl.textContent=heavyText;heavyEl.hidden=!heavyText;}}
 $("history-station-source").textContent=isHome?"KÖY EV · 363 M · RAKIM DÜZELTMELİ":"ÇANAKÇI · GERÇEK ÖLÇÜMLER";
 $("station-trend-meta").textContent=isHome?"Köy Ev · 363 m · rakım düzeltilmiş arşiv":"Çanakçı MGM ölçüm geçmişi";
 $("history-source-note").textContent=isHome?"Köy Ev değerleri Çanakçı MGM ölçümlerinden +217 m rakım düzeltmesiyle türetilir.":"Sıcaklık ve yağış: MGM Çanakçı gerçek istasyon ölçümleri.";
}
function snowlnTextColor(value) {
  const v = Number(value);
  if (!Number.isFinite(v)) return "";
  const stops = [
    [0, [168,85,247]], [100, [168,85,247]], [200, [192,132,252]],
    [300, [167,139,250]], [500, [129,140,248]], [750, [59,130,246]],
    [1000, [14,165,233]], [1500, [6,182,212]], [2000, [20,184,166]],
    [2500, [34,197,94]], [3000, [132,204,22]], [3500, [234,179,8]],
    [4000, [249,115,22]], [5000, [220,38,38]]
  ];
  if (v <= stops[0][0]) return "rgb(" + stops[0][1].join(",") + ")";
  if (v >= stops[stops.length-1][0]) return "rgb(" + stops[stops.length-1][1].join(",") + ")";
  for (let i=1;i<stops.length;i++) {
    const [upperValue,upperColor]=stops[i];
    const [lowerValue,lowerColor]=stops[i-1];
    if (v <= upperValue) {
      const t=(v-lowerValue)/(upperValue-lowerValue);
      const rgb=lowerColor.map((channel,index)=>Math.round(channel+(upperColor[index]-channel)*t));
      return "rgb("+rgb.join(",")+")";
    }
  }
  return "rgb(220,38,38)";
}
function isSnowSetup(t850,wetbulbValue,snowline) {
  return t850!==null && wetbulbValue!==null && snowline!==null &&
    t850>=-11 && t850<=-9 &&
    wetbulbValue>=-0.5 && wetbulbValue<=0.5 &&
    snowline>=0 && snowline<=100;
}
function wetBulbTextColor(value) {
  const v=Number(value);
  if (!Number.isFinite(v)) return "";
  if (v===0) return "rgb(168,85,247)";
  const stops=v<0 ? [
    [-30,[153,27,27]],[-20,[185,28,28]],[-10,[220,38,38]],[-5,[239,68,68]],
    [-1,[248,113,113]],[-0.5,[168,85,247]],[-0.1,[168,85,247]]
  ] : [
    [0,[168,85,247]],[0.5,[168,85,247]],[1,[99,102,241]],[1,[99,102,241]],
    [1.5,[79,100,246]],[2,[59,130,246]],[5,[37,99,235]],[10,[29,78,216]],
    [20,[30,64,175]],[30,[30,58,138]]
  ];
  if (v<0 && v<=stops[0][0]) return "rgb("+stops[0][1].join(",")+")";
  if (v>0 && v>=stops[stops.length-1][0]) return "rgb("+stops[stops.length-1][1].join(",")+")";
  for(let i=1;i<stops.length;i++){
    const [upperValue,upperColor]=stops[i];
    const [lowerValue,lowerColor]=stops[i-1];
    if(v<=upperValue){
      const t=(v-lowerValue)/(upperValue-lowerValue);
      const rgb=lowerColor.map((channel,index)=>Math.round(channel+(upperColor[index]-channel)*t));
      return "rgb("+rgb.join(",")+")";
    }
  }
  return v<0 ? "rgb(252,165,165)" : "rgb(30,58,138)";
}
function t850TextColor(value) {
  const v=Number(value);
  if(!Number.isFinite(v))return "";
  const stops=[
    [-40,[30,58,138]],[-30,[37,99,235]],[-20,[59,130,246]],[-15,[96,165,250]],
    [-12,[129,140,248]],[-11,[168,85,247]],[-9,[168,85,247]],[-8,[216,180,254]],
    [-5,[232,121,249]],[0,[244,114,182]],[5,[251,146,60]],[10,[239,68,68]],
    [15,[185,28,28]],[20,[127,29,29]]
  ];
  if(v<=stops[0][0])return "rgb("+stops[0][1].join(",")+")";
  if(v>=stops[stops.length-1][0])return "rgb("+stops[stops.length-1][1].join(",")+")";
  for(let i=1;i<stops.length;i++){
    const [upperValue,upperColor]=stops[i];
    const [lowerValue,lowerColor]=stops[i-1];
    if(v<=upperValue){
      const t=(v-lowerValue)/(upperValue-lowerValue);
      const rgb=lowerColor.map((channel,index)=>Math.round(channel+(upperColor[index]-channel)*t));
      return "rgb("+rgb.join(",")+")";
    }
  }
  return "rgb(192,132,252)";
}
function windTextColor(value) {
  const v=Number(value);
  if(!Number.isFinite(v))return "";
  const stops=[[0,[156,163,175]],[10,[34,197,94]],[20,[250,204,21]],[30,[236,72,153]],[40,[168,85,247]]];
  if(v<=0)return "rgb("+stops[0][1].join(",")+")";
  if(v>=40)return "rgb("+stops[4][1].join(",")+")";
  for(let i=1;i<stops.length;i++){
    const [upperValue,upperColor]=stops[i];
    const [lowerValue,lowerColor]=stops[i-1];
    if(v<=upperValue){
      const t=(v-lowerValue)/(upperValue-lowerValue);
      const rgb=lowerColor.map((channel,index)=>Math.round(channel+(upperColor[index]-channel)*t));
      return "rgb("+rgb.join(",")+")";
    }
  }
  return "rgb(168,85,247)";
}
function metricTextColor(field,value) {
  const v=Number(value);
  if(!Number.isFinite(v))return "";
  if(field==="wetbulb")return wetBulbTextColor(v);
  if(field==="t850")return t850TextColor(v);
  if(field==="wind")return windTextColor(v);
  if(field==="precip"){
    // 6-hour precipitation: grey at 0, blue at 1 mm, purple at 3 mm,
    // red from 5 mm upward, with smooth interpolation between thresholds.
    if(v<=0)return "rgb(156,163,175)";
    const stops=[[1,[59,130,246]],[3,[168,85,247]],[5,[239,68,68]]];
    if(v<=stops[0][0])return "rgb("+stops[0][1].join(",")+")";
    if(v>=stops[stops.length-1][0])return "rgb("+stops[stops.length-1][1].join(",")+")";
    for(let i=1;i<stops.length;i++){
      const [upperValue,upperColor]=stops[i];
      const [lowerValue,lowerColor]=stops[i-1];
      if(v<=upperValue){
        const t=(v-lowerValue)/(upperValue-lowerValue);
        const rgb=lowerColor.map((channel,index)=>Math.round(channel+(upperColor[index]-channel)*t));
        return "rgb("+rgb.join(",")+")";
      }
    }
  }
  let min,max,hueStart,hueEnd;
  if(field==="t2m"){
    min=-10;max=35;hueStart=220;hueEnd=5;
  }else if(field==="rh2m"){
    min=0;max=100;hueStart=28;hueEnd=210;
  }else return "";
  const t=Math.max(0,Math.min(1,(v-min)/(max-min)));
  const hue=hueStart+(hueEnd-hueStart)*t;
  return "hsl("+hue.toFixed(1)+" 78% 72%)";
}
function meteoptTableDisplay(value,digits=1) {
  return value===null ? "—" : Number(value).toLocaleString("en-GB",{
    minimumFractionDigits:digits,maximumFractionDigits:digits
  });
}
function meteoptTableValue(value,field,digits=1,snowSetup=false,noPrecipitation=false) {
  if(value===null)return '<span class="meteopt-value">—</span>';
  const snowSetupField=field==="t850"||field==="wetbulb"||field==="snowln";
  const noPrecipField=field==="wetbulb"||field==="snowln";
  const textColor=noPrecipitation&&noPrecipField
    ? "rgb(156,163,175)"
    : (snowSetup&&snowSetupField
      ? "rgb(168,85,247)"
      : (field==="snowln"?snowlnTextColor(value):metricTextColor(field,value)));
  return '<span class="meteopt-value" style="color:'+textColor+'">'+meteoptTableDisplay(value,digits)+'</span>';
}
function meteoptWindValue(speed,direction,digits=0) {
  if(speed===null)return '<span class="meteopt-value">—</span>';
  const textColor=metricTextColor("wind",speed);
  const rawBearing=direction===null?NaN:Number(direction);
  const bearing=Number.isFinite(rawBearing)?((rawBearing%360)+360)%360:null;
  const travel=bearing===null?null:(bearing+180)%360;
  const arrow=travel===null?"":'<span class="meteopt-wind-arrow" style="--wind-angle:'+travel+'deg" title="Rüzgârın gidiş yönü '+Math.round(travel)+'°" aria-label="Rüzgârın gidiş yönü '+Math.round(travel)+'°">↑</span>';
  return '<span class="meteopt-value meteopt-wind-value" style="color:'+textColor+'">'+meteoptTableDisplay(speed,digits)+arrow+'</span>';
}
function meteoptTableDateLabel(point,runId,step) {
  // Table convention: UTC run + forecast lead is displayed directly as TSİ.
  // Thus 12Z F003 = 15:00 TSİ, not 18:00.
  let date=null;
  const utcMs=Date.parse(point&&point.valid_time_utc||"");
  if(Number.isFinite(utcMs))date=new Date(utcMs);
  if(!date){
    const local=String(point&&point.valid_time_istanbul||"").match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2})/);
    if(local){
      const p=local.slice(1).map(Number);
      const localClock=new Date(Date.UTC(p[0],p[1]-1,p[2],p[3],p[4]));
      if(localClock.getUTCFullYear()===p[0]&&localClock.getUTCMonth()===p[1]-1&&
          localClock.getUTCDate()===p[2]&&localClock.getUTCHours()===p[3]&&localClock.getUTCMinutes()===p[4])
        date=new Date(localClock.getTime()-3*3600000);
    }
  }
  if(!date){
    const runMs=Date.parse(runId||""),lead=Number(step);
    if(!Number.isFinite(runMs)||!Number.isFinite(lead))return "—";
    date=new Date(runMs+lead*3600000);
  }
  const datePart=new Intl.DateTimeFormat("en-GB",{
    timeZone:"UTC",weekday:"short",day:"numeric",month:"short"
  }).format(date);
  const hour=new Intl.DateTimeFormat("en-GB",{
    timeZone:"UTC",hour:"2-digit",hourCycle:"h23"
  }).format(date);
  return datePart+" "+hour+" TSİ";
}
function renderF180(d) {
  if($("meteopt-table-model-buttons"))return;
  const points=Array.isArray(d&&d.forecast_6_hourly)?d.forecast_6_hourly:[];
  const pts=points.filter(point=>{
    const step=Number(point&&point.forecast_hour);
    return Number.isFinite(step)&&step>0&&step<=180&&step%3===0;
  }).sort((a,b)=>Number(a.forecast_hour)-Number(b.forecast_hour));
  const body=$("meteopt-table-body");
  if(!body)return;
  if(!pts.length){
    body.innerHTML='<tr><td colspan="10" class="meteopt-table-empty">Bu GFS çıktısında tablo satırı bulunamadı.</td></tr>';
    $("meteopt-table-status").textContent="Tahmin adımı bulunamadı";
    return;
  }
  const rows=pts.map(point=>{
    const step=Number(point.forecast_hour);
    const temp2=num(point.temperature_2m_c);
    const precip=num(point.precipitation_6h_mm);
    const wind10=num(point.wind_speed_10m_kmh);
    const wind10Direction=num(point.wind_direction_10m_deg);
    const temp850=num(point.temperature_850hpa_c);
    const wind850=num(point.wind_speed_850hpa_kmh);
    const wind850Direction=num(point.wind_direction_850hpa_deg);
    const rh2m=num(point.humidity_2m_percent);
    const snowln=num(point.snowln);
    const wetBulbValue=wetBulb(temp2,rh2m);
    const snowSetup=isSnowSetup(temp850,wetBulbValue,snowln);
    const noPrecipitation=precip!==null&&Number(precip.toFixed(1))===0;
    const values=[
      meteoptTableValue(temp2,"t2m"),
      meteoptTableValue(precip,"precip"),
      meteoptWindValue(wind10,wind10Direction,0),
      meteoptTableValue(temp850,"t850",1,snowSetup),
      meteoptWindValue(wind850,wind850Direction,0),
      meteoptTableValue(rh2m,"rh2m",0),
      meteoptTableValue(wetBulbValue,"wetbulb",1,snowSetup,noPrecipitation),
      meteoptTableValue(snowln,"snowln",0,snowSetup,noPrecipitation)
    ];
    return '<tr><td>'+step+'</td><td>'+meteoptTableDateLabel(point,d.run_id_utc,step)+'</td>'+
      values.map(value=>'<td>'+value+'</td>').join("")+'</tr>';
  });
  body.innerHTML=rows.join("");
  const run=d.run_id_utc?new Date(d.run_id_utc):null;
  $("meteopt-table-run").textContent=run&&Number.isFinite(run.getTime())
    ? "Run: "+new Intl.DateTimeFormat("en-GB",{
        timeZone:"UTC",weekday:"short",day:"numeric",month:"short",year:"numeric",
        hour:"2-digit",hourCycle:"h23"
      }).format(run)+"Z"
    : "GFS döngüsü";
  $("meteopt-table-updated").textContent=d.published_at_utc
    ? "Yayın: "+new Intl.DateTimeFormat("tr-TR",{
        timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"
      }).format(new Date(d.published_at_utc))+" TSİ"
    : "Yayın zamanı bilinmiyor";
  const stepIntervals=Array.from(new Set(pts.slice(1)
    .map((point,index)=>Number(point.forecast_hour)-Number(pts[index].forecast_hour))
    .filter(interval=>Number.isFinite(interval)&&interval>0))).sort((a,b)=>a-b);
  const cadenceLabel=stepIntervals.length
    ? stepIntervals.map(interval=>interval+" saat").join("/")
    : "model";
  const horizon=pts.reduce((max,point)=>Math.max(max,Number(point.forecast_hour)||0),0);
  const invalidSteps=pts.filter(point=>![
    point.temperature_2m_c,point.precipitation_6h_mm,
    point.wind_speed_10m_kmh,point.temperature_850hpa_c
  ].some(value=>num(value)!==null)).map(point=>Number(point.forecast_hour));
  const qualityNote=invalidSteps.length
    ? " · "+invalidSteps.length+" geçersiz adım: F"+invalidSteps.join(", F")
    : "";
  const complete=(d.f180&&d.f180.available===true)||horizon>=180;
  $("meteopt-table-status").textContent=complete
    ? pts.length+" adım · "+cadenceLabel+" aralıklı · 180. saate kadar"+qualityNote
    : "Yeni çıktı yükleniyor, şu an "+horizon+". saate kadar"+qualityNote;
}

// "Son 24 saat" grafikleri: anasayfadakiyle aynı çizim (ekran genişliğinde, 10 dk ortalama,
// aynı saat ekseni, aynı rozet ve ipucu davranışı). Veri Köy'ün kendi Çanakçı MGM arşivinden gelir.
const stationReading=value=>value===null||value===undefined||value===""?NaN:Number(value);
const stationNumeric=value=>typeof value==="number"&&Number.isFinite(value);
const chartDateTimeTR=value=>{
 const date=new Date(value);
 const dayMonth=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit"}).format(date);
 const clock=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
 return dayMonth+" "+clock;
};
let activeTouchChartTooltip=null;
let activeTouchChartTooltipTimer=null;
function clearScheduledTouchChartTooltip(hideFn){
 if(activeTouchChartTooltip!==hideFn)return;
 if(activeTouchChartTooltipTimer!==null)window.clearTimeout(activeTouchChartTooltipTimer);
 activeTouchChartTooltipTimer=null;
 activeTouchChartTooltip=null;
}
function dismissActiveTouchChartTooltip(){
 const hide=activeTouchChartTooltip;
 if(activeTouchChartTooltipTimer!==null)window.clearTimeout(activeTouchChartTooltipTimer);
 activeTouchChartTooltipTimer=null;
 activeTouchChartTooltip=null;
 if(hide)hide();
}
function scheduleTouchChartTooltipDismiss(hideFn){
 if(activeTouchChartTooltip&&activeTouchChartTooltip!==hideFn){
  const previous=activeTouchChartTooltip;
  if(activeTouchChartTooltipTimer!==null)window.clearTimeout(activeTouchChartTooltipTimer);
  activeTouchChartTooltipTimer=null;
  activeTouchChartTooltip=null;
  previous();
 }
 if(activeTouchChartTooltipTimer!==null)window.clearTimeout(activeTouchChartTooltipTimer);
 activeTouchChartTooltip=hideFn;
 activeTouchChartTooltipTimer=window.setTimeout(dismissActiveTouchChartTooltip,2800);
}
document.addEventListener("pointerdown",event=>{
 if(event.pointerType==="touch"&&!event.target.closest(".chart-hit-area,.station-chart-hit-area"))dismissActiveTouchChartTooltip();
},{passive:true});
window.addEventListener("scroll",dismissActiveTouchChartTooltip,{passive:true});
function attachStationHistoryTooltip(holder,svg,coords,width,height,top,bottom,color){
 if(!coords.length||typeof document==="undefined")return;
 const tip=document.createElement("div");
 tip.className="station-history-tooltip";tip.hidden=true;tip.setAttribute("role","tooltip");
 document.body.appendChild(tip);
 const ns="http://www.w3.org/2000/svg",line=document.createElementNS(ns,"line"),dot=document.createElementNS(ns,"circle"),hit=document.createElementNS(ns,"rect");
 line.setAttribute("y1",String(top));line.setAttribute("y2",String(height-bottom));line.setAttribute("stroke","#e8fbf7");line.setAttribute("stroke-width","1");line.setAttribute("stroke-dasharray","3 4");line.setAttribute("visibility","hidden");
 dot.setAttribute("r","5");dot.setAttribute("fill",color);dot.setAttribute("stroke","#f4ffff");dot.setAttribute("stroke-width","2");dot.setAttribute("visibility","hidden");
 // Son ölçüm saat sınırının (chartEnd) sağında çizilir; dokunma alanı onu da kapsasın.
 const xs=coords.map(p=>p.x).filter(Number.isFinite);const hitLeft=Math.max(0,Math.min(42,Math.min(...xs)-10)),hitRight=Math.min(width,Math.max(width-12,Math.max(...xs)+10));hit.setAttribute("class","station-chart-hit-area");hit.setAttribute("x",String(hitLeft));hit.setAttribute("y",String(top));hit.setAttribute("width",String(hitRight-hitLeft));hit.setAttribute("height",String(height-top-bottom));hit.setAttribute("fill","transparent");hit.setAttribute("tabindex","0");hit.setAttribute("aria-label","Grafikte zaman seçerek ölçüm ayrıntılarını görüntüleyin");hit.style.cursor="crosshair";hit.style.touchAction="pan-y";hit.style.webkitTapHighlightColor="transparent";
 svg.append(line,dot,hit);
 const hide=()=>{
  clearScheduledTouchChartTooltip(hide);
  tip.hidden=true;line.setAttribute("visibility","hidden");dot.setAttribute("visibility","hidden");
 };
 const positionAboveTouch=e=>{
  const tw=tip.offsetWidth,th=tip.offsetHeight,margin=8,gap=14;
  const left=Math.max(margin,Math.min(window.innerWidth-tw-margin,e.clientX-tw/2));
  const topPx=e.clientY-th-gap;
  tip.style.position="fixed";
  tip.style.zIndex="2147483647";
  tip.style.pointerEvents="none";
  tip.style.left=Math.round(left)+"px";
  tip.style.top=Math.round(Math.max(margin,topPx))+"px";
 };
 const show=(p,e)=>{
  line.setAttribute("x1",String(p.x));line.setAttribute("x2",String(p.x));dot.setAttribute("cx",String(p.x));dot.setAttribute("cy",String(p.y));line.setAttribute("visibility","visible");dot.setAttribute("visibility","visible");
  tip.innerHTML='<div class="station-history-tooltip-time">'+esc(chartDateTimeTR(p.time)+" TSİ")+'</div><div class="station-history-tooltip-value">'+esc(p.valueLabel)+'</div>'+(p.detail?'<div class="station-history-tooltip-detail">'+esc(p.detail)+'</div>':"");
  tip.hidden=false;
  positionAboveTouch(e);
 };
 const nearest=e=>{const r=svg.getBoundingClientRect();if(!r.width)return;const x=(e.clientX-r.left)*width/r.width;let p=coords[0];for(const q of coords)if(Math.abs(q.x-x)<Math.abs(p.x-x))p=q;show(p,e);};
 const handleTouch=e=>{
  if(!e||!e.clientX&&!e.clientY)return;
  nearest(e);
  scheduleTouchChartTooltipDismiss(hide);
 };
 hit.addEventListener("pointermove",e=>{
  if(e.pointerType==="touch"){handleTouch(e);return;}
  nearest(e);
 });
 hit.addEventListener("pointerrawupdate",e=>{if(e.pointerType==="touch")handleTouch(e);});
 hit.addEventListener("touchmove",e=>{
  if(!e.touches[0])return;
  e.preventDefault();
  handleTouch({clientX:e.touches[0].clientX,clientY:e.touches[0].clientY});
 },{passive:false});
 hit.addEventListener("pointerdown",e=>{
  if(e.pointerType==="touch"||e.pointerType==="pen"){
   e.preventDefault();
   try{hit.setPointerCapture(e.pointerId);}catch(_){}
  }
  nearest(e);
  if(e.pointerType==="touch")scheduleTouchChartTooltipDismiss(hide);
 });
 hit.addEventListener("pointerup",e=>{if(e.pointerType==="touch")scheduleTouchChartTooltipDismiss(hide);});
 hit.addEventListener("pointerleave",e=>{if(e.pointerType!=="touch")hide();});
 hit.addEventListener("pointercancel",hide);
 hit.addEventListener("keydown",e=>{if(!["ArrowLeft","ArrowRight"].includes(e.key))return;e.preventDefault();let i=coords.findIndex(p=>p.x===Number(dot.getAttribute("cx")));if(i<0)i=0;i=Math.max(0,Math.min(coords.length-1,i+(e.key==="ArrowRight"?1:-1)));show(coords[i],{clientX:window.innerWidth/2,clientY:Math.max(80,window.innerHeight/2)});});
}
// Grafikler kutularının piksel boyutunda çizilir; yazılar küçülmesin diye saat etiketleri sığdığı kadar seyreltilir.
function stationChartBox(holder){
 const width=Math.round(holder&&holder.clientWidth||0),height=Math.round(holder&&holder.clientHeight||0);
 const fits=width>=200&&height>=80;
 if(holder&&holder.dataset)holder.dataset.drawnWidth=String(fits?width:0);
 return fits?{width,height}:{width:560,height:200};
}
function stationHourLabelTimes(start,chartEnd,plotWidth){
 const step=[2,3,4,6,8,12].find(hours=>(24/hours+1)*36<=plotWidth+36)||12;
 const times=[];
 for(let t=start;t<=chartEnd;t+=step*3600000)times.push(t);
 return times;
}
function renderStationTemperatureTrend(samples,stationName){
 const holder=$("station-temperature-trend"),meta=$("station-trend-meta");if(!holder)return;
 const now=Date.now(),windowMs=86400000,bucketMs=600000;
 // Sıcaklık ve yağış grafiği aynı saat sınırlarını kullanır.
 const chartEnd=Math.floor(now/3600000)*3600000,start=chartEnd-windowMs;
 const valid=(Array.isArray(samples)?samples:[]).map(s=>({time:Date.parse(s.observed_at_utc||s.logged_at_utc||s.fetched_at_utc||""),temperature:stationReading(s.temperature_2m_c)})).filter(s=>Number.isFinite(s.time)&&Number.isFinite(s.temperature)&&s.time>=start&&s.time<=now).sort((x,y)=>x.time-y.time);
 const bins=[];for(let t=start;t<now;t+=bucketMs)bins.push({start:t,values:[]});
 valid.forEach(s=>{const i=Math.floor((s.time-start)/bucketMs);if(i>=0&&i<bins.length)bins[i].values.push(s.temperature);});
 const data=bins.map((bin,index)=>({index,start:bin.start,count:bin.values.length,min:bin.values.length?Math.min(...bin.values):null,max:bin.values.length?Math.max(...bin.values):null,mean:bin.values.length?bin.values.reduce((a,v)=>a+v,0)/bin.values.length:null})).filter(x=>x.count);
 const coverage=valid.length?Math.min(24,Math.max(0,(now-valid[0].time)/3600000)):0;
 if(meta)meta.textContent=stationName+" · "+valid.length+" kayıt · "+(coverage>=23.9?"24 saat arşiv kapsamı":"arşiv kapsamı "+fmt(coverage,1)+" saat")+" · 10 dk ortalama / min–maks";
 const tempRangeBadge=$("station-temp-range-badge");
 if(!data.length){
  if(tempRangeBadge){tempRangeBadge.hidden=true;tempRangeBadge.textContent="";}
  holder.innerHTML='<div class="station-trend-empty">İlk sıcaklık kaydı bekleniyor. '+esc(stationName)+' ölçümleri geldikçe grafik dolacak.</div>';return;
 }
 const maxSample=valid.reduce((best,s)=>!best||s.temperature>best.temperature?s:best,null);
 const minSample=valid.reduce((best,s)=>!best||s.temperature<best.temperature?s:best,null);
 if(tempRangeBadge&&maxSample&&minSample){tempRangeBadge.hidden=false;tempRangeBadge.textContent="24 saatte min "+fmt(minSample.temperature,1)+" °C · max "+fmt(maxSample.temperature,1)+" °C";}
 const vals=valid.map(s=>s.temperature);let low=Math.floor(Math.min(...vals)-.5),high=Math.ceil(Math.max(...vals)+.5);if(high-low<2){low-=.5;high+=.5;}
 const box=stationChartBox(holder);
 const width=box.width,height=box.height,left=40,right=12,top=12,bottom=24,pw=width-left-right,ph=height-top-bottom;
 const xt=t=>left+(t-start)/windowMs*pw,yv=v=>top+(high-v)/(high-low)*ph,xb=p=>xt(p.start+bucketMs/2);
 const ticks=[];const tickStep=Math.max(1,Math.ceil((high-low)/Math.max(2,Math.floor(ph/18))));for(let v=Math.ceil(low);v<=Math.floor(high);v+=tickStep)ticks.push(v);
 const grid=ticks.map(v=>'<line x1="'+left+'" y1="'+yv(v)+'" x2="'+(width-right)+'" y2="'+yv(v)+'" stroke="rgba(190,218,228,.17)" stroke-dasharray="3 5"/><text x="'+(left-9)+'" y="'+(yv(v)+3.5)+'" fill="#a8bfca" font-size="10" text-anchor="end">'+esc(fmt(v,1))+'</text>').join("");
 const vgrid=bins.map((p,i)=>i%12? "":'<line x1="'+xt(p.start)+'" y1="'+top+'" x2="'+xt(p.start)+'" y2="'+(height-bottom)+'" stroke="rgba(190,218,228,.13)" stroke-dasharray="2 5"/>').join("");
 const groups=[];data.forEach(p=>{const g=groups[groups.length-1];if(!g||p.index!==g[g.length-1].index+1)groups.push([p]);else g.push(p);});
 const line=groups.map(g=>g.map((p,i)=>(i?"L":"M")+xb(p).toFixed(1)+" "+yv(p.mean).toFixed(1)).join(" ")).join(" ");
 const area=groups.filter(g=>g.length>1).map(g=>g.map((p,i)=>(i?"L":"M")+xb(p).toFixed(1)+" "+yv(p.mean).toFixed(1)).join(" ")+" L "+xb(g[g.length-1])+" "+(height-bottom)+" L "+xb(g[0])+" "+(height-bottom)+" Z").join(" ");
 const ranges=data.map(p=>{const x=xb(p),y1=yv(p.max),y2=yv(p.min),c=4.5;return '<path d="M'+x+' '+y1+'V'+y2+' M'+(x-c)+' '+y1+'h'+(2*c)+' M'+(x-c)+' '+y2+'h'+(2*c)+'" stroke="rgba(125,211,215,.78)" stroke-width="1.7" fill="none"/>';}).join("");
 const labels=stationHourLabelTimes(start,chartEnd,pw).map(t=>{
  const label=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(t));
  return '<text x="'+xt(t)+'" y="'+(height-7)+'" fill="#a8bfca" font-size="10" text-anchor="middle">'+label+'</text>';
 }).join("");
 const last=data[data.length-1],lx=xb(last),ly=yv(last.mean);
 // Kayıt olmayan aralıklar: gerçek veri gibi çizmek yerine kesikli köprü + açıklama.
 const gapPath=groups.slice(1).map((g,i)=>{const p=groups[i][groups[i].length-1],q=g[0],mins=Math.round((q.start-p.start)/60000)-10;return '<path d="M'+xb(p).toFixed(1)+' '+yv(p.mean).toFixed(1)+' L'+xb(q).toFixed(1)+' '+yv(q.mean).toFixed(1)+'" fill="none" stroke="rgba(142,219,210,.45)" stroke-width="1.6" stroke-dasharray="2 6" stroke-linecap="round"><title>Bu aralıkta ('+mins+' dk) kayıt yok</title></path>';}).join("");
 holder.innerHTML='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+esc(stationName)+' son 24 saat sıcaklık geçmişi; 10 dakikalık ortalama, minimum ve maksimum"><defs><linearGradient id="station-trend-area" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#8edbd2" stop-opacity=".22"/><stop offset="100%" stop-color="#8edbd2" stop-opacity=".015"/></linearGradient></defs>'+vgrid+grid+'<path d="'+area+'" fill="url(#station-trend-area)"/>'+ranges+gapPath+'<path d="'+line+'" fill="none" stroke="#8edbd2" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="'+lx+'" cy="'+ly+'" r="6" fill="#f1fff9" stroke="#a4e7d5" stroke-width="1.5"/>'+labels+'</svg>';
 if(meta)meta.textContent=stationName+" · "+valid.length+" kayıt · son ölçüm "+fmt(valid[valid.length-1].temperature,1)+" °C · 10 dk ortalama / min–maks";
 const svg=holder.querySelector("svg");
 attachStationHistoryTooltip(holder,svg,data.map(p=>({x:xb(p),y:yv(p.mean),time:p.start+bucketMs/2,valueLabel:fmt(p.mean,1)+" °C ortalama",detail:"10 dk · Min "+fmt(p.min,1)+" °C · Maks "+fmt(p.max,1)+" °C · "+p.count+" kontrol"})),width,height,top,bottom,"#7dd3d7");
}
function renderStationRainTrend(samples,stationName,currentObservation){
 const holder=$("station-rain-trend"),meta=$("station-rain-meta");if(!holder)return;
 const title=$("station-rain-title"),caption=$("station-rain-caption");
 if(title)title.textContent="Yağış";
 if(caption)caption.textContent="mm · kayan 1 saatlik toplam";
 const now=Date.now(),windowMs=86400000,hourMs=3600000;
 // Sıcaklık grafiğiyle aynı eksen: tam saat sınırları, içinde bulunulan saat sağ kenarda geçici nokta.
 const chartEnd=Math.floor(now/hourMs)*hourMs,start=chartEnd-windowMs;
 const rows=Array.isArray(samples)?samples.slice():[];
 if(currentObservation&&stationNumeric(currentObservation.precipitation_1h_mm)){
  rows.push({observed_at_utc:currentObservation.observed_at_utc||currentObservation.fetched_at_utc,precipitation_1h_mm:currentObservation.precipitation_1h_mm});
 }
 // MGM precipitation_1h_mm kayan bir saatlik toplamdır; her saat dilimine son ölçüm alınır.
 const rawByTime=new Map();
 rows.forEach(sample=>{
  const time=Date.parse(sample.observed_at_utc||sample.logged_at_utc||"");
  const mm=sample.precipitation_1h_mm==null?NaN:Number(sample.precipitation_1h_mm);
  if(Number.isFinite(time)&&time>=start&&time<=now&&Number.isFinite(mm)&&mm>=0)rawByTime.set(time,{time,mm});
 });
 const hourlyPoints=new Map();
 [...rawByTime.values()].sort((a,b)=>a.time-b.time).forEach(point=>{
  const slot=Math.floor(point.time/hourMs);
  const previous=hourlyPoints.get(slot);
  if(!previous||point.time>previous.time)hourlyPoints.set(slot,point);
 });
 const points=[...hourlyPoints.values()].sort((a,b)=>a.time-b.time);
 const rainRangeBadge=$("station-rain-range-badge");
 if(!points.length){
  if(rainRangeBadge){rainRangeBadge.hidden=true;rainRangeBadge.textContent="";}
  holder.innerHTML='<div class="station-trend-empty">MGM saatlik yağış arşivi henüz oluşuyor. İlk ölçüm geldiğinde grafik otomatik başlayacak.</div>';
  if(meta)meta.textContent=stationName+" · MGM · saatlik arşiv oluşturuluyor";
  return;
 }
 const box=stationChartBox(holder);
 const width=box.width,height=box.height,left=40,right=12,top=12,bottom=24,pw=width-left-right,ph=height-top-bottom;
 const lo=0,hi=Math.max(1,Math.ceil(Math.max(...points.map(point=>point.mm))+1));
 const x=t=>left+(t-start)/windowMs*pw,y=v=>top+(hi-v)*ph/(hi-lo);
 const grid=[0,1,2,3,4].map(j=>{const v=lo+(hi-lo)*j/4,yy=y(v);return '<line x1="'+left+'" y1="'+yy+'" x2="'+(width-right)+'" y2="'+yy+'" stroke="rgba(190,218,228,.17)" stroke-dasharray="3 5"/><text x="'+(left-9)+'" y="'+(yy+3.5)+'" fill="#a8bfca" font-size="10" text-anchor="end">'+esc(fmt(v,1))+'</text>';}).join("");
 const labels=stationHourLabelTimes(start,chartEnd,pw).map(t=>{
  const label=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(t));
  return '<text x="'+x(t)+'" y="'+(height-7)+'" fill="#a8bfca" font-size="10" text-anchor="middle">'+label+'</text>';
 }).join("");
 const groups=[];
 points.forEach(point=>{
  const group=groups[groups.length-1];
  if(!group||point.time-group[group.length-1].time>90*60000)groups.push([point]);
  else group.push(point);
 });
 const path=g=>g.map((point,index)=>(index?"L":"M")+x(point.time).toFixed(1)+" "+y(point.mm).toFixed(1)).join(" ");
 const line=groups.map(path).join(" ");
 const area=groups.filter(g=>g.length>1).map(g=>path(g)+" L "+x(g[g.length-1].time).toFixed(1)+" "+(height-bottom)+" L "+x(g[0].time).toFixed(1)+" "+(height-bottom)+" Z").join(" ");
 const gapLine=groups.slice(1).map((g,i)=>{const a=groups[i][groups[i].length-1],b=g[0];return "M"+x(a.time).toFixed(1)+" "+y(a.mm).toFixed(1)+" L"+x(b.time).toFixed(1)+" "+y(b.mm).toFixed(1);}).join(" ");
 const gap=gapLine?'<path d="'+gapLine+'" fill="none" stroke="rgba(142,219,210,.38)" stroke-width="1.6" stroke-dasharray="2 6" stroke-linecap="round"><title>Bu aralıkta arşiv verisi yok</title></path>':"";
 const singles=groups.filter(g=>g.length===1).map(g=>'<circle cx="'+x(g[0].time).toFixed(1)+'" cy="'+y(g[0].mm).toFixed(1)+'" r="3" fill="#8edbd2"/>').join("");
 const last=points[points.length-1];
 const targets=points.map(point=>{
  const provisional=((Math.floor(point.time/hourMs)+1)*hourMs>now);
  return '<circle cx="'+x(point.time).toFixed(1)+'" cy="'+y(point.mm).toFixed(1)+'" r="6" fill="transparent"><title>'+esc(chartDateTimeTR(point.time))+' · son 1 saatte '+fmt(point.mm,1)+' mm'+(provisional?' (saat dolmadı, artabilir)':'')+'</title></circle>';
 }).join("");
 const lastDot='<circle cx="'+x(last.time).toFixed(1)+'" cy="'+y(last.mm).toFixed(1)+'" r="6" fill="#f1fff9" stroke="#a4e7d5" stroke-width="1.5"/>';
 holder.innerHTML='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+esc(stationName)+' son 24 saatteki saatlik kayan yağış toplamı; her saatten bir ölçüm">'+grid+gap+'<path d="'+area+'" fill="rgba(125,211,215,.10)" stroke="none"/><path d="'+line+'" fill="none" stroke="#8edbd2" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'+singles+lastDot+targets+labels+'</svg>';
 const completedPoints=points.filter(point=>((Math.floor(point.time/hourMs)+1)*hourMs<=now));
 const latest=completedPoints.length?completedPoints[completedPoints.length-1]:points[points.length-1];
 if(rainRangeBadge){
  const peak=points.reduce((best,p)=>!best||p.mm>best.mm?p:best,null);
  // Arşiv 24 saatten kısaysa gerçek süreyi yaz.
  const spanHours=(points[points.length-1].time-points[0].time)/3600000;
  const spanLabel=spanHours>=22.9?"24 saatte max":spanHours<1?"Arşivde max":"Arşivdeki "+fmt(spanHours,0)+" saatte max";
  if(peak){rainRangeBadge.hidden=false;rainRangeBadge.textContent=spanLabel+" "+fmt(peak.mm,1)+" mm / 1 sa";}
  else{rainRangeBadge.hidden=true;rainRangeBadge.textContent="";}
 }
 const latestIsProvisional=((Math.floor(latest.time/hourMs)+1)*hourMs>now);
 const coverageHours=Math.max(0,(latest.time-points[0].time)/3600000);
 const coverageNote=coverageHours<22.9?" · arşiv "+fmt(coverageHours,1)+" saattir birikiyor":" · 24 saatlik arşiv";
 if(meta)meta.textContent=stationName+" · MGM · "+"son 1 saatte "+fmt(latest.mm,1)+" mm"+(latestIsProvisional?" (saat dolmadı, artabilir)":"")+coverageNote;
 attachStationHistoryTooltip(holder,holder.querySelector("svg"),points.map(point=>{
  const provisional=((Math.floor(point.time/hourMs)+1)*hourMs>now);
  return {x:x(point.time),y:y(point.mm),time:point.time,valueLabel:"Son 1 saatte "+fmt(point.mm,1)+" mm",detail:provisional?"Saat dolmadı, değer artabilir":chartDateTimeTR(point.time)};
 }),width,height,top,bottom,"#8edbd2");
}
let lastStationHistoryDocs=null;
function renderStationHistory(doc,rainDoc){
 lastStationHistoryDocs={doc,rainDoc};
 const isHome=stationMode==="home";
 const samples=Array.isArray(doc && doc.samples)?doc.samples:[];
 const rainSamples=Array.isArray(rainDoc && rainDoc.samples)?rainDoc.samples:samples;
 const stationLabel=isHome?"Köy Ev · 363 m":"Çanakçı · MGM";
 $("history-source-note").textContent=isHome?"Sıcaklık ve yağış: Çanakçı MGM gerçek ölçümlerinden +217 m rakım düzeltmesiyle türetilmiş Köy Ev sanal istasyonu.":"Sıcaklık: MGM Çanakçı gözlem geçmişi. Yağış: bağımsız 72 saatlik MGM yağış arşivi.";
 renderStationTemperatureTrend(samples,stationLabel);
 renderStationRainTrend(rainSamples,stationLabel,window.__koyMgmObservation);
}
// Grafik kutusunun genişliği değişirse (pencere, telefon döndürme, kartın görünür olması) yeniden çiz.
(function watchStationChartSize(){
 let timer=0;
 const check=()=>{
  const holder=$("station-temperature-trend");
  if(!holder||!holder.querySelector("svg")||!lastStationHistoryDocs)return;
  const width=holder.clientWidth,drawn=Number(holder.dataset.drawnWidth||0);
  if(width&&Math.abs(width-drawn)>8)renderStationHistory(lastStationHistoryDocs.doc,lastStationHistoryDocs.rainDoc);
 };
 const schedule=()=>{clearTimeout(timer);timer=setTimeout(check,150);};
 const holder=$("station-temperature-trend");
 if(holder&&typeof ResizeObserver==="function")new ResizeObserver(schedule).observe(holder);
 window.addEventListener("resize",schedule);
})();
function gfsRunLabel(run){
 const date=new Date(run && run.run_id_utc||"");
 if(!Number.isFinite(date.getTime()))return "GFS döngüsü";
 const utcHour=String(date.getUTCHours()).padStart(2,"0")+"Z";
 return ts(date.toISOString())+" · "+utcHour;
}
function renderRunLegend(source){
 const host=$("next-72h-legend");
 if(!host)return;
 if(!source.length){
  host.innerHTML='<span class="next-72h-legend-loading">GFS döngü bilgisi bekleniyor…</span>';
  return;
 }
 host.innerHTML=source.slice(0,4).map((run,index)=>{
  const latest=index===0,color=COLORS[index%COLORS.length];
  return '<span class="next-72h-legend-item'+(latest?' is-latest':'')+'" role="listitem"><i class="next-72h-legend-line" style="--run-color:'+color+'" aria-hidden="true"></i><span>'+esc(gfsRunLabel(run))+'</span>'+(latest?'<b class="next-72h-legend-tag">EN GÜNCEL</b>':'')+'</span>';
 }).join("");
}
function renderRuns(d,f180){
 const historyRuns=(Array.isArray(d && d.runs)?d.runs:[])
  .filter(run=>run&&Array.isArray(run.forecast_6_hourly)&&run.forecast_source==="meteopt")
  .sort((a,b)=>Date.parse(b.run_id_utc||"")-Date.parse(a.run_id_utc||""))
  .slice(0,4);
 const tableRun=f180&&Array.isArray(f180.forecast_6_hourly)&&f180.forecast_source==="meteopt"?f180:null;
 // The latest F180-ready series is the exact same object used by renderF180() for the MeteoPT table.
 // Older lines come from the archived MeteoPT comparison bundle.
 const source=tableRun
  ? [tableRun,...historyRuns.filter(run=>run.run_id_utc!==tableRun.run_id_utc)].slice(0,4)
  : historyRuns;
 // The chart and table must share the exact same newest F180 payload.
 // Older comparison cycles may come from the archive, but the newest cycle
 // is always the canonical live payload returned by /api/comparison.
 const runs=source;
 const svgContainer=$("koy-gfs-comparison-container");
 if(svgContainer){
  const svgRuns=runs.slice(0,4);
  if(svgRuns.length<4){
   svgContainer.dataset.svgSrc="";
   svgContainer.innerHTML='<div class="gfs-chart-loading">Dört tam Köy GFS döngüsü karşılaştırma için bekleniyor ('+svgRuns.length+'/4).</div>';
  }else{
   const latestSvgRun=svgRuns[0];
   const runDate=new Date(latestSvgRun.run_id_utc);
   const runStamp=runDate.getUTCFullYear()+String(runDate.getUTCMonth()+1).padStart(2,"0")+String(runDate.getUTCDate()).padStart(2,"0")+"T"+String(runDate.getUTCHours()).padStart(2,"0")+"Z";
   const version=encodeURIComponent((d && d.updated_at_utc||latestSvgRun.published_at_utc||latestSvgRun.run_id_utc)+"|koy-homepage-identical-v10-f180-180h");
   // Use the canonical D1 publication asset from the Köy GFS Worker.
   // This bypasses the legacy static /koy-data/gfs/media archive.
   // Köy comparison SVG is generated and served canonically by the dedicated
   // Köy GFS Worker. Use its stable comparison endpoint instead of constructing
   // a publication-asset key in the browser; the Worker resolves the latest
   // four-run D1 asset and can rebuild it when necessary.
   const publicationApi="https://gfs-watch-koy-gfs.muhsin-ulusoy.workers.dev";
   const svgPath=publicationApi+"/api/comparison.svg";
   const svgUrl=svgPath+"?v="+encodeURIComponent(version+"-d1-svg-v10-f180-180h-"+Date.now());
   if(svgContainer.dataset.svgSrc!==svgUrl){
    svgContainer.dataset.svgSrc=svgUrl;
    svgContainer.innerHTML="";
    const chart=document.createElement("div");
    chart.className="gfs-interactive-chart";
    chart.dataset.svgSrc=svgUrl;
    chart.dataset.chartLabel="Köy GFS · Giresun / Çanakçı dört panelli etkileşimli valid-time karşılaştırması";
    const loading=document.createElement("div");
    loading.className="gfs-chart-loading";
    loading.textContent="Köy GFS etkileşimli SVG raporu yükleniyor…";
    chart.appendChild(loading);
    svgContainer.appendChild(chart);
    if(typeof loadInteractiveGfsCharts==="function")loadInteractiveGfsCharts(svgContainer);
   }
  }
 }
 renderRunLegend(source);
}
async function renderKoyAifsFourCycle(force=false){
 const host=$("koy-aifs-comparison-container");
 if(!host||aifsComparisonBusy)return;
 if(!force&&Date.now()-aifsComparisonLastAt<5*60*1000)return;
 aifsComparisonBusy=true;
 aifsComparisonLastAt=Date.now();
 const status=$("koy-aifs-comparison-status");
 const expectedLat=KOY_LATITUDE,expectedLon=KOY_LONGITUDE;
 let configured=String(window.ISTANBUL_GFS_API_BASE||window.GFS_WATCH_API_BASE||window.location.origin);
 while(configured.endsWith("/"))configured=configured.slice(0,-1);
 const bases=[configured,"https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev"]
  .filter((value,index,array)=>value&&array.indexOf(value)===index);
 let lastError=null;
 try{
  for(const base of bases){
   try{
    const response=await fetch(base+"/ai/koy-verification?runs=4&aifs-chart-check="+Date.now(),{cache:"no-store"});
    if(!response.ok)throw Error("HTTP "+response.status);
    const doc=await response.json();
    if(doc.ok!==true)throw Error(doc.error||"AIFS verisi kullanılamıyor");
    // Genel API yanıtlarında Köy koordinatı silinir (null). Varsa ve Köy noktasıyla uyuşmuyorsa
    // (ör. İstanbul verisi) reddedilir.
    const docLat=doc.location?.latitude,docLon=doc.location?.longitude;
    const docHasPoint=docLat!==null&&docLat!==undefined&&docLon!==null&&docLon!==undefined;
    if(!doc.location||(docHasPoint&&(!KOY_POINT||Math.abs(Number(docLat)-expectedLat)>1e-10||Math.abs(Number(docLon)-expectedLon)>1e-10))){
      throw Error("AIFS koordinatı Köy için tanımlanan noktayla eşleşmiyor");
    }
    const runs=(doc.models?.aifs?.runs||[]).slice(-4);
    const ready=runs.filter(run=>Array.isArray(run.forecast_3_hourly)&&
      run.forecast_3_hourly.length===60&&
      Number(run.forecast_3_hourly[0]?.forecast_hour)===3&&
      Number(run.forecast_3_hourly[run.forecast_3_hourly.length-1]?.forecast_hour)===180);
    if(ready.length<4)throw Error("Dört tam AIFS F180 döngüsü bekleniyor ("+ready.length+"/4)");
    const latest=ready[ready.length-1];
    const version=encodeURIComponent((doc.checked_at_utc||latest.run_id_utc)+"|koy-aifs-four-cycle-v1");
    const svgUrl=base+"/ai/comparison.svg?location=koy&v="+version;
    if(host.dataset.svgSrc!==svgUrl||!host.querySelector(".gfs-interactive-chart")){
      host.dataset.svgSrc=svgUrl;
      host.innerHTML="";
      const chart=document.createElement("div");
      chart.className="gfs-interactive-chart";
      chart.dataset.svgSrc=svgUrl;
      chart.dataset.chartLabel="Köy AIFS · Giresun / Çanakçı son dört döngü karşılaştırması";
      const loading=document.createElement("div");
      loading.className="gfs-chart-loading";
      loading.textContent="Köy AIFS dört döngülü etkileşimli grafik yükleniyor…";
      chart.appendChild(loading);
      host.appendChild(chart);
      if(typeof loadInteractiveGfsCharts==="function")loadInteractiveGfsCharts(host);
    }
    if(status)status.textContent="AIFS · 4 tam döngü · en yeni: "+tsRun(latest.run_id_utc);
    return;
   }catch(error){lastError=error;}
  }
  if(status)status.textContent="AIFS kıyası bekleniyor";
  if(!host.querySelector(".gfs-interactive-chart")){
    host.innerHTML='<div class="gfs-chart-loading">'+esc(lastError&&lastError.message||"AIFS dört döngü verisi henüz hazır değil.")+'</div>';
  }
 }finally{
  aifsComparisonBusy=false;
 }
}
// Model çıktıları 6 saatte bir değişir: başarılı yanıtı 5 dk sakla; istasyon her dakika yenilenir.
const modelCache={};
async function getModel(path){
 const hit=modelCache[path];
 if(hit&&Date.now()-hit.at<5*60000-5000)return hit.value;
 const value=await get(path);
 modelCache[path]={at:Date.now(),value};
 return value;
}
async function refresh(){if(busy)return;busy=true;renderKoyAifsFourCycle();
 try {
 const results=await Promise.allSettled([
  getModel("comparison"),getModel("meteopt-f180-live"),getModel("f72"),
  getStation("/history/canakci?hours=72"),
  getStation("/stations/canakci"),
  getEcmwfKoy()
 ]);
 if(results[0].status==="fulfilled")comparison=results[0].value;
 if(results[1].status==="fulfilled")f180=results[1].value;
 // F180 is preferred for the 180-hour table. If the completed F180 path is
 // temporarily unavailable, the canonical F72 endpoint still contains the
 // same MeteoPT cycle and must keep the page populated instead of showing a
 // blank forecast. The table naturally renders the available 72 hours.
 if(!f180 && results[2].status==="fulfilled" && results[2].value?.forecast_6_hourly?.length){
  f180={
   ...results[2].value,
   source_mode:"meteopt-f72-fallback",
   source_url:koySourceUrl()
  };
 }
 // Canonical Köy source: MeteoPT GFS at the Köy point (coordinate supplied by the server).
 // Prefer the live F180 endpoint. If it is temporarily unavailable, use the
 // newest completed MeteoPT run from the same comparison payload so the table
 // does not go blank. This fallback never switches to another source.
 if(!f180 && comparison && Array.isArray(comparison.runs)){
  const completed=comparison.runs
   .filter(run=>run && run.forecast_source==="meteopt" &&
    Array.isArray(run.forecast_6_hourly) &&
    run.forecast_6_hourly.some(point=>Number(point?.forecast_hour)>=180))
   .sort((a,b)=>Date.parse(b.run_id_utc)-Date.parse(a.run_id_utc));
  if(completed.length)f180={
   ...completed[0],
   source_mode:"meteopt-archived-fallback",
   source_url:koySourceUrl()
  };
 }
 if(f180){
  renderF180(stationMode==="home"?homeGfsDocument(f180):f180);
 }else if(!$("meteopt-table-model-buttons")){
  const body=$("meteopt-table-body");
  if(body)body.innerHTML='<tr><td colspan="10" class="meteopt-table-empty">F180 tamamlanmış MeteoPT GFS döngüsü bekleniyor.</td></tr>';
  $("meteopt-table-status").textContent="F180 çıktısı bekleniyor";
  $("meteopt-table-run").textContent="F180 döngüsü bekleniyor";
  $("meteopt-table-updated").textContent="180. saat tamamlanınca yayınlanacak";
 }
 // The fourth request is the canonical MGM history payload.
 if(results[3].status==="fulfilled")stationHistory=results[3].value;else stationHistory=null;
 // The MGM history is the canonical source for both temperature and rainfall.
 // Keep a single request so the page cannot render two different history snapshots.
 rainHistory=stationHistory;
 evHistory=null;
 evObservation=null;
 // During the publish gap, derive the same virtual station locally from the canonical MGM payload.
 if(!evHistory&&stationHistory)evHistory=buildVirtualHomeHistory(stationHistory);
 const initialHistory=stationMode==="home"?evHistory:stationHistory;
 const initialRainHistory=stationMode==="home"?evHistory:rainHistory;
 if(initialHistory){
  renderStationHistory(initialHistory,initialRainHistory);
 }else{
  $("station-temperature-trend").innerHTML='<div class="station-trend-empty">'+(stationMode==="home"?"Köy Ev sanal istasyon geçmişi bekleniyor…":"MGM istasyon geçmişi bekleniyor…")+'</div>';
  $("station-rain-trend").innerHTML='<div class="station-trend-empty">'+(stationMode==="home"?"Köy Ev sanal yağış arşivi bekleniyor…":"MGM yağış arşivi bekleniyor…")+'</div>';
 }
 if(results[4].status==="fulfilled"&&results[4].value && results[4].value.station){
  window.__koyMgmObservation=results[4].value.station;
  if(!evObservation)evObservation=buildVirtualHomeObservation(window.__koyMgmObservation);
  // results[2] is the GFS F72 payload, not a station payload.
  // Never read .station from it: that exception aborts the remaining
  // station rendering and incorrectly produces the "Veri yenileme hatası" badge.
  const o=window.__koyMgmObservation;
  window.__koyCurrentTemp=num(
   o.temperature_c == null ? o.temperature_2m_c : o.temperature_2m_c
  );
  const mgmStatusDate=$("mgm-status-date");
  if(mgmStatusDate)mgmStatusDate.textContent=ts(o.last_attempt_utc||o.fetched_at_utc||o.observed_at_utc);
  const mgmSourceTemp=$("mgm-source-temp");
  if(mgmSourceTemp)mgmSourceTemp.innerHTML=fmt(o.temperature_2m_c)+"<small>°C</small>";
  const mgmSourceStatus=$("mgm-source-status");
  if(mgmSourceStatus)mgmSourceStatus.textContent="Canlı MGM ölçümü · son 1 saat yağış "+fmt(o.precipitation_1h_mm)+" mm";
  const mgmSourceFill=$("mgm-source-fill");
  if(mgmSourceFill)mgmSourceFill.style.width=Math.min(100,Math.max(0,(num(o.precipitation_1h_mm)||0)*8))+"%";
 }
 // If the live /stations endpoint is temporarily unavailable, the history
 // endpoint still contains the latest real MGM sample. Use that sample to
 // keep the current observation card alive instead of showing blanks.
 if(!window.__koyMgmObservation && stationHistory && Array.isArray(stationHistory.samples) && stationHistory.samples.length){
  const latest=stationHistory.samples
   .slice()
   .sort((a,b)=>Date.parse(b.observed_at_utc||b.logged_at_utc||0)-Date.parse(a.observed_at_utc||a.logged_at_utc||0))[0];
  if(latest){
   window.__koyMgmObservation={
    ...latest,
    station_id:stationHistory.station_id||"CANKIRI-MGM",
    station_name:stationHistory.station_name||"Çanakçı MGM",
    elevation_m:stationHistory.elevation_m,
    fetch_status:"history_fallback"
   };
   evObservation=buildVirtualHomeObservation(window.__koyMgmObservation);
  }
 }
 // Render the selected station independently from the MGM fetch result.
 // This is important for Köy Ev: its derived payload is a separate artifact.
 const selectedObservation=stationMode==="home"?evObservation:window.__koyMgmObservation;
 const selectedHistory=stationMode==="home"?evHistory:stationHistory;
 if(selectedObservation)renderMgmObservation(selectedObservation,selectedHistory,f180);
 renderKoyBriefing();
 renderRuns(stationMode==="home"?homeGfsComparison(comparison):comparison,stationMode==="home"?homeGfsDocument(f180):f180);
 renderKoyBriefing();
 } catch(error) {
  console.error("Köy hava verileri yenileme hatası:",error);
  const freshness=$("freshness");
  if(freshness){
   freshness.textContent="Veri yenileme hatası";
   freshness.classList.add("stale");
  }
 } finally {
  busy=false;
 }
}
// Forecast rows are keyed and labelled on the model-table clock (UTC clock of the valid
// time, labelled TSİ by product convention) so every sentence matches the table rows.
function briefingDayKey(ms){
 const d=new Date(ms);
 return Number.isFinite(d.getTime())?new Intl.DateTimeFormat("en-CA",{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(d):"";
}
function briefingDayTitle(key){
 const d=new Date(key+"T12:00:00Z");
 const name=new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",weekday:"long"}).format(d);
 return name.charAt(0).toLocaleUpperCase("tr-TR")+name.slice(1);
}
function briefingClock(ms){
 return new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(ms));
}
function briefingDayKeys(nowMs,count){
 // "Today" is the Istanbul civil date; the keys that follow are table-clock days.
 const today=briefingDayKey(nowMs+3*3600000),out=[];
 const base=Date.parse(today+"T00:00:00Z");
 for(let i=0;i<count;i++)out.push(briefingDayKey(base+i*86400000+12*3600000));
 return out;
}
function briefingPoints(points,nowMs){
 const keys=new Set(briefingDayKeys(nowMs,5));
 return (points||[]).map(p=>({
   stamp:Date.parse(p&&p.valid_time_utc||""),
   step:Number(p&&p.forecast_hour),
   temp:num(p&&p.temperature_2m_c),
   mm:num(p&&p.precipitation_6h_mm)||0
 })).filter(p=>Number.isFinite(p.stamp)&&p.step>0&&p.step<=120&&keys.has(briefingDayKey(p.stamp)));
}
function briefingRainLines(points,nowMs){
 const rows=briefingPoints(points,nowMs),steps=rows.map(p=>p.step).sort((a,b)=>a-b);
 const gaps=steps.slice(1).map((s,i)=>s-steps[i]).filter(g=>g>0&&g<=6);
 const stepH=gaps.length?gaps[Math.floor(gaps.length/2)]:3;
 const period=(a,b)=>b>=18&&a<18?"öğleden sonra–akşam":a>=12&&b<=17?"öğleden sonra":a>=6&&b<=11?"sabah":b<6?"":"akşam";
 const lines=[];
 for(const key of briefingDayKeys(nowMs,5)){
  const day=rows.filter(p=>briefingDayKey(p.stamp)===key),wet=day.filter(p=>p.mm>=0.2),spells=[];
  let cur=null;
  for(const p of wet){
   if(!cur||p.stamp-cur.end>stepH*3600000+60000){cur={start:p.stamp,end:p.stamp,sum:0};spells.push(cur);}
   cur.end=p.stamp;cur.sum+=p.mm;
  }
  const daySum=spells.reduce((s,x)=>s+x.sum,0),visible=spells.filter(x=>x.sum>=0.5||daySum<2);
  if(!visible.length){lines.push(briefingDayTitle(key)+" · yağış yok");continue;}
  for(const s of visible){
   const end=s.end+stepH*3600000;
   const a=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(new Date(s.start)));
   const b=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(new Date(s.end)));
   const p=period(a,b);
   lines.push(briefingDayTitle(key)+" · "+briefingClock(s.start)+"–"+briefingClock(end)+(p?" · "+p:"")+" · "+s.sum.toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:1})+" mm");
  }
 }
 return lines;
}
function briefingTempSummary(points,nowMs,current){
 const rows=briefingPoints(points,nowMs).filter(p=>Number.isFinite(p.temp)).sort((a,b)=>a.stamp-b.stamp);
 if(rows.length<3)return "Önümüzdeki 5 gün için yeterli sıcaklık tahmini henüz yayımlanmadı. Köy Ev şu an "+fmt(current,1)+"°C.";
 const keys=briefingDayKeys(nowMs,5),means=keys.map((key,i)=>{
  const xs=rows.filter(p=>briefingDayKey(p.stamp)===key).map(p=>p.temp);
  return xs.length?{key,day:i,mean:xs.reduce((s,v)=>s+v,0)/xs.length}:null;
 }).filter(Boolean);
 if(means.length<3)return "Önümüzdeki 5 gün için yeterli sıcaklık tahmini henüz yayımlanmadı. Köy Ev şu an "+fmt(current,1)+"°C.";
 const near=rows.filter(p=>p.stamp<=nowMs+12*3600000).map(p=>p.temp),baseline=near.length?near.reduce((s,v)=>s+v,0)/near.length:current;
 let firstFall=null;
 for(let i=0;i<means.length;i++){const d=means[i].mean-(i?means[i-1].mean:baseline);if(d<=-1){firstFall={i,d};break;}}
 let summary="";
 if(firstFall){
  const m=means[firstFall.i],when=briefingDayTitle(m.key);
  summary="Hava "+when+" ("+briefingDayTitle(m.key)+") soğumaya başlıyor; günlük ortalama yaklaşık "+Math.abs(firstFall.d).toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:1})+"°C düşüyor.";
  const rise=means.slice(firstFall.i+1).some((m,i)=>m.mean-(means[firstFall.i+i].mean)>=1);
  if(!rise)summary+=" Beş günlük tahmin aralığında yeniden ısınma görünmüyor.";
 }else{
  const rise=means.find((m,i)=>m.mean-(i?means[i-1].mean:baseline)>=1);
  const riseWhen=rise?briefingDayTitle(rise.key):"";
  summary=rise?"Hava "+riseWhen+" ısınmaya başlıyor.":"Önümüzdeki beş gün boyunca sıcaklık belirgin değişim göstermeden stabil seyrediyor.";
 }
 summary+=" Köy Ev şu an "+fmt(current,1)+"°C.";
 const swings=[];
 for(let i=1;i<rows.length;i++){const d=rows[i].temp-rows[i-1].temp;if(Math.abs(d)>=4)swings.push({p:rows[i-1],q:rows[i],d});}
 if(swings.length){
  const s=swings.sort((a,b)=>Math.abs(b.d)-Math.abs(a.d))[0];
  summary+="<div class='brief-temp-swings'><div class='brief-temp-swing'>"+briefingDayTitle(briefingDayKey(s.p.stamp))+" · "+briefingClock(s.p.stamp)+"–"+briefingClock(s.q.stamp)+" "+(s.d<0?"−":"+")+Math.abs(s.d).toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:1})+"°C</div></div>";
 }
 return summary;
}
function renderKoyBriefing(){
 const rain=$("brief-rain-lines"),temp=$("brief-temperature-trend");
 if(!rain||!temp)return;
 const points=f180&&Array.isArray(f180.forecast_6_hourly)?homeGfsDocument(f180).forecast_6_hourly:[];
 const current=evObservation&&num(evObservation.temperature_2m_c);
 // Yağış saatleri yalnızca ECMWF'den (Köy noktası); sıcaklık özeti GFS tablosunda kalır.
 const ecPoints=ecmwfKoy&&Array.isArray(ecmwfKoy.forecast_6_hourly)?ecmwfKoy.forecast_6_hourly:[];
 if(!points.length){rain.textContent=ecPoints.length?"Köy sıcaklık tahmini bekleniyor.":"Köy ECMWF tahmini bekleniyor.";temp.textContent="Köy Ev ölçümü ve tahmin verisi bekleniyor.";return;}
 if(!ecPoints.length)rain.textContent="Köy ECMWF tahmini bekleniyor.";
 else rain.replaceChildren(...briefingRainLines(ecPoints,Date.now()).map(t=>{const el=document.createElement("div");el.className="brief-spell";el.textContent=t;return el;}));
 const tempSummary=briefingTempSummary(points,Date.now(),current==null?0:current)
  .replace(/\\b(Pazartesi|Salı|Çarşamba|Perşembe|Cuma|Cumartesi|Pazar) günleri\\b/g,"$1 günü");
 temp.innerHTML=tempSummary;
}
function pressureRegionNameKoy(latitude,longitude){
  const lat=Number(latitude),lon=Number(longitude);
  const seaRegion=window.GFSPressureRegions&&window.GFSPressureRegions.sea(lat,lon);
  if(seaRegion)return seaRegion.label;
  if(lat>=41.45&&lat<=42.05&&lon>=32.9&&lon<=34.2)return "Kastamonu · Küre/Azdavay çevresi";
  if(lat>=39.2&&lat<=40.9&&lon>=40.2&&lon<=42.6)return "Erzurum · Tortum çevresi";
  if(lat>=38.0&&lat<=39.3&&lon>=35.0&&lon<=36.6)return "Kayseri · Bünyan/Sarız çevresi";
  if(lat>=41.0&&lat<=42.2&&lon>=32.0&&lon<=34.8)return "Batı Karadeniz · Kastamonu çevresi";
  if(lat>=39.0&&lat<=41.2&&lon>=40.0&&lon<=43.5)return "Doğu Anadolu · Erzurum çevresi";
  if(lat>=37.8&&lat<=39.5&&lon>=34.5&&lon<=37.5)return "İç Anadolu · Kayseri çevresi";
  if(lat>=42.0&&lat<=44.5&&lon>=40.0&&lon<=45.0)return "Kafkaslar · Gürcistan–Rusya sınır bölgesi";
  if(lat>=43.6&&lat<=48.3&&lon>=20.2&&lon<=29.7)return "Romanya";
  if(lat>=44&&lat<=46.5&&lon>=32.2&&lon<=37)return "Kırım ve kuzey Karadeniz";
  if(lat>=41.2&&lat<=44.2&&lon>=22.3&&lon<=28.2)return "Bulgaristan ve Balkanlar";
  if(lat>=43&&lat<=49.2&&lon>=37&&lon<=48.5)return "Güney Rusya · Kuzey Kafkasya";
  if(lat>=40.5&&lat<=47.5&&lon>=27&&lon<=42.5)return lon<33?"Batı Karadeniz":lon<37?"Orta Karadeniz":"Doğu Karadeniz";
  if(lat>=40&&lat<=42.3&&lon>=26&&lon<=30.5)return "Marmara ve Trakya";
  if(lat>=36.5&&lat<=40&&lon>=26&&lon<=30)return "Ege Bölgesi";
  if(lat>=37&&lat<=40.8&&lon>=30&&lon<=36.5)return "İç Anadolu";
  if(lat>=32&&lat<37.5&&lon>=35.5&&lon<42)return "Suriye iç kesimleri · Orta Doğu (kara)";
  if(lat>=29&&lat<37.5&&lon>=42&&lon<=48)return "Irak ve Suriye çölü · Orta Doğu (kara)";
  if(lat>=28&&lat<=33.5&&lon>=9&&lon<26)return "Libya ve Sirte Körfezi · Kuzey Afrika";
  if(lat>=30&&lat<36.5&&lon>=27&&lon<=35.5)return "Doğu Akdeniz";
  if(lat>=39&&lat<=46&&lon>=13&&lon<=20)return "Adriyatik ve Batı Balkanlar";
  if(lat>=45&&lon<32)return "Doğu Avrupa · Romanya-Ukrayna";
  return "Bölgesel analiz alanı";
}
function buildPressureCommentKoy(centers){
  const none="İstanbul merkezli 3000 km çapındaki alanda denizler üzerinde belirgin bir siklon bulunmuyor.";
  const lows=(Array.isArray(centers)?centers:[]).filter(c=>c.type==="low").sort((a,b)=>Number(a.pressure_hpa)-Number(b.pressure_hpa));
  if(!lows.length)return none;
  const s=lows[0];
  return lows.length+" deniz üstü siklon tespit ediliyor. En belirgin merkez "+Number(s.pressure_hpa).toFixed(1)+" hPa ile "+pressureRegionNameKoy(s.latitude,s.longitude)+" üzerinde.";
}
function renderPressureTextKoy(centers){
  const list=$("pressure-findings"); if(!list)return;
  const lows=(Array.isArray(centers)?centers:[]).filter(c=>c.type==="low").sort((a,b)=>Number(a.pressure_hpa)-Number(b.pressure_hpa));
  if(!lows.length){list.innerHTML='<li class="pressure-empty">'+buildPressureCommentKoy([])+'</li>';return;}
  list.innerHTML='<li class="pressure-comment">'+esc(buildPressureCommentKoy(lows))+'</li>'+lows.map(c=>{
    return '<li class="pressure-center-item"><span class="pressure-icon low">↘</span><span><strong>'+(c.classification==="surface_wind_confirmed_cyclonic_vortex"?"Yeryüzü rüzgârı doğrulamalı siklon":"Siklon")+' · '+esc(pressureRegionNameKoy(c.latitude,c.longitude))+'</strong><br><span class="pressure-center-value">'+Number(c.pressure_hpa).toFixed(1)+' hPa</span> · İstanbul\'a '+Number(c.distance_km).toFixed(0)+' km '+esc(String(c.direction||""))+' yönünde</span></li>';
  }).join("");
}
async function loadGithubPressureCentersKoy(){
  const list=$("pressure-findings"); if(!list)return;
  try{
    const response=await fetch("./data/gfs-pressure-centers.json?v="+Date.now(),{cache:"no-store"});
    if(!response.ok)throw Error("HTTP "+response.status);
    const payload=await response.json();
    // Wind-confirmed "cyclones" above 1020 hPa are wind vortices inside a ridge, not cyclones.
    const centers=(payload&&payload.analysis&&Array.isArray(payload.analysis.centers)?payload.analysis.centers:[])
      .filter(c=>!(c&&c.type==="low"&&c.classification==="surface_wind_confirmed_cyclonic_vortex"&&Number(c.pressure_hpa)>1020))
      // Lows centred over land are not shown (same rule as the main page); unknown cells are kept.
      .filter(c=>!(c&&c.type==="low"&&window.GFSLandMask&&window.GFSLandMask.isLand(c.latitude,c.longitude)===true));
    renderPressureTextKoy(centers);
  }catch(error){list.innerHTML='<li class="pressure-empty">GitHub Actions basınç analizi henüz hazır değil.</li>';}
}
loadGithubPressureCentersKoy();
function setStationMode(mode){
 stationMode=mode==="home"?"home":"mgm";
 $("station-enka-button") && $("station-enka-button").classList.toggle("active",stationMode==="mgm");
 $("station-home-button") && $("station-home-button").classList.toggle("active",stationMode==="home");
 $("station-enka-button") && $("station-enka-button").setAttribute("aria-pressed",stationMode==="mgm"?"true":"false");
 $("station-home-button") && $("station-home-button").setAttribute("aria-pressed",stationMode==="home"?"true":"false");
 const o=stationMode==="home"?evObservation:window.__koyMgmObservation;
 const h=stationMode==="home"?evHistory:stationHistory;
 if(h)renderStationHistory(h,stationMode==="home"?h:rainHistory);
 if(o)renderMgmObservation(o,h,stationMode==="home"?homeGfsDocument(f180):f180);
 renderRuns(stationMode==="home"?homeGfsComparison(comparison):comparison,stationMode==="home"?homeGfsDocument(f180):f180);
}
$("station-enka-button") && $("station-enka-button").addEventListener("click",()=>setStationMode("mgm"));
$("station-home-button") && $("station-home-button").addEventListener("click",()=>setStationMode("home"));
// Paylaş: kart / özet görselini html2canvas ile çeker; görsel alınamazsa yalnızca metin + bağlantı paylaşılır.
function koyShareUrl(hash){return new URL("/koy"+(hash?"#"+hash:""),window.location.origin).href}
function ensureKoyCapture(){
 if(window.html2canvas)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const script=document.createElement("script");
  script.src="./html2canvas.min.js?v=1.4.1";
  script.onload=()=>window.html2canvas?resolve():reject(new Error("html2canvas"));
  script.onerror=()=>reject(new Error("html2canvas"));
  document.head.appendChild(script);
 });
}
async function buildKoyShareImage(node,buttonId,fileName,background,maxScale){
 if(!node)return null;
 const button=$(buttonId);
 const previousDisplay=button?button.style.display:"";
 if(button)button.style.display="none";
 try{
  await ensureKoyCapture();
  const scale=Math.min(maxScale,Math.max(maxScale>2?2:1,window.devicePixelRatio||1));
  const canvas=await window.html2canvas(node,{
   backgroundColor:background,scale:scale,useCORS:true,logging:false,scrollX:0,scrollY:-window.scrollY,
   width:node.offsetWidth,height:node.offsetHeight,
   onclone:doc=>{const clone=doc.getElementById(buttonId);if(clone)clone.style.display="none";}
  });
  const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png",0.95));
  return png?new File([png],fileName,{type:"image/png"}):null;
 }catch(error){
  console.warn("[KOY SHARE IMAGE]",error);
  return null;
 }finally{
  if(button)button.style.display=previousDisplay;
 }
}
async function koyShare(buttonId,title,text,imageFile){
 try{
  if(navigator.share){
   const data={title:title,text:text};
   if(imageFile&&navigator.canShare&&navigator.canShare({files:[imageFile]}))data.files=[imageFile];
   await navigator.share(data);
   return;
  }
 }catch(error){
  if(error&&error.name==="AbortError")return;
 }
 try{
  await navigator.clipboard.writeText(text);
  const button=$(buttonId);
  if(button){
   const old=button.textContent;
   button.textContent="✓";
   setTimeout(()=>{button.textContent=old;},1800);
  }
 }catch(_){
  window.prompt("Paylaşım linki",text);
 }
}
async function shareKoyStationCard(){
 const card=document.querySelector(".weather-card.station-card");
 const imageFile=await buildKoyShareImage(card,"station-card-share-button","koy-canli-olcum.png",null,2);
 const label=stationMode==="home"?"Köy Ev":"Çanakçı MGM";
 await koyShare("station-card-share-button","İstanbul Havası · "+label+" canlı ölçüm",label+" · canlı istasyon ölçümü\n"+koyShareUrl(""),imageFile);
}
async function shareKoyBriefing(){
 const imageFile=await buildKoyShareImage($("briefing"),"briefing-share-button","koy-5-gunluk-ozet.png","#081827",3);
 await koyShare("briefing-share-button","İstanbul Havası · Köy · 5 günlük hava özeti","Köy · 5 günlük özet\n"+koyShareUrl("briefing"),imageFile);
}
$("station-card-share-button") && $("station-card-share-button").addEventListener("click",()=>{void shareKoyStationCard();});
$("briefing-share-button") && $("briefing-share-button").addEventListener("click",()=>{void shareKoyBriefing();});
// Köy Ev is the canonical default; only an explicit MGM selection may switch away from it.
setStationMode("home");
refresh();
setInterval(()=>{if(document.visibilityState!=="hidden")refresh()},60000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh()});
})();