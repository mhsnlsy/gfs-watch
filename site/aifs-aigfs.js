(function(){
"use strict";
const FALLBACK_AI_URL="/data/ai-model-runs.json"; // used only while the live endpoint is unreachable
const COLORS=["#8b9cff","#b78cff","#66c7d9","#d8f06b"];
const MODEL_COLORS={aifs:"#8b79ef",ecmwf:"#36b9d2",aigfs:"#d66a43",gfs:"#d6a13d"};
const MODEL_NAMES={aifs:"ECMWF AIFS",ecmwf:"ECMWF IFS",aigfs:"NOAA AIGFS",gfs:"NOAA GFS"};
const VARS={
  tmp2m:{label:"2 m sıcaklık",unit:"°C",field:"temperature_2m_c",digits:1},
  rain6h:{label:"6 saatlik yağış",unit:"mm",field:"precipitation_6h_mm",digits:1,rain:true,floor:0},
  wind10m:{label:"10 m rüzgâr",unit:"km/sa",field:"wind_speed_10m_kmh",digits:1,floor:0},
  tmp850:{label:"850 hPa sıcaklık",unit:"°C",field:"temperature_850hpa_c",digits:1,upper:true},
  tmp500:{label:"500 hPa sıcaklık",unit:"°C",field:"temperature_500hpa_c",digits:1,upper:true}
};
const PAIRS={aifsEcmwf:["aifs","ecmwf"],aigfsGfs:["aigfs","gfs"]};
const MODELS=["aifs","ecmwf","gfs","aigfs"];
const SOURCES={ai:"/ai/verification?runs=4&force_table_enrich=1",gfs:"/gfs/comparison",ecmwf:"/api/ecmwf/comparison"};
const AI_MODEL_POINT={latitude:41.09068801924453,longitude:28.94343618192323};
const LEAD_LIMIT=240;
const TABLE_LIMIT=180;
const HOUR=3600000;
const STALE_HOURS=18;
const state={
  aifs:"tmp2m",
  aigfs:"tmp2m",
  ecmwf:"tmp2m",
  gfs:"tmp2m",
  aifsEcmwf:"tmp2m",
  aigfsGfs:"tmp2m",
  data:{checked_at_utc:null,generated_at_utc:null,models:{}},
  failed:{},
  answered:{}
};

function $(id){return document.getElementById(id)}
function num(v){if(v===null||v===undefined||v==="")return null;const n=Number(v);return Number.isFinite(n)?n:null}
function fmt(v,d){return v==null?"—":Number(v).toLocaleString("tr-TR",{minimumFractionDigits:d,maximumFractionDigits:d})}
function trTime(value,options){
  const d=new Date(value);
  return Number.isNaN(d.getTime())?"—":new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",...options}).format(d);
}
function runLabel(run){return trTime(run&&run.run_id_utc,{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"})+" TSİ"}
// Convert instantaneous/scalar forecast fields to a regular three-hour
// comparison timeline. Rainfall is deliberately excluded from this helper:
// AIFS/AIGFS precipitation is retained as a native six-hour accumulation and
// never interpolated or split into artificial three-hour half-totals.
function interpolateThreeHourly(list){
  const rows=(Array.isArray(list)?list:[])
    .map(p=>({x:Date.parse(p.valid_time_utc||""),hour:num(p.forecast_hour),y:num(p.__value)}))
    .filter(p=>Number.isFinite(p.x)&&p.hour!==null&&p.y!==null)
    .sort((a,b)=>a.x-b.x);
  if(rows.length<2)return rows;
  const byTime=new Map(rows.map(p=>[p.x,p]));
  for(let i=1;i<rows.length;i++){
    const a=rows[i-1],b=rows[i],gapHours=(b.x-a.x)/HOUR;
    if(gapHours<=3||Math.abs(gapHours/3-Math.round(gapHours/3))>1e-6)continue;
    const steps=Math.round(gapHours/3);
    for(let j=1;j<steps;j++){
      const x=a.x+j*3*HOUR;
      if(byTime.has(x))continue;
      byTime.set(x,{x,hour:a.hour+j*3,y:a.y+(b.y-a.y)*(j/steps)});
    }
  }
  return [...byTime.values()].sort((a,b)=>a.x-b.x);
}
function sixHourRain(list){
  const rows=(Array.isArray(list)?list:[])
    .map(p=>({p,x:Date.parse(p.valid_time_utc||""),hour:num(p.forecast_hour)}))
    .filter(r=>Number.isFinite(r.x)&&r.hour!==null)
    .sort((a,b)=>a.hour-b.hour);
  const buckets=new Map();
  rows.forEach((r,i)=>{
    const amount=num(r.p.precipitation_6h_mm);
    if(amount===null)return;
    const inferredGap=r.hour-(i?rows[i-1].hour:0);
    const interval=num(r.p.precipitation_interval_hours)??inferredGap;
    if(interval<=0||Math.abs(6/interval-Math.round(6/interval))>1e-6)return;
    const bucketEnd=Math.ceil(r.hour/6)*6;
    const bucketStart=bucketEnd-6;
    const intervalStart=r.hour-interval;
    if(intervalStart<bucketStart-1e-6||r.hour>bucketEnd+1e-6)return;
    const bucket=buckets.get(bucketEnd)||{sum:0,hours:0,x:r.x+(bucketEnd-r.hour)*HOUR};
    bucket.sum+=amount;
    bucket.hours+=interval;
    buckets.set(bucketEnd,bucket);
  });
  return [...buckets.entries()]
    .filter(([,bucket])=>Math.abs(bucket.hours-6)<1e-6)
    .map(([hour,bucket])=>({x:bucket.x,hour,y:Math.round(bucket.sum*100)/100}))
    .sort((a,b)=>a.x-b.x);
}
function points(run,model,varKey){
  const v=VARS[varKey];
  let result;
  if(v.rain){
    // Compare rainfall over the same native six-hour accumulation window.
    // AIFS/AIGFS are six-hourly: do not manufacture three-hour half-totals.
    result=sixHourRain(run.forecast_6_hourly);
  }else if(model==="aifs"||model==="aigfs"){
    const source=Array.isArray(run.forecast_3_hourly)?run.forecast_3_hourly:[];
    const hasField=list=>Array.isArray(list)&&list.some(p=>num(p[v.field])!==null);
    if(v.upper&&!hasField(source)&&hasField(run.radiosonde_forecast_6_hourly)){
      const raw=run.radiosonde_forecast_6_hourly.map(p=>({
        valid_time_utc:p.valid_time_utc,forecast_hour:p.forecast_hour,__value:p[v.field]
      }));
      result=interpolateThreeHourly(raw);
    }else{
      result=source.map(p=>({
        x:Date.parse(p.valid_time_utc||""),
        hour:num(p.forecast_hour),
        y:num(p[v.field])
      }));
    }
  }else{
    const hasField=list=>Array.isArray(list)&&list.some(p=>num(p[v.field])!==null);
    const source=v.upper&&hasField(run.radiosonde_forecast_6_hourly)
      ?run.radiosonde_forecast_6_hourly:run.forecast_6_hourly;
    const raw=(Array.isArray(source)?source:[]).map(p=>({
      valid_time_utc:p.valid_time_utc,
      forecast_hour:p.forecast_hour,
      __value:p[v.field]
    }));
    result=interpolateThreeHourly(raw);
  }
  return result
    .filter(p=>Number.isFinite(p.x)&&p.hour>=3&&p.hour<=LEAD_LIMIT&&p.y!==null)
    .sort((a,b)=>a.x-b.x);
}
function latestFour(model){
  const runs=((state.data.models[model]&&state.data.models[model].runs)||[]).slice().sort((a,b)=>Date.parse(b.run_id_utc)-Date.parse(a.run_id_utc));
  return runs.slice(0,4);
}
// Round tick values; rain and wind axes never go below zero.
function niceScale(values,floor){
  let lo=Math.min(...values),hi=Math.max(...values);
  if(floor!==undefined)lo=floor;
  if(hi-lo<1){hi=lo+1;if(floor===undefined){lo-=1}}
  const raw=(hi-lo)/4,power=Math.pow(10,Math.floor(Math.log10(raw)));
  const step=[1,2,2.5,5,10].map(m=>m*power).find(m=>m>=raw);
  const start=Math.floor(lo/step)*step,end=Math.ceil(hi/step)*step;
  const ticks=[];
  for(let t=start;t<=end+step/2;t+=step)ticks.push(Math.round(t*100)/100);
  return {lo:start,hi:ticks[ticks.length-1],ticks,digits:Number.isInteger(step)?0:1};
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function chartVarLabel(id,key){
  return VARS[key].label;
}
function renderTabs(id){
  const holder=$(id+"-tabs");
  if(!holder.firstChild){
    holder.innerHTML=Object.entries(VARS).map(([key,v])=>'<button type="button" class="ai-tab" data-var="'+key+'">'+esc(chartVarLabel(id,key))+'</button>').join("");
    holder.addEventListener("click",ev=>{
      const button=ev.target.closest("button[data-var]");
      if(!button)return;
      state[id]=button.dataset.var;
      renderChart(id);
    });
  }
  holder.querySelectorAll("button").forEach(b=>{
    const active=b.dataset.var===state[id];
    b.classList.toggle("active",active);
    b.setAttribute("aria-pressed",String(active));
  });
}
function message(id,text){
  const chart=$(id+"-chart");
  chart.innerHTML='<div class="ai-error">'+esc(text)+'</div>';
  chart.__model=null;
  $(id+"-readout").textContent="—";
}
// Drawn at the container's real pixel width, so text stays 11 px on every screen.
function drawChart(id,series,v,ariaLabel){
  const chart=$(id+"-chart");
  const width=Math.max(260,Math.round(chart.clientWidth-(parseFloat(getComputedStyle(chart).paddingLeft)||0)*2)||600);
  const narrow=width<520;
  const height=narrow?240:300,left=v.digits===0?40:34,right=10,top=22,bottom=34;
  const plotW=width-left-right,plotH=height-top-bottom;
  const xs=[...new Set(series.flatMap(s=>s.points.map(p=>p.x)))].sort((a,b)=>a-b);
  const minX=xs[0],maxX=xs[xs.length-1];
  const scale=niceScale(series.flatMap(s=>s.points.map(p=>p.y)),v.floor);
  const xOf=x=>left+(x-minX)/Math.max(1,maxX-minX)*plotW;
  const yOf=y=>top+(scale.hi-y)/(scale.hi-scale.lo)*plotH;
  let svg='<svg width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+esc(ariaLabel)+'" tabindex="0">';
  scale.ticks.forEach(t=>{
    const y=yOf(t).toFixed(1);
    svg+='<line x1="'+left+'" x2="'+(width-right)+'" y1="'+y+'" y2="'+y+'" stroke="rgba(180,210,225,.14)"/>';
    svg+='<text x="'+(left-6)+'" y="'+(Number(y)+4)+'" fill="#93aebb" font-size="11" text-anchor="end">'+esc(fmt(t,scale.digits))+'</text>';
  });
  // Day marks at local (UTC+3) midnight, thinned until the labels fit.
  const midnights=[];
  for(let t=Math.ceil((minX+3*HOUR)/(24*HOUR))*24*HOUR-3*HOUR;t<=maxX;t+=24*HOUR)midnights.push(t);
  const every=Math.max(1,Math.ceil(midnights.length/(plotW/40)));
  midnights.forEach((t,i)=>{
    const x=xOf(t).toFixed(1);
    svg+='<line x1="'+x+'" x2="'+x+'" y1="'+top+'" y2="'+(top+plotH)+'" stroke="rgba(180,210,225,.09)"/>';
    if(i%every===0&&Number(x)>left+10&&Number(x)<width-right-10){
      svg+='<text x="'+x+'" y="'+(height-19)+'" fill="#93aebb" font-size="11" text-anchor="middle">'+esc(trTime(t,{day:"2-digit"}))+'</text>';
      svg+='<text x="'+x+'" y="'+(height-6)+'" fill="#7891a0" font-size="10" text-anchor="middle">'+esc(trTime(t,{weekday:"short"}))+'</text>';
    }
  });
  series.slice().reverse().forEach(s=>{
    const d=s.points.map((p,i)=>(i?"L":"M")+xOf(p.x).toFixed(1)+" "+yOf(p.y).toFixed(1)).join(" ");
    svg+='<path d="'+d+'" fill="none" stroke="'+s.color+'" stroke-width="'+s.width+'" stroke-linecap="round" stroke-linejoin="round"'+(s.dash?' stroke-dasharray="6 4"':'')+'/>';
    if(!narrow&&!s.dash)s.points.forEach(p=>{svg+='<circle cx="'+xOf(p.x).toFixed(1)+'" cy="'+yOf(p.y).toFixed(1)+'" r="2.2" fill="'+s.color+'"/>'});
  });
  svg+='<text x="2" y="12" fill="#c8d9e1" font-size="11" font-weight="700">'+esc(v.unit)+'</text>';
  svg+='<line class="ai-cross" y1="'+top+'" y2="'+(top+plotH)+'" stroke="#eaf5f8" stroke-dasharray="3 3" visibility="hidden"/>';
  svg+='<g class="ai-markers"></g></svg>';
  chart.innerHTML=svg;
  chart.__model={series,v,xs,xOf,yOf,width,index:null};
}
// One shared valid time for all lines. A line with no value at that exact time
// shows a dash instead of borrowing a neighbouring hour.
function select(id,index){
  const chart=$(id+"-chart"),m=chart.__model;
  if(!m)return;
  m.index=Math.max(0,Math.min(m.xs.length-1,index));
  const at=m.xs[m.index],x=m.xOf(at).toFixed(1);
  const cross=chart.querySelector(".ai-cross");
  cross.setAttribute("x1",x);cross.setAttribute("x2",x);cross.setAttribute("visibility","visible");
  let markers="";
  const rows=m.series.map(s=>{
    const point=s.points.find(p=>p.x===at);
    if(point)markers+='<circle cx="'+x+'" cy="'+m.yOf(point.y).toFixed(1)+'" r="4" fill="'+s.color+'" stroke="#f7fdff" stroke-width="1.2"/>';
    return '<span class="ai-row"><i style="background:'+s.color+'"></i>'+esc(s.name)+' <b>'+(point?fmt(point.y,m.v.digits)+' '+esc(m.v.unit):'—')+'</b></span>';
  }).join("");
  chart.querySelector(".ai-markers").innerHTML=markers;
  $(id+"-readout").innerHTML='<strong>'+esc(trTime(at,{weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}))+' TSİ</strong><span class="ai-rows">'+rows+'</span>';
}
function bindChart(id){
  const chart=$(id+"-chart");
  const pick=ev=>{
    const m=chart.__model,svg=chart.querySelector("svg");
    if(!m||!svg)return;
    const svgX=ev.clientX-svg.getBoundingClientRect().left;
    let best=0;
    m.xs.forEach((x,i)=>{if(Math.abs(m.xOf(x)-svgX)<Math.abs(m.xOf(m.xs[best])-svgX))best=i});
    select(id,best);
  };
  chart.addEventListener("pointerdown",pick);
  chart.addEventListener("pointermove",pick);
  chart.addEventListener("keydown",ev=>{
    if(!chart.__model||(ev.key!=="ArrowLeft"&&ev.key!=="ArrowRight"))return;
    ev.preventDefault();
    const current=chart.__model.index??0;
    select(id,current+(ev.key==="ArrowRight"?1:-1));
  });
}
function paint(id,series,aria){
  const kept=$(id+"-chart").__model;
  const at=kept&&kept.index!==null?kept.xs[kept.index]:null;
  drawChart(id,series,VARS[state[id]],aria);
  const m=$(id+"-chart").__model;
  const again=at===null?-1:m.xs.indexOf(at);
  if(again>=0)select(id,again);
  else $(id+"-readout").textContent="Değerleri görmek için grafiğe dokunun veya üzerinde gezinin.";
}
function sourceOf(model){return model==="aifs"||model==="aigfs"?"ai":model}
function unavailable(model){
  if(!state.answered[sourceOf(model)])return MODEL_NAMES[model]+" verisi yükleniyor…";
  return MODEL_NAMES[model]+(state.failed[sourceOf(model)]
    ?" verisi şu anda alınamadı; 5 dakika içinde yeniden denenecek."
    :" için tahmin verisi bulunamadı.");
}
function renderCycles(model){
  renderTabs(model);
  const runs=latestFour(model);
  const key=state[model],v=VARS[key];
  $(model+"-status").textContent=runs.length?runs.length+" döngü · son: "+runLabel(runs[0]):"Veri yok";
  // Anchor every cycle to the newest run's first valid time and stop at its
  // last valid time. Older cycles are clipped to this exact valid-time window,
  // so their earlier starts never shift the comparison chart to the left.
  const newestPoints=runs.length?points(runs[0],model,key):[];
  const windowStart=newestPoints.length?newestPoints[0].x:null;
  const windowEnd=newestPoints.length?newestPoints[newestPoints.length-1].x:null;
  const series=runs.map((run,i)=>({
    name:(i===0?"En yeni · ":"")+runLabel(run),
    points:points(run,model,key).filter(p=>
      (windowStart===null||p.x>=windowStart)&&(windowEnd===null||p.x<=windowEnd)
    ),
    color:COLORS[i],width:i===0?3:1.6,dash:i>0
  })).filter(s=>s.points.length);
  $(model+"-legend").innerHTML=series.map(s=>'<span><i style="background:'+s.color+'"></i>'+esc(s.name)+'</span>').join("");
  if(!series.length){message(model,runs.length?"Seçilen değişken için veri yok.":unavailable(model));return}
  paint(model,series,MODEL_NAMES[model]+" "+chartVarLabel(model,key)+" dört döngü karşılaştırması");
}
function renderPair(pair){
  renderTabs(pair);
  const key=state[pair],v=VARS[key];
  const found=PAIRS[pair].map(model=>{
    const run=latestFour(model)[0];
    return {model,run,points:run?points(run,model,key):[]};
  });
  $(pair+"-legend").innerHTML=found.filter(s=>s.run).map(s=>'<span><i style="background:'+MODEL_COLORS[s.model]+'"></i>'+esc(MODEL_NAMES[s.model])+' · '+esc(runLabel(s.run))+'</span>').join("");
  const missing=found.find(s=>!s.points.length);
  if(missing){
    $(pair+"-status").textContent="Kıyas hazır değil";
    message(pair,missing.run?MODEL_NAMES[missing.model]+" verisinde bu değişken henüz yok.":unavailable(missing.model));
    return;
  }
  // Only valid times present in both forecasts.
  const times=found.map(s=>new Set(s.points.map(p=>p.x)));
  const series=found.map(s=>({
    name:MODEL_NAMES[s.model],points:s.points.filter(p=>times.every(set=>set.has(p.x))),color:MODEL_COLORS[s.model],width:2.4,dash:false
  }));
  if(series[0].points.length<2){
    $(pair+"-status").textContent="Kıyas hazır değil";
    message(pair,"İki modelin ortak geçerlilik saati bulunamadı.");
    return;
  }
  $(pair+"-status").textContent=series[0].points.length+" ortak geçerlilik saati";
  paint(pair,series,series[0].name+" ve "+series[1].name+" "+v.label+" kıyası");
}
function renderChart(id){PAIRS[id]?renderPair(id):renderCycles(id)}
function renderAllCharts(){[...Object.keys(PAIRS),...MODELS].forEach(renderChart)}

function tableNum(value){
  return value===null||value===undefined||value===""||!Number.isFinite(Number(value))?null:Number(value);
}
function interpolateRgb(value,stops){
  const v=Number(value);
  if(!Number.isFinite(v))return "";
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
  return "";
}
function snowlnTextColor(value){
  return interpolateRgb(value,[
    [0,[168,85,247]],[100,[168,85,247]],[200,[192,132,252]],[300,[167,139,250]],
    [500,[129,140,248]],[750,[59,130,246]],[1000,[14,165,233]],[1500,[6,182,212]],
    [2000,[20,184,166]],[2500,[34,197,94]],[3000,[132,204,22]],[3500,[234,179,8]],
    [4000,[249,115,22]],[5000,[220,38,38]]
  ]);
}
function isSnowSetup(t850,wetbulbValue,snowline){
  return t850!==null&&wetbulbValue!==null&&snowline!==null&&
    t850>=-11&&t850<=-9&&wetbulbValue>=-0.5&&wetbulbValue<=0.5&&snowline>=0&&snowline<=100;
}
function wetBulbTextColor(value){
  const v=Number(value);
  if(!Number.isFinite(v))return "";
  if(v===0)return "rgb(168,85,247)";
  const stops=v<0?[
    [-30,[153,27,27]],[-20,[185,28,28]],[-10,[220,38,38]],[-5,[239,68,68]],
    [-1,[248,113,113]],[-0.5,[168,85,247]],[-0.1,[168,85,247]]
  ]:[
    [0,[168,85,247]],[0.5,[168,85,247]],[1,[99,102,241]],[1.5,[79,100,246]],
    [2,[59,130,246]],[5,[37,99,235]],[10,[29,78,216]],[20,[30,64,175]],[30,[30,58,138]]
  ];
  if(v<0&&v<=stops[0][0])return "rgb("+stops[0][1].join(",")+")";
  if(v>0&&v>=stops[stops.length-1][0])return "rgb("+stops[stops.length-1][1].join(",")+")";
  for(let i=1;i<stops.length;i++){
    const [upperValue,upperColor]=stops[i], [lowerValue,lowerColor]=stops[i-1];
    if(v<=upperValue){
      const t=(v-lowerValue)/(upperValue-lowerValue);
      const rgb=lowerColor.map((channel,index)=>Math.round(channel+(upperColor[index]-channel)*t));
      return "rgb("+rgb.join(",")+")";
    }
  }
  return v<0?"rgb(252,165,165)":"rgb(30,58,138)";
}
function t850TextColor(value){
  return interpolateRgb(value,[
    [-40,[30,58,138]],[-30,[37,99,235]],[-20,[59,130,246]],[-15,[96,165,250]],
    [-12,[129,140,248]],[-11,[168,85,247]],[-9,[168,85,247]],[-8,[216,180,254]],
    [-5,[232,121,249]],[0,[244,114,182]],[5,[251,146,60]],[10,[239,68,68]],
    [15,[185,28,28]],[20,[127,29,29]]
  ]);
}
function windTextColor(value){
  const v=Number(value);
  if(!Number.isFinite(v))return "";
  return interpolateRgb(v,[
    [0,[156,163,175]],[10,[34,197,94]],[20,[250,204,21]],[30,[236,72,153]],[40,[168,85,247]]
  ]);
}
function metricTextColor(field,value){
  const v=Number(value);
  if(!Number.isFinite(v))return "";
  if(field==="wetbulb")return wetBulbTextColor(v);
  if(field==="t850")return t850TextColor(v);
  if(field==="wind")return windTextColor(v);
  let min,max,hueStart,hueEnd;
  if(field==="t2m"){min=-10;max=35;hueStart=220;hueEnd=5;}
  else if(field==="precip"){if(v<=0)return "hsl(205 18% 68%)";min=0.1;max=40;hueStart=205;hueEnd=285;}
  else if(field==="rh2m"){min=0;max=100;hueStart=28;hueEnd=210;}
  else return "";
  const t=Math.max(0,Math.min(1,(v-min)/(max-min)));
  const hue=hueStart+(hueEnd-hueStart)*t;
  return "hsl("+hue.toFixed(1)+" 78% 72%)";
}
function wetbulb(tempC,humidityPercent){
  if(!Number.isFinite(tempC)||!Number.isFinite(humidityPercent)||
     tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100)return null;
  if(humidityPercent===100)return tempC;
  const rh=Math.min(humidityPercent,99);
  const value=tempC*Math.atan(0.151977*Math.sqrt(rh+8.313659))
    +Math.atan(tempC+rh)-Math.atan(rh-1.676331)
    +0.00391838*Math.pow(rh,1.5)*Math.atan(0.023101*rh)-4.686035;
  return Number.isFinite(value)?Math.min(tempC,value):null;
}
function displayTable(value,digits=1){
  return value===null?"—":Number(value).toLocaleString("en-GB",{minimumFractionDigits:digits,maximumFractionDigits:digits});
}
function valueCell(value,field,digits=1,snowSetup=false,noPrecipitation=false,title=""){
  if(value===null)return '<span class="meteopt-value">—</span>';
  const snowSetupField=field==="t850"||field==="wetbulb"||field==="snowln";
  const noPrecipField=field==="wetbulb"||field==="snowln";
  const textColor=noPrecipitation&&noPrecipField
    ?"rgb(156,163,175)"
    :(snowSetup&&snowSetupField
      ?"rgb(168,85,247)"
      :(field==="snowln"?snowlnTextColor(value):metricTextColor(field,value)));
  const titleAttr=title?' title="'+String(title).replace(/&/g,"&amp;").replace(/"/g,"&quot;")+'"':"";
  return '<span class="meteopt-value"'+titleAttr+' style="color:'+textColor+'">'+displayTable(value,digits)+'</span>';
}
function windValueCell(speed,direction,digits=0){
  if(speed===null)return '<span class="meteopt-value">—</span>';
  const textColor=metricTextColor("wind",speed);
  const rawBearing=direction===null?NaN:Number(direction);
  const bearing=Number.isFinite(rawBearing)?((rawBearing%360)+360)%360:null;
  const travel=bearing===null?null:(bearing+180)%360;
  const arrow=travel===null?"":'<span class="meteopt-wind-arrow" style="--wind-angle:'+travel+'deg" title="Rüzgârın gidiş yönü '+Math.round(travel)+'°" aria-label="Rüzgârın gidiş yönü '+Math.round(travel)+'°">↑</span>';
  return '<span class="meteopt-value meteopt-wind-value" style="color:'+textColor+'">'+displayTable(speed,digits)+arrow+'</span>';
}
function tableDate(validTime,runId,step){
  const d=validTime?new Date(validTime):new Date(new Date(runId).getTime()+step*3600000);
  if(!Number.isFinite(d.getTime()))return "—";
  // Shared product rule: display the UTC forecast clock directly as TSİ.
  // A 12Z run's F003 (15Z) must read 15:00 TSİ, not 18:00 TSİ.
  const tz={timeZone:"UTC"};
  const day=new Intl.DateTimeFormat("tr-TR",{...tz,day:"2-digit"}).format(d);
  const month=new Intl.DateTimeFormat("tr-TR",{...tz,month:"2-digit"}).format(d);
  const weekday=new Intl.DateTimeFormat("tr-TR",{...tz,weekday:"short"}).format(d);
  const hour=new Intl.DateTimeFormat("tr-TR",{...tz,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(d);
  return day+"/"+month+" "+weekday+" "+hour+" TSİ";
}
function tableRunLabel(run){
  const d=new Date(run?.run_id_utc||"");
  if(!Number.isFinite(d.getTime()))return "—";
  return new Intl.DateTimeFormat("en-GB",{
    timeZone:"UTC",weekday:"short",day:"numeric",month:"short",year:"numeric",hour:"2-digit",hourCycle:"h23"
  }).format(d)+"Z";
}
function tableTsLabel(value){
  const d=new Date(value||"");
  if(!Number.isFinite(d.getTime()))return "—";
  return new Intl.DateTimeFormat("tr-TR",{
    timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
  }).format(d)+" TSİ";
}
function tableRuns(model){
  // Keep each available cycle selectable while the three-hour data is backfilled.
  return latestFour(model);
}
function renderAiTable(model,run){
  const body=$("ai-table-body"),status=$("ai-table-status");
  if(!body||!status)return;
  const points=(run&&Array.isArray(run.forecast_3_hourly)?run.forecast_3_hourly:[])
    .filter(p=>Number(p.forecast_hour)>0&&Number(p.forecast_hour)<=TABLE_LIMIT&&Number(p.forecast_hour)%3===0)
    .sort((a,b)=>Number(a.forecast_hour)-Number(b.forecast_hour));
  $("ai-table-run").textContent=run?MODEL_NAMES[model]+" · Run: "+tableRunLabel(run):"Model döngüsü bekleniyor";
  const precipitationHeading=$("ai-table-precip-heading");
  if(precipitationHeading){
    precipitationHeading.textContent="Prec. (6h)";
    precipitationHeading.title="AIFS/AIGFS yağışı modelin yerel 6 saatlik birikimidir; F003, F009 gibi ara satırlarda yağış gösterilmez.";
  }
  $("ai-table-updated").textContent=state.data?.checked_at_utc
    ?"Veri kontrolü: "+tableTsLabel(state.data.checked_at_utc)
    :(state.data?.generated_at_utc?"Veri yayını: "+tableTsLabel(state.data.generated_at_utc):"Veri kontrolü bekleniyor");
  if(!points.length){
    body.innerHTML='<tr><td colspan="10" class="meteopt-table-empty">Bu döngünün 3 saatlik tahmin verisi henüz hazır değil. Worker arşivi güncellendiğinde 60 satır burada görünecek.</td></tr>';
    status.textContent=run?"3 saatlik veri bekleniyor · "+runLabel(run):"Tahmin döngüsü bulunamadı";
    return;
  }
  const nativeRain=new Map((Array.isArray(run.forecast_6_hourly)?run.forecast_6_hourly:[])
    .map(point=>[Number(point.forecast_hour),tableNum(point.precipitation_6h_mm)]));
  body.innerHTML=points.map(p=>{
    const t2=tableNum(p.temperature_2m_c);
    const lead=Number(p.forecast_hour);
    const precip=tableNum(p.precipitation_6h_mm)!==null
      ?tableNum(p.precipitation_6h_mm)
      :(lead%6===0?(nativeRain.get(lead)??null):null);
    const wind10=tableNum(p.wind_speed_10m_kmh);
    const t850=tableNum(p.temperature_850hpa_c);
    const wind850=tableNum(p.wind_speed_850hpa_kmh);
    const rh=tableNum(p.humidity_2m_percent);
    const snowline=tableNum(p.snowln_m);
    const wetBulb=wetbulb(t2,rh);
    const snowSetup=isSnowSetup(t850,wetBulb,snowline);
    const noPrecipitation=precip!==null&&Number(precip.toFixed(1))===0;
    const values=[
      valueCell(t2,"t2m",1,false,false,
        p.temperature_2m_source==="adjacent_hour_estimate"
          ?"AIGFS: eksik 2 m sıcaklığı komşu geçerli model zamanlarından interpolasyonla veya en yakın geçerli adımla tamamlandı; doğrudan T.2m alanı değil."
          :String(p.temperature_2m_source||"").includes("_near_surface_estimate")
            ?"AIGFS: "+String(p.temperature_2m_source).split("hPa")[0]+" hPa sıcaklığından yükseklik farkı düzeltilerek türetilmiş yaklaşık yüzey sıcaklığı."
            :""),
      valueCell(precip,"precip",1),
      windValueCell(wind10,tableNum(p.wind_direction_10m_deg),0),
      valueCell(t850,"t850",1,snowSetup),
      windValueCell(wind850,tableNum(p.wind_direction_850hpa_deg),0),
      valueCell(rh,"rh2m",0,false,false,
        String(p.humidity_2m_source||"").includes("_near_surface_estimate")
          ?"AIGFS: "+String(p.humidity_2m_source).split("hPa")[0]+" hPa bağıl neminden türetilmiş yaklaşık yüzey nemi; doğrudan RH.2m alanı değildir."
          :""),
      valueCell(wetBulb,"wetbulb",1,snowSetup,noPrecipitation),
      valueCell(snowline,"snowln",0,snowSetup,noPrecipitation)
    ];
    return '<tr>'+
      '<td class="step">F'+String(p.forecast_hour).padStart(3,"0")+'</td>'+
      '<td>'+tableDate(p.valid_time_utc,run.run_id_utc,Number(p.forecast_hour))+'</td>'+
      values.map(value=>'<td>'+value+'</td>').join("")+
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
    const active=b.dataset.model===model;
    b.classList.toggle("active",active);
    b.setAttribute("aria-pressed",active?"true":"false");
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
function normalizeRuns(list){
  const byId=new Map();
  (Array.isArray(list)?list:[]).forEach(run=>{
    if(run&&run.run_id_utc&&Array.isArray(run.forecast_6_hourly)&&run.forecast_6_hourly.length){
      byId.set(Date.parse(run.run_id_utc),run);
    }
  });
  return [...byId.entries()].sort((a,b)=>b[0]-a[0]).slice(0,4).map(e=>e[1]);
}
async function fetchJson(url){
  const options={cache:"no-store"};
  if(window.AbortSignal&&AbortSignal.timeout)options.signal=AbortSignal.timeout(25000);
  const response=await fetch(url,options);
  if(!response.ok)throw new Error("HTTP "+response.status+" · "+url);
  return response.json();
}
// Every source is applied on its own: one outage leaves the other models on
// screen, and a failed refresh keeps the last good data.
function apply(source,doc){
  if(source==="ai"){
    const samePoint=doc&&doc.location&&
      Math.abs(Number(doc.location.latitude)-AI_MODEL_POINT.latitude)<1e-8&&
      Math.abs(Number(doc.location.longitude)-AI_MODEL_POINT.longitude)<1e-8;
    if(doc?.schema!=="istanbul-ai-model-runs.v2"||!samePoint){
      throw new Error("AIFS/AIGFS verisi ortak İstanbul koordinatına ait değil");
    }
    if(!doc.models)throw new Error("AI verisi boş");
    ["aifs","aigfs"].forEach(model=>{
      const runs=normalizeRuns(doc.models[model]&&doc.models[model].runs);
      if(runs.length)state.data.models[model]={runs};
    });
    state.data.checked_at_utc=doc.checked_at_utc||null;
    state.data.generated_at_utc=doc.generated_at_utc||null;
  }else{
    const runs=normalizeRuns(doc.runs);
    if(!runs.length)throw new Error(source+" verisi boş");
    state.data.models[source]={runs};
  }
}
function signature(){
  return MODELS.map(model=>latestFour(model).map(run=>[run.run_id_utc,run.published_at_utc||run.updated_at_utc||run.table_enrichment_checked_at_utc||"",
    run.forecast_6_hourly.length,(run.radiosonde_forecast_6_hourly||[]).length,(run.forecast_3_hourly||[]).length].join("/")).join()).join("|")
    +"|"+Object.keys(state.failed).join()+"|"+Object.keys(state.answered).join();
}
let drawn="",loading=false,loadedAt=0;
function refreshView(){
  const next=signature();
  const changed=next!==drawn;
  drawn=next;
  if(changed){renderAllCharts();bindAiTableControls();renderAiTableControls()}
  else if($("ai-table-updated")&&state.data.checked_at_utc){
    $("ai-table-updated").textContent="Veri kontrolü: "+tableTsLabel(state.data.checked_at_utc);
  }
  const newest=latestFour("aifs")[0];
  const warning=$("ai-page-status");
  const problems=[];
  if(Object.keys(state.failed).length)problems.push("Bazı veri kaynakları şu anda yanıt vermiyor; mevcut veriler gösteriliyor.");
  if(newest&&Date.now()-Date.parse(newest.run_id_utc)>STALE_HOURS*HOUR)problems.push("Yeni AIFS çalışması gecikiyor.");
  warning.textContent=problems.join(" ");
  warning.hidden=!problems.length;
}
async function load(){
  if(loading)return;
  loading=true;
  const apiBase=window.ISTANBUL_GFS_API_BASE||window.location.origin;
  try{
    // Show each source as soon as it answers instead of waiting for the slowest.
    await Promise.all(Object.entries(SOURCES).map(async([source,path])=>{
      try{
        apply(source,await fetchJson(apiBase+path));
        delete state.failed[source];
      }catch(error){
        console.warn("Model verisi alınamadı:",source,error);
        state.failed[source]=true;
        if(source==="ai"&&!latestFour("aifs").length){
          try{apply("ai",await fetchJson(FALLBACK_AI_URL))}catch(_){}
        }
      }
      state.answered[source]=true;
      refreshView();
    }));
    loadedAt=Date.now();
  }finally{
    loading=false;
  }
}
[...Object.keys(PAIRS),...MODELS].forEach(bindChart);
let lastWidth=window.innerWidth,resizeTimer=0;
window.addEventListener("resize",()=>{
  if(window.innerWidth===lastWidth)return; // mobile toolbars only change the height
  lastWidth=window.innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer=setTimeout(renderAllCharts,150);
});
load();
setInterval(()=>{if(!document.hidden)load()},5*60*1000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden&&Date.now()-loadedAt>60000)load()});
})();
