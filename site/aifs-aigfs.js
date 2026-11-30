(function(){
"use strict";
const DATA_URL="/data/ai-model-runs.json"; // legacy fallback only; live Worker data is preferred
const COLORS=["#8b9cff","#b78cff","#66c7d9","#d8f06b"];
const MODEL_COLORS={aifs:"#8b79ef",ecmwf:"#36b9d2",aigfs:"#d66a43",gfs:"#d6a13d"};
const MODEL_NAMES={aifs:"ECMWF AIFS",ecmwf:"ECMWF IFS",aigfs:"NOAA AIGFS",gfs:"NOAA GFS"};
const VARS={
  tmp2m:{label:"2 m sıcaklık",unit:"°C",field:"temperature_2m_c",digits:1},
  rain6h:{label:"6 saatlik yağış",unit:"mm",field:"precipitation_6h_mm",digits:1},
  wind10m:{label:"10 m rüzgâr",unit:"km/sa",field:"wind_speed_10m_kmh",digits:1},
  tmp850:{label:"850 hPa sıcaklık",unit:"°C",field:"temperature_850hpa_c",digits:1,upper:true},
  hgt500:{label:"500 hPa yükseklik",unit:"m",field:"geopotential_height_500hpa_m",digits:0,upper:true}
};
const LEAD_LIMIT=240;
const TABLE_LIMIT=180;
const state={
  aifs:"tmp2m",
  aigfs:"tmp2m",
  ecmwf:"tmp2m",
  gfs:"tmp2m",
  aifsEcmwf:"tmp2m",
  aigfsGfs:"tmp2m",
  data:null,
  pairRuns:null
};

function $(id){return document.getElementById(id)}
function num(v){const n=Number(v);return Number.isFinite(n)?n:null}
function fmt(v,d){return v==null?"—":Number(v).toLocaleString("tr-TR",{minimumFractionDigits:d,maximumFractionDigits:d})}
function ts(v){
  const d=new Date(v);
  return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(d)+" TSİ";
}
function runLabel(run){
  const d=new Date(run.run_id_utc);
  return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(d)+" TSİ";
}
function points(run,varKey){
  const v=VARS[varKey];
  const upper=Array.isArray(run.radiosonde_forecast_6_hourly)&&run.radiosonde_forecast_6_hourly.length
    ?run.radiosonde_forecast_6_hourly:run.forecast_6_hourly;
  const source=v.upper?upper:run.forecast_6_hourly;
  return (Array.isArray(source)?source:[]).map(p=>({
    x:Date.parse(p.valid_time_utc||""),
    hour:num(p.forecast_hour),
    y:num(p[v.field])
  })).filter(p=>Number.isFinite(p.x)&&p.hour>=6&&p.hour<=LEAD_LIMIT&&p.y!==null);
}
function latestFour(model){
  const runs=((state.data&&state.data.models&&state.data.models[model]&&state.data.models[model].runs)||[]).slice().sort((a,b)=>Date.parse(b.run_id_utc)-Date.parse(a.run_id_utc));
  return runs.slice(0,4);
}
function latestFourFromDoc(doc){
  return (Array.isArray(doc?.runs)?doc.runs:[]).slice().sort((a,b)=>Date.parse(b.run_id_utc)-Date.parse(a.run_id_utc)).slice(0,4);
}
function niceDomain(values){
  const finite=values.filter(Number.isFinite);
  if(!finite.length)return [0,1];
  let lo=Math.min(...finite),hi=Math.max(...finite);
  if(lo===hi){const pad=Math.max(1,Math.abs(lo)*.04);return [lo-pad,hi+pad]}
  const pad=(hi-lo)*.08;
  return [lo-pad,hi+pad];
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function renderTabs(model){
  const holder=$(model+"-tabs");
  holder.innerHTML=Object.entries(VARS).map(([key,v])=>'<button class="ai-tab '+(state[model]===key?"active":"")+'" data-var="'+key+'">'+esc(v.label)+'</button>').join("");
  holder.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{state[model]=b.dataset.var;render(model)}));
}
function renderLegend(model,runs){
  $(model+"-legend").innerHTML=runs.map((r,i)=>'<span><i style="background:'+COLORS[i]+'"></i>'+esc(i===0?"En yeni · "+runLabel(r):runLabel(r))+'</span>').join("");
}
function render(model){
  renderTabs(model);
  const runs=latestFour(model);
  if(!runs.length){
    $(model+"-chart").innerHTML='<div class="ai-error">Bu model için tahmin arşivi bulunamadı.</div>';
    return;
  }
  const key=state[model],v=VARS[key],series=runs.map((run,i)=>({run,points:points(run,key),color:COLORS[i]})).filter(s=>s.points.length);
  renderLegend(model,runs);
  if(!series.length){
    $(model+"-chart").innerHTML='<div class="ai-error">Seçilen değişken için yeterli veri bulunamadı.</div>';
    return;
  }
  const all=series.flatMap(s=>s.points.map(p=>p.y));
  const [y0,y1]=niceDomain(all);
  const width=980,height=430,left=58,right=20,top=24,bottom=52;
  const plotW=width-left-right,plotH=height-top-bottom;
  const minX=Math.min(...series.flatMap(s=>s.points.map(p=>p.x)));
  const maxX=Math.max(...series.flatMap(s=>s.points.map(p=>p.x)));
  const xOf=x=>left+(x-minX)/Math.max(1,maxX-minX)*plotW;
  const yOf=y=>top+(y1-y)/(y1-y0)*plotH;
  const grid=5;
  let svg='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+esc(v.label)+' dört döngü karşılaştırması">';
  for(let i=0;i<=grid;i++){
    const y=top+i/grid*plotH;
    const val=y1-(y1-y0)*i/grid;
    svg+='<line x1="'+left+'" x2="'+(width-right)+'" y1="'+y+'" y2="'+y+'" stroke="rgba(180,210,225,.12)" stroke-width="1"/>';
    svg+='<text x="'+(left-8)+'" y="'+(y+4)+'" fill="#8299a7" font-size="10" text-anchor="end">'+esc(fmt(val,v.digits))+'</text>';
  }
  const xTicks=6;
  for(let i=0;i<=xTicks;i++){
    const x=left+i/xTicks*plotW;
    const d=new Date(minX+(maxX-minX)*i/xTicks);
    const label=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit"}).format(d);
    svg+='<line x1="'+x+'" x2="'+x+'" y1="'+top+'" y2="'+(height-bottom)+'" stroke="rgba(180,210,225,.07)" stroke-width="1"/>';
    svg+='<text x="'+x+'" y="'+(height-30)+'" fill="#8299a7" font-size="10" text-anchor="middle">'+esc(label)+'</text>';
  }
  series.slice().reverse().forEach(s=>{
    const dash=s===series[0]?"":"7 5";
    const d=s.points.map((p,i)=>(i?"L":"M")+xOf(p.x).toFixed(2)+" "+yOf(p.y).toFixed(2)).join(" ");
    svg+='<path d="'+d+'" fill="none" stroke="'+s.color+'" stroke-width="'+(s===series[0]?3:1.9)+'" stroke-linecap="round" stroke-linejoin="round"'+(dash?' stroke-dasharray="'+dash+'"':'')+'/>';
    s.points.forEach(p=>{svg+='<circle cx="'+xOf(p.x).toFixed(2)+'" cy="'+yOf(p.y).toFixed(2)+'" r="'+(s===series[0]?2.5:1.8)+'" fill="'+s.color+'" opacity="'+(s===series[0]?1:.72)+'"/>'});
  });
  svg+='<text x="'+left+'" y="14" fill="#c8d9e1" font-size="11" font-weight="700">'+esc(v.label)+' · '+esc(v.unit)+'</text>';
  svg+='<text x="'+(width-right)+'" y="'+(height-8)+'" fill="#8299a7" font-size="10" text-anchor="end">Geçerlilik zamanı · TSİ</text>';
  svg+='</svg>';
  $(model+"-chart").innerHTML=svg;
  const readout=$(model+"-readout");
  readout.textContent="Grafiğin üzerinde gezinin.";
  $(model+"-chart").onmousemove=function(ev){
    const rect=this.getBoundingClientRect();
    const svgX=(ev.clientX-rect.left)/rect.width*width;
    const ratio=Math.max(0,Math.min(1,(svgX-left)/plotW));
    const target=minX+(maxX-minX)*ratio;
    const rows=series.map(s=>{
      let best=s.points[0];
      s.points.forEach(p=>{if(Math.abs(p.x-target)<Math.abs(best.x-target))best=p});
      return '<span style="display:inline-block;margin-right:12px"><b style="color:'+s.color+'">'+esc(s===series[0]?"En yeni":"Döngü")+'</b> '+fmt(best.y,v.digits)+' '+esc(v.unit)+'</span>';
    }).join("");
    readout.innerHTML='<strong>'+esc(new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(target)))+' TSİ</strong><br>'+rows;
  };
}

function dewPoint(temp,rh){
  if(temp==null||rh==null||rh<=0||rh>100)return null;
  const a=17.62,b=243.12;
  const gamma=Math.log(rh/100)+(a*temp)/(b+temp);
  const value=(b*gamma)/(a-gamma);
  return Number.isFinite(value)?value:null;
}
function tableRuns(model){
  // Keep each available cycle selectable even while its first 3-hour payload
  // is being backfilled by the Worker cron.
  return latestFour(model);
}
function tableNumber(v,d=1){
  return v==null||v===""||!Number.isFinite(Number(v))?"—":Number(v).toLocaleString("tr-TR",{minimumFractionDigits:d,maximumFractionDigits:d});
}
function tableDate(v){
  const d=new Date(v);
  if(Number.isNaN(d.getTime()))return "—";
  return new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(d)+" TSİ";
}
function renderAiTable(model,run){
  const body=$("ai-table-body"),status=$("ai-table-status");
  if(!body||!status)return;
  const points=(run&&Array.isArray(run.forecast_3_hourly)?run.forecast_3_hourly:[])
    .filter(p=>Number(p.forecast_hour)>0&&Number(p.forecast_hour)<=TABLE_LIMIT&&Number(p.forecast_hour)%3===0)
    .sort((a,b)=>Number(a.forecast_hour)-Number(b.forecast_hour));
  if(!points.length){
    body.innerHTML='<tr><td colspan="10">Bu döngünün 3 saatlik tahmin verisi hazırlanıyor. Worker arşiv güncellemesi tamamlandığında 60 satır burada görünecek.</td></tr>';
    status.textContent=run?"3 saatlik veri hazırlanıyor · "+runLabel(run):"Tahmin döngüsü bulunamadı";
    return;
  }
  body.innerHTML=points.map(p=>{
    const t=Number(p.temperature_2m_c),rh=Number(p.humidity_2m_percent);
    const dp=dewPoint(Number.isFinite(t)?t:null,Number.isFinite(rh)?rh:null);
    return '<tr>'+
      '<td class="step">F'+String(p.forecast_hour).padStart(3,"0")+'</td>'+
      '<td>'+tableDate(p.valid_time_utc)+'</td>'+
      '<td>'+tableNumber(p.temperature_2m_c,1)+' °C</td>'+
      '<td>'+tableNumber(p.precipitation_3h_mm,1)+' mm</td>'+
      '<td>'+tableNumber(p.wind_speed_10m_kmh,0)+' km/sa</td>'+
      '<td>'+tableNumber(p.temperature_850hpa_c,1)+' °C</td>'+
      '<td>'+tableNumber(p.wind_speed_850hpa_kmh,0)+' km/sa</td>'+
      '<td>'+tableNumber(p.humidity_2m_percent,0)+'</td>'+
      '<td>'+tableNumber(dp,1)+'</td>'+
      '<td>'+tableNumber(p.snowln_m,0)+'</td>'+
      '</tr>';
  }).join("");
  status.textContent=points.length+" adım · 3 saat aralıklı · F+180 · "+runLabel(run);
}
function renderAiTableControls(){
  const holder=$("ai-table-cycle-buttons");
  if(!holder)return;
  const model=window.__AI_TABLE_MODEL||"aifs";
  const selectedIds=window.__AI_TABLE_SELECTED_RUNS||(window.__AI_TABLE_SELECTED_RUNS={});
  $("ai-table-model-buttons")?.querySelectorAll("button").forEach(b=>{
    b.classList.toggle("active",b.dataset.model===model);
    b.setAttribute("aria-pressed",b.dataset.model===model?"true":"false");
  });
  const runs=tableRuns(model);
  const selected=runs.find(r=>r.run_id_utc===selectedIds[model])||runs[0]||null;
  if(selected)selectedIds[model]=selected.run_id_utc;
  holder.innerHTML=runs.map(r=>'<button class="ai-cycle-button '+(selected&&r.run_id_utc===selected.run_id_utc?'active':'')+'" type="button" data-run="'+esc(r.run_id_utc)+'">'+esc(r.run_id_utc===runs[0]?.run_id_utc?"En yeni · "+runLabel(r):runLabel(r))+'</button>').join("");
  holder.onclick=ev=>{
    const button=ev.target.closest("button[data-run]");
    if(!button)return;
    selectedIds[model]=button.dataset.run;
    renderAiTableControls();
  };
  renderAiTable(model,selected);
}
function bindAiTableControls(){
  if(window.__AI_TABLE_CONTROLS_BOUND)return;
  window.__AI_TABLE_CONTROLS_BOUND=true;
  window.__AI_TABLE_MODEL=window.__AI_TABLE_MODEL||"aifs";
  window.__AI_TABLE_SELECTED_RUNS=window.__AI_TABLE_SELECTED_RUNS||{};
  $("ai-table-model-buttons")?.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{
    window.__AI_TABLE_MODEL=b.dataset.model;
    renderAiTableControls();
  }));
}
function collectRuns(doc){
  if(!doc)return [];
  const list=[...(Array.isArray(doc.comparison_runs)?doc.comparison_runs:[]),doc];
  const byId=new Map();
  list.forEach(run=>{
    if(run&&run.run_id_utc&&Array.isArray(run.forecast_6_hourly)&&run.forecast_6_hourly.length){
      byId.set(run.run_id_utc,run);
    }
  });
  return [...byId.values()].sort((a,b)=>Date.parse(b.run_id_utc)-Date.parse(a.run_id_utc));
}
async function fetchJson(url){
  const response=await fetch(url+(url.includes("?")?"&":"?")+"t="+Date.now(),{cache:"no-store"});
  if(!response.ok)throw new Error("HTTP "+response.status+" · "+url);
  return response.json();
}
function renderPairTabs(pair){
  const holder=$(pair+"-tabs");
  holder.innerHTML=Object.entries(VARS).map(([key,v])=>'<button class="ai-tab '+(state[pair]===key?"active":"")+'" data-var="'+key+'">'+esc(v.label)+'</button>').join("");
  holder.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{state[pair]=b.dataset.var;renderPair(pair)}));
}
function renderPair(pair){
  renderPairTabs(pair);
  const spec=pair==="aifsEcmwf"
    ?[{key:"aifs",name:MODEL_NAMES.aifs},{key:"ecmwf",name:MODEL_NAMES.ecmwf}]
    :[{key:"aigfs",name:MODEL_NAMES.aigfs},{key:"gfs",name:MODEL_NAMES.gfs}];
  const v=VARS[state[pair]];
  const series=spec.map(item=>{
    const run=(state.pairRuns&&state.pairRuns[item.key]||[])[0];
    return run?{...item,run,points:points(run,state[pair]),color:MODEL_COLORS[item.key]}:null;
  }).filter(Boolean);
  const valid=series.filter(s=>s.points.length);
  $(pair+"-legend").innerHTML=series.map(s=>'<span><i style="background:'+s.color+'"></i>'+esc(s.name)+' · '+esc(runLabel(s.run))+'</span>').join("");
  $(pair+"-status").textContent=series.map(s=>s.name+": "+runLabel(s.run)).join("  |  ")||"Döngüler yükleniyor…";
  if(valid.length!==2){
    $(pair+"-chart").innerHTML='<div class="ai-error">İki modelin ortak değişken verisi henüz hazır değil. '+esc(valid.map(s=>s.name).join(", ")||"Tahmin döngüsü bulunamadı")+'</div>';
    $(pair+"-readout").textContent="Karşılaştırma için her iki modelde de seçilen değişkenin verisi gerekli.";
    return;
  }
  const all=valid.flatMap(s=>s.points.map(p=>p.y));
  const [y0,y1]=niceDomain(all);
  const width=980,height=430,left=62,right=22,top=26,bottom=54;
  const plotW=width-left-right,plotH=height-top-bottom;
  const minX=Math.max(...valid.map(s=>Math.min(...s.points.map(p=>p.x))));
  const maxX=Math.min(...valid.map(s=>Math.max(...s.points.map(p=>p.x))));
  if(!(maxX>minX)){
    $(pair+"-chart").innerHTML='<div class="ai-error">İki modelin ortak geçerlilik zaman aralığı bulunamadı.</div>';
    return;
  }
  const xOf=x=>left+(x-minX)/(maxX-minX)*plotW;
  const yOf=y=>top+(y1-y)/(y1-y0)*plotH;
  let svg='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+esc(spec[0].name+" ve "+spec[1].name+" "+v.label+" kıyası")+'">';
  for(let i=0;i<=5;i++){
    const y=top+i/5*plotH,val=y1-(y1-y0)*i/5;
    svg+='<line x1="'+left+'" x2="'+(width-right)+'" y1="'+y+'" y2="'+y+'" stroke="rgba(180,210,225,.12)" stroke-width="1"/>';
    svg+='<text x="'+(left-9)+'" y="'+(y+4)+'" fill="#8299a7" font-size="10" text-anchor="end">'+esc(fmt(val,v.digits))+'</text>';
  }
  for(let i=0;i<=6;i++){
    const x=left+i/6*plotW,d=new Date(minX+(maxX-minX)*i/6);
    const label=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit"}).format(d);
    svg+='<line x1="'+x+'" x2="'+x+'" y1="'+top+'" y2="'+(height-bottom)+'" stroke="rgba(180,210,225,.07)" stroke-width="1"/>';
    svg+='<text x="'+x+'" y="'+(height-31)+'" fill="#8299a7" font-size="10" text-anchor="middle">'+esc(label)+'</text>';
  }
  valid.forEach(s=>{
    const pts=s.points.filter(p=>p.x>=minX&&p.x<=maxX);
    const d=pts.map((p,i)=>(i?"L":"M")+xOf(p.x).toFixed(2)+" "+yOf(p.y).toFixed(2)).join(" ");
    svg+='<path d="'+d+'" fill="none" stroke="'+s.color+'" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>';
    pts.forEach(p=>{svg+='<circle cx="'+xOf(p.x).toFixed(2)+'" cy="'+yOf(p.y).toFixed(2)+'" r="2.4" fill="'+s.color+'"/>'});
    s.visiblePoints=pts;
  });
  svg+='<text x="'+left+'" y="15" fill="#c8d9e1" font-size="11" font-weight="700">'+esc(v.label)+' · '+esc(v.unit)+'</text>';
  svg+='<text x="'+(width-right)+'" y="'+(height-8)+'" fill="#8299a7" font-size="10" text-anchor="end">Ortak geçerlilik aralığı · TSİ</text>';
  svg+='</svg>';
  const chart=$(pair+"-chart");
  chart.innerHTML=svg;
  const readout=$(pair+"-readout");
  readout.textContent="Grafiğin üzerinde gezinin; aynı geçerlilik saatindeki iki model değeri birlikte gösterilir.";
  chart.onmousemove=function(ev){
    const rect=this.getBoundingClientRect();
    const svgX=(ev.clientX-rect.left)/rect.width*width;
    const ratio=Math.max(0,Math.min(1,(svgX-left)/plotW));
    const target=minX+(maxX-minX)*ratio;
    const dateLabel=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(target));
    const rows=valid.map(s=>{
      let best=s.visiblePoints[0];
      s.visiblePoints.forEach(p=>{if(Math.abs(p.x-target)<Math.abs(best.x-target))best=p});
      return '<span style="display:inline-block;margin-right:14px"><b style="color:'+s.color+'">'+esc(s.name)+'</b> '+fmt(best.y,v.digits)+' '+esc(v.unit)+'</span>';
    }).join("");
    readout.innerHTML='<strong>'+esc(dateLabel)+' TSİ</strong><br>'+rows;
  };
  chart.ontouchstart=function(){};
}
async function load(){
  const apiBase=window.ISTANBUL_GFS_API_BASE||window.location.origin;
  try{
    // The live Worker archive is the source of truth for AIFS/AIGFS.
    // This avoids waiting for the slower GitHub archive workflow and keeps
    // the page on the newest provider-published cycles.
    const [aiDoc,gfsDoc,ecmwfDoc]=await Promise.all([
      fetchJson(apiBase+"/ai/verification"),
      fetchJson(apiBase+"/gfs/comparison"),
      fetchJson(apiBase+"/api/ecmwf/comparison")
    ]);
    state.data=aiDoc;
    state.data.models=state.data.models||{};
    state.data.models.ecmwf={label:"ECMWF IFS",runs:latestFourFromDoc(ecmwfDoc)};
    state.data.models.gfs={label:"NOAA GFS",runs:latestFourFromDoc(gfsDoc)};
    ["aifs","aigfs","ecmwf","gfs"].forEach(model=>{
      const runs=model==="aifs"||model==="aigfs"
        ?latestFour(model)
        :(model==="gfs"?latestFourFromDoc(gfsDoc):latestFourFromDoc(ecmwfDoc));
      if($(model+"-status")){
        $(model+"-status").textContent=runs.length+" döngü · son: "+(runs[0]?runLabel(runs[0]):"—");
      }
      if($(model+"-chart")) render(model);
    });
    bindAiTableControls();
    renderAiTableControls();
    state.pairRuns={
      aifs:latestFour("aifs"),
      aigfs:latestFour("aigfs"),
      gfs:latestFourFromDoc(gfsDoc),
      ecmwf:latestFourFromDoc(ecmwfDoc)
    };
    ["aifsEcmwf","aigfsGfs"].forEach(renderPair);
    renderAiTableControls();
  }catch(error){
    ["aifs","aigfs","ecmwf","gfs"].forEach(model=>{
      if($(model+"-chart")) $(model+"-chart").innerHTML='<div class="ai-error">Canlı model verisi yüklenemedi: '+esc(error.message||"geçici bağlantı sorunu")+'</div>';
    });
    ["aifsEcmwf","aigfsGfs"].forEach(pair=>{
      $(pair+"-status").textContent="Model verisi alınamadı";
      $(pair+"-chart").innerHTML='<div class="ai-error">Doğrudan model kıyası yüklenemedi: '+esc(error.message||"geçici bağlantı sorunu")+'</div>';
    });
  }
}
load();
setInterval(load,5*60*1000);
})();