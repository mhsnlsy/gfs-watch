// Top-of-page quick summary: Şimdi / Bugün / Yarın / Hafta sonu.
// Forecast min/max come from the ECMWF daily summary already loaded by home-app.js; today's
// min/max also include the selected station's observed readings, so a cold night that has already
// happened is not hidden by the model. "Şimdi" mirrors the station card (DOM), no extra requests.
(function(){
  const root=document.getElementById("day-summary");
  if(!root)return;
  const TZ="Europe/Istanbul";
  const DAY=["Pazar","Pazartesi","Salı","Çarşamba","Perşembe","Cuma","Cumartesi"];
  const DAY_SHORT=["Paz","Pzt","Sal","Çar","Per","Cum","Cmt"];
  let daily=[],observed=[];
  const dateKey=ms=>{
    const p=new Intl.DateTimeFormat("en-CA",{timeZone:TZ,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(ms));
    const g=t=>p.find(x=>x.type===t).value;
    return g("year")+"-"+g("month")+"-"+g("day");
  };
  const addDays=(key,n)=>{const d=new Date(key+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);};
  const weekday=key=>new Date(key+"T12:00:00Z").getUTCDay();
  const esc=v=>String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const deg=v=>{const r=Math.round(v);return (Object.is(r,-0)?0:r)+"°";};
  const mm=v=>(Math.round(v*10)/10).toLocaleString("tr-TR",{minimumFractionDigits:v>=10||Number.isInteger(Math.round(v*10)/10)?0:1,maximumFractionDigits:1});
  const icon=rain=>rain>=5?"🌧️":rain>=1?"🌦️":"⛅";
  const text=id=>{const el=document.getElementById(id);return el?el.textContent.replace(/\s+/g," ").trim():"";};
  const byDate=key=>daily.find(d=>d&&d.date_istanbul===key);
  const finite=v=>typeof v==="number"&&Number.isFinite(v);

  // Today's observed extremes (Istanbul calendar day) of the selected station.
  function observedToday(todayKey){
    let lo=null,hi=null;
    observed.forEach(s=>{
      const t=Date.parse(s.fetched_at_utc||s.observed_at_utc||s.logged_at_utc||"");
      const v=s.temperature_2m_c===null||s.temperature_2m_c===undefined||s.temperature_2m_c===""?NaN:Number(s.temperature_2m_c);
      if(!Number.isFinite(t)||!Number.isFinite(v)||dateKey(t)!==todayKey)return;
      if(lo===null||v<lo)lo=v;
      if(hi===null||v>hi)hi=v;
    });
    return {lo,hi};
  }
  function dayRow(item,label,extra){
    if(!item)return '<div class="ds-row ds-row-empty"><span class="ds-day">'+esc(label)+'</span><span class="ds-temp">—</span></div>';
    const rain=finite(item.precipitation_total_mm)?item.precipitation_total_mm:0;
    const lo=extra&&finite(extra.lo)?Math.min(item.temperature_min_c,extra.lo):item.temperature_min_c;
    const hi=extra&&finite(extra.hi)?Math.max(item.temperature_max_c,extra.hi):item.temperature_max_c;
    const rainHtml=rain>=0.2?'<span class="ds-rain'+(rain>=21?" ds-rain-heavy":"")+'">☂ '+esc(mm(rain))+' mm</span>':'<span class="ds-rain ds-rain-none">Kuru</span>';
    return '<div class="ds-row"><span class="ds-day">'+esc(label)+'</span><span class="ds-icon" aria-hidden="true">'+icon(rain)+'</span><span class="ds-temp"><strong>'+deg(hi)+'</strong><span class="ds-min">'+deg(lo)+'</span></span>'+rainHtml+'</div>';
  }
  function box(title,body,cls){
    return '<article class="ds-box'+(cls?" "+cls:"")+'"><div class="ds-title">'+esc(title)+'</div>'+body+'</article>';
  }
  function render(){
    const todayKey=dateKey(Date.now());
    const tomorrowKey=addDays(todayKey,1);
    const obs=observedToday(todayKey);

    const temp=text("temperature")||"—°";
    const feels=text("feels-like");
    const rainNow=text("rain-brief-current");
    const symbol=text("weather-symbol")||"⛅";
    const station=text("station-card-title").split("·")[0].trim();
    const now=box("Şimdi",
      '<div class="ds-now"><span class="ds-now-temp">'+esc(temp)+'</span><span class="ds-now-icon" aria-hidden="true">'+esc(symbol)+'</span></div>'+
      '<div class="ds-note">'+(feels?"Hissedilen "+esc(feels)+" · ":"")+esc(rainNow||"Yağış durumu bekleniyor")+'</div>'+
      (station?'<div class="ds-sub">'+esc(station)+'</div>':""),"ds-box-now");

    const today=box("Bugün · "+DAY[weekday(todayKey)],dayRow(byDate(todayKey),DAY_SHORT[weekday(todayKey)],obs)+'<div class="ds-sub">Gerçekleşen + tahmin</div>');
    const tomorrow=box("Yarın · "+DAY[weekday(tomorrowKey)],dayRow(byDate(tomorrowKey),DAY_SHORT[weekday(tomorrowKey)])+'<div class="ds-sub">ECMWF tahmini</div>');

    // Weekend: the current/upcoming Saturday and Sunday (Saturday is skipped once it has passed).
    const wd=weekday(todayKey);
    const sat=wd===0?addDays(todayKey,-1):addDays(todayKey,(6-wd+7)%7);
    const weekendKeys=[sat,addDays(sat,1)].filter(k=>k>=todayKey);
    const weekendRows=weekendKeys.map(k=>dayRow(byDate(k),DAY_SHORT[weekday(k)]+" "+k.slice(8)+"."+k.slice(5,7),k===todayKey?obs:null)).join("");
    const weekend=box("Hafta sonu",weekendRows+'<div class="ds-sub">ECMWF tahmini</div>');

    root.innerHTML=now+today+tomorrow+weekend;
    root.dataset.ready=daily.length?"1":"0";
  }
  let queued=false;
  function schedule(){if(queued)return;queued=true;requestAnimationFrame(()=>{queued=false;render();});}
  window.GFSDaySummary={
    setDaily(items){daily=Array.isArray(items)?items:[];schedule();},
    setObserved(samples){observed=Array.isArray(samples)?samples:[];schedule();}
  };
  ["temperature","feels-like","weather-symbol","rain-brief-current","station-card-title"].forEach(id=>{
    const el=document.getElementById(id);
    if(el&&typeof MutationObserver==="function")new MutationObserver(schedule).observe(el,{childList:true,characterData:true,subtree:true});
  });
  // Midnight rollover: re-render every few minutes so Bugün/Yarın follow the calendar.
  setInterval(schedule,300000);
  schedule();
})();
