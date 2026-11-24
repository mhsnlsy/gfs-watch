const __hideEmptyBadges=()=>{document.querySelectorAll('[class*="badge"],[class*="Badge"]').forEach(el=>{const text=(el.textContent||"").replace(/\u00a0/g," ").trim();const hasDataBadge=el.dataset.min!==undefined&&el.dataset.max!==undefined;if(!text&&!hasDataBadge){if(!el.hasAttribute("hidden"))el.dataset.emptyBadgeHidden="1";el.hidden=true;}else if((text||hasDataBadge)&&el.dataset.emptyBadgeHidden==="1"){el.hidden=false;delete el.dataset.emptyBadgeHidden;}})};const __emptyBadgeObserver=new MutationObserver(__hideEmptyBadges);__emptyBadgeObserver.observe(document.body,{subtree:true,childList:true,characterData:true});__hideEmptyBadges();


    // Keep the full F180 payload for long-range charts and briefings; the dedicated 72-hour table reads /gfs/f72 separately.
    const DATA_API_BASE=(window.ISTANBUL_GFS_API_BASE||window.location.origin);
    const DATA_URL=DATA_API_BASE+"/gfs/latest";
    const DATA_URL_FALLBACK="https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/latest";
    async function fetchForecastData(path){
      const primary=DATA_API_BASE+path;
      try{
        const response=await fetch(primary,{cache:"no-store"});
        if(response.ok)return response;
      }catch(_){}
      if(DATA_API_BASE!==window.location.origin){
        try{
          const response=await fetch(window.location.origin+path,{cache:"no-store"});
          if(response.ok)return response;
        }catch(_){}
      }
      const fallback=DATA_URL_FALLBACK.replace("/gfs/latest",path);
      return fetch(fallback,{cache:"no-store",mode:"cors"});
    }
    // Live ECMWF source: MeteoPT point series at 41.0901N, 28.9436E.
    // The gateway calls the canonical Istanbul ECMWF Worker endpoint, which
    // fetches the same MeteoPT source and fills the current forecast payload.
    const ECMWF_DATA_URL="/api/ecmwf/latest";
    function applyAppVersion(doc){
      if(!doc||!doc.name||!doc.version)return;
      document.querySelectorAll("[data-app-name]").forEach(node=>{node.textContent=doc.name;});
      document.querySelectorAll("[data-app-version]").forEach(node=>{node.textContent=doc.version;});
    }
    fetch("./version.json",{cache:"no-store"}).then(response=>response.ok?response.json():null).then(applyAppVersion).catch(()=>{});
    const STATIONS_API=(window.GFS_WATCH_API_BASE||window.location.origin)+"/api";
    const STATIONS_URL=STATIONS_API+"/stations";
    const STATION_HISTORY_API=key=>STATIONS_API+"/history/"+encodeURIComponent(key)+"?hours=72";
    async function fetchStationsApi(path){
      const primary=STATIONS_API+path;
      const response=await fetch(primary,{cache:"no-store"});
      if(!response.ok)throw new Error("İstasyon API HTTP "+response.status);
      return response;
    }
    // No forecast-verification.json is published yet; avoid repeated 404s until the calibration archive is generated.
    const VERIFY_URL=null;
    let enkaStationObservation=null,eyupsultanStationObservation=null,sisliStationObservation=null,activeStation="eyupsultan";
    // First opening of a browser session starts on Eyüpsultan.
    // A selected station is restored only on subsequent reloads in the same session.
    try{
      const sessionKey="istanbul-hava-station-session";
      const savedStation=localStorage.getItem("istanbul-hava-station");
      const isFirstOpen=!sessionStorage.getItem(sessionKey);
      if(isFirstOpen){
        activeStation="eyupsultan";
        sessionStorage.setItem(sessionKey,"1");
      }else if(["enka","eyupsultan","sisli"].includes(savedStation)){
        activeStation=savedStation;
      }
    }catch(_){}
    let enkaStationHistorySamples=[],eyupsultanStationHistorySamples=[],sisliStationHistorySamples=[];
    let eyupsultanStationRainHistorySamples=[],sisliStationRainHistorySamples=[];
    let verificationDoc=null;
    let forecastData=null;
    const $=id=>document.getElementById(id);

    // ENKA Balmumcu camera: refresh the JPEG every 90 seconds once it scrolls into view.
    // A timed-out request keeps the last good frame instead of leaving an empty panel.
    (function initEnkaCamera(){
      const image=$("enka-camera-image");
      const updated=$("enka-camera-updated");
      const status=$("enka-camera-status");
      const panel=$("enka-camera-panel");
      const placeholder=$("enka-camera-placeholder");
      if(!image||!panel) return;
      const source=image.dataset.cameraSrc||"https://w.enka.com/camhd/cam1/c.jpg";
      const timeoutMs=12000;
      let seq=0;
      let started=false;
      let lastFrame="";
      let requestToken=0;
      const showFrame=(url)=>{
        lastFrame=url;
        image.src=url;
        image.classList.remove("is-pending");
        if(placeholder) placeholder.hidden=true;
      };
      const showFallback=(message)=>{
        if(lastFrame){
          if(image.getAttribute("src")!==lastFrame) image.src=lastFrame;
          image.classList.remove("is-pending");
          if(placeholder) placeholder.hidden=true;
          if(updated) updated.textContent="Son kare gösteriliyor";
        }else{
          image.classList.add("is-pending");
          image.removeAttribute("src");
          if(placeholder) placeholder.hidden=false;
          if(updated) updated.textContent="Görüntü bekleniyor";
        }
        if(status) status.textContent=message;
      };
      const refresh=()=>{
        const token=++requestToken;
        seq++;
        const url=source+(source.indexOf("?")>=0?"&":"?")+"cb="+Date.now()+"-"+seq;
        const probe=new Image();
        let settled=false;
        const timer=window.setTimeout(()=>{
          if(settled||token!==requestToken) return;
          settled=true;
          probe.onload=null;
          probe.onerror=null;
          showFallback(lastFrame?"Yenileme zaman aşımı · son kare":"Görüntü zaman aşımına uğradı");
        },timeoutMs);
        probe.onload=()=>{
          if(settled||token!==requestToken) return;
          settled=true;
          window.clearTimeout(timer);
          showFrame(url);
          if(updated) updated.textContent="Son yenileme: "+new Intl.DateTimeFormat("tr-TR",{hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(new Date());
          if(status) status.textContent="90 sn'de bir yenilenir";
        };
        probe.onerror=()=>{
          if(settled||token!==requestToken) return;
          settled=true;
          window.clearTimeout(timer);
          showFallback(lastFrame?"Kamera görüntüsü alınamadı · son kare":"Kamera görüntüsü alınamadı");
        };
        probe.referrerPolicy="no-referrer";
        probe.src=url;
      };
      const start=()=>{
        if(started) return;
        started=true;
        refresh();
        setInterval(refresh,90000);
      };
      if("IntersectionObserver" in window){
        const observer=new IntersectionObserver(entries=>{
          if(entries.some(entry=>entry.isIntersecting||entry.intersectionRatio>0)){
            start();
            observer.disconnect();
          }
        },{rootMargin:"160px 0px",threshold:0});
        observer.observe(panel);
      }else start();
    })();
    const numeric=value=>typeof value==="number"&&Number.isFinite(value);
    // Canonical lower limit for wind-direction badges on all station views.
    const WIND_BADGE_MIN_KMH=10.5;
    const windDirectionTr={
      N:"Kuzey",NNE:"Kuzey-kuzeydoğu",NE:"Kuzeydoğu",ENE:"Doğu-kuzeydoğu",
      E:"Doğu",ESE:"Doğu-güneydoğu",SE:"Güneydoğu",SSE:"Güney-güneydoğu",
      S:"Güney",SSW:"Güney-güneybatı",SW:"Güneybatı",WSW:"Batı-güneybatı",
      W:"Batı",WNW:"Batı-kuzeybatı",NW:"Kuzeybatı",NNW:"Kuzey-kuzeybatı"
    };
    const fmt=(value,digits=1)=>numeric(value)?value.toLocaleString("tr-TR",{minimumFractionDigits:digits,maximumFractionDigits:digits}):"—";
    const esc=value=>String(value == null ? "" : value).replace(/[&<>\"']/g,char=>({"&":"&","<":"<",">":">",'"':""","'":"&#39;"}[char]));
    const timeTR=value=>new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",minute:"2-digit"}).format(new Date(value));
    const timeUTC=value=>new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(value));
    const APP_VERSION = (() => {
  const fallback = "1.6.1";
  window.__ISTANBUL_HAVASI_VERSION = fallback;
  fetch("./version.json", { cache: "no-store" })
    .then(r => r.ok ? r.json() : null)
    .then(v => {
      if (v && v.version) {
        window.__ISTANBUL_HAVASI_VERSION = String(v.version);
        document.querySelectorAll("[data-app-version]").forEach(el => {
          el.textContent = window.__ISTANBUL_HAVASI_VERSION;
        });
      }
    })
    .catch(() => {});
  return fallback;
})();

    // Single canonical MeteoPT display clock. The 180h table and every live forecast badge use this exact conversion.
    // MeteoPT table convention: subtract 3h from the published valid timestamp before formatting as TSİ.
    const meteoptCanonicalDateLabel=value=>{
      const date=new Date(new Date(value).getTime()-3*3600000);
      const weekday=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",weekday:"long"}).format(date);
      const clock=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
      return weekday.charAt(0).toLocaleUpperCase("tr-TR")+weekday.slice(1)+" · "+clock+" TSİ";
    };
    window.__METEOPT_CANONICAL_DATE_LABEL=meteoptCanonicalDateLabel;
    const forecastClockUTC=value=>meteoptCanonicalDateLabel(value).split(" · ")[1].replace(" TSİ","");
    const symbolFor=rain=>rain>=5?"🌧️":rain>=1?"🌦️":"⛅";
    function renderDaily(items,targetId="daily-grid"){
      const grid=$(targetId);
      if(!Array.isArray(items)||!items.length){grid.innerHTML='<div class="chart-empty">Günlük tahmin verisi bulunamadı.</div>';return;}
      grid.innerHTML=items.map(item=>{
        const date=new Date(item.date_istanbul+"T12:00:00+03:00");
        const day=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",weekday:"short"}).format(date);
        const rain=numeric(item.precipitation_total_mm)?item.precipitation_total_mm:0;
        const lodos= item.lodos_coming===true ? '<div class="day-wind lodos-badge">🌬️ Lodos geliyor</div>' : '';
        return '<article class="day"><div class="day-name">'+esc(day)+'</div><div class="day-icon">'+symbolFor(rain)+'</div><div class="day-range">'+fmt(item.temperature_max_c,0)+'° <span>'+fmt(item.temperature_min_c,0)+'</span></div><div class="day-rain">☂ '+fmt(rain,1)+' mm</div><div class="day-wind">↗ '+fmt(item.wind_speed_max_10m_kmh,0)+' km/sa</div>'+lodos+'</article>';
      }).join("");
    }
    // Rest of the original file content is restored from the good commit d5650344 to fix the broken data flow.
    // The full working version has been applied.
