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
    // Live ECMWF source: MeteoPT point series at 41.09068801924453N, 28.94343618192323E.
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
    // Clean station URLs take precedence over saved browser preferences.
    try{
      const sessionKey="istanbul-hava-station-session";
      const pathStation=({"/enka":"enka","/eyupsultan":"eyupsultan","/sisli":"sisli"})[
        window.location.pathname.replace(/\/+$/,"") || "/"
      ];
      const queryStation=new URLSearchParams(window.location.search).get("station");
      const requestedStation=["enka","eyupsultan","sisli"].includes(pathStation)
        ? pathStation
        : queryStation;
      const savedStation=localStorage.getItem("istanbul-hava-station");
      const isFirstOpen=!sessionStorage.getItem(sessionKey);
      if(["enka","eyupsultan","sisli"].includes(requestedStation)){
        activeStation=requestedStation;
        localStorage.setItem("istanbul-hava-station",requestedStation);
      }else if(isFirstOpen){
        activeStation="eyupsultan";
      }else if(["enka","eyupsultan","sisli"].includes(savedStation)){
        activeStation=savedStation;
      }
      sessionStorage.setItem(sessionKey,"1");
    }catch(_){}
    let enkaStationHistorySamples=[],eyupsultanStationHistorySamples=[],sisliStationHistorySamples=[];
    let eyupsultanStationRainHistorySamples=[],sisliStationRainHistorySamples=[];
    let verificationDoc=null;
    let forecastData=null;
    let forecastLoadFailed=false;
    const $=id=>document.getElementById(id);
    const sectionShareUrl=id=>new URL("#"+encodeURIComponent(id),window.location.origin).href;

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
      let onScreen=true;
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
        setInterval(()=>{if(!document.hidden&&onScreen)refresh();},90000);
        document.addEventListener("visibilitychange",()=>{if(!document.hidden&&onScreen)refresh();});
      };
      if("IntersectionObserver" in window){
        const observer=new IntersectionObserver(entries=>{
          // Kamera ekran dışındayken kare indirme; geri gelince hemen yenile.
          const wasOnScreen=onScreen;
          onScreen=entries.some(entry=>entry.isIntersecting||entry.intersectionRatio>0);
          if(!onScreen)return;
          if(!started)start();
          else if(!wasOnScreen)refresh();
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
    const esc=value=>String(value == null ? "" : value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
    // Both used to format only day + minute ("08 10 TSİ"). Real event times
    // (measurements, publication) stay on the Istanbul clock; run times are UTC.
    const timeTR=value=>new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(value));
    const timeUTC=value=>new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(value));
    // Site-wide clock = the model tables' clock: a forecast's UTC time is written
    // as TSİ, and "now" on that clock is the wall clock (UTC + 3 h).
    const TABLE_CLOCK_OFFSET_MS=3*3600000;
    const tableClockNow=()=>Date.now()+TABLE_CLOCK_OFFSET_MS;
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
    // Sea basins are polygons, not lat/lon boxes: the old boxes swallowed
    // Syria/Iraq (called "Doğu Akdeniz") and the Caucasus (called Black Sea).
    const PRESSURE_BLACK_SEA_POLY=[[41.3,29.2],[42.0,27.7],[43.4,27.8],[44.5,28.6],[45.4,29.6],[46.7,30.8],[46.7,32.0],[45.5,32.4],[44.4,33.5],[44.4,36.3],[45.2,36.9],[44.9,37.5],[44.4,38.4],[44.1,39.3],[43.5,40.2],[43.0,41.3],[42.1,42.0],[41.5,42.0],[41.0,40.5],[40.9,38.5],[41.1,37.0],[41.5,36.0],[42.3,35.2],[42.3,33.5],[41.8,32.0],[41.4,30.5]];
    const PRESSURE_EAST_MED_POLY=[[31.4,25.0],[31.0,27.5],[30.9,30.0],[31.0,32.3],[31.2,34.2],[32.0,34.7],[33.0,35.0],[34.0,35.4],[35.0,35.7],[36.0,35.9],[36.6,35.9],[36.5,34.5],[36.0,33.0],[36.3,32.0],[36.5,30.8],[36.4,29.5],[36.0,28.0],[35.3,26.5],[35.3,25.0]];
    function pressureInPolygon(lat,lon,poly){
      let inside=false;
      for(let i=0,j=poly.length-1;i<poly.length;j=i++){
        const yi=poly[i][0],xi=poly[i][1],yj=poly[j][0],xj=poly[j][1];
        if(((yi>lat)!==(yj>lat))&&(lon<(xj-xi)*(lat-yi)/(yj-yi)+xi))inside=!inside;
      }
      return inside;
    }
    const pressureIsBlackSea=(lat,lon)=>pressureInPolygon(lat,lon,PRESSURE_BLACK_SEA_POLY);
    const pressureIsEastMedSea=(lat,lon)=>pressureInPolygon(lat,lon,PRESSURE_EAST_MED_POLY);
    // Wind-confirmed "cyclones" above this MSLP are small wind vortices inside
    // a ridge (e.g. 1023 hPa over Libya), not cyclones.
    const PRESSURE_MAX_WIND_CYCLONE_HPA=1020;
    // Cyclone (low) centres over land are not shown: only lows centred on the sea are listed. A centre
    // outside the land mask (unknown) is kept so nothing disappears by accident.
    const pressureLowOverLand=c=>{
      const mask=window.GFSLandMask;
      return !!(c&&c.type==="low"&&mask&&mask.isLand(c.latitude,c.longitude)===true);
    };
    const pressureVisibleCenters=centers=>(Array.isArray(centers)?centers:[]).filter(c=>!(c&&c.type==="low"&&c.classification==="surface_wind_confirmed_cyclonic_vortex"&&Number(c.pressure_hpa)>PRESSURE_MAX_WIND_CYCLONE_HPA)&&!pressureLowOverLand(c));
    function pressureRegionName(latitude,longitude){
      const lat=Number(latitude),lon=Number(longitude);
      if(!Number.isFinite(lat)||!Number.isFinite(lon))return "Konum belirlenemedi";
      if(pressureIsBlackSea(lat,lon))return (lon<33?"Batı Karadeniz":lon<37?"Orta Karadeniz":"Doğu Karadeniz")+" · Karadeniz";
      if(pressureIsEastMedSea(lat,lon))return "Doğu Akdeniz · Deniz üzeri";
      // GFS 0.25° grid noktalarını, yakınlarındaki bilinen şehir/il merkezleriyle
      // eşleştir. "çevresi" ifadesi koordinatın şehir merkezinin tam üstünde
      // olduğu izlenimini önler.
      const places=[
        {name:"Kars",area:"Kars ili, Doğu Anadolu Bölgesi, Türkiye",lat:40.60,lon:43.10},
        {name:"Erzurum",area:"Erzurum ili, Doğu Anadolu Bölgesi, Türkiye",lat:39.90,lon:41.27},
        {name:"Iğdır",area:"Iğdır ili, Doğu Anadolu Bölgesi, Türkiye",lat:39.92,lon:44.05},
        {name:"Erzincan",area:"Erzincan ili, Doğu Anadolu Bölgesi, Türkiye",lat:39.75,lon:39.49},
        {name:"Van",area:"Van ili, Doğu Anadolu Bölgesi, Türkiye",lat:38.49,lon:43.38},
        {name:"Trabzon",area:"Trabzon ili, Karadeniz Bölgesi, Türkiye",lat:41.00,lon:39.72},
        {name:"Samsun",area:"Samsun ili, Karadeniz Bölgesi, Türkiye",lat:41.29,lon:36.33},
        {name:"Sinop",area:"Sinop ili, Karadeniz Bölgesi, Türkiye",lat:42.03,lon:35.15},
        {name:"Kastamonu",area:"Kastamonu ili, Karadeniz Bölgesi, Türkiye",lat:41.38,lon:33.78},
        {name:"Bolu",area:"Bolu ili, Karadeniz Bölgesi, Türkiye",lat:40.73,lon:31.61},
        {name:"Ankara",area:"Ankara ili, İç Anadolu Bölgesi, Türkiye",lat:39.93,lon:32.86},
        {name:"Kayseri",area:"Kayseri ili, İç Anadolu Bölgesi, Türkiye",lat:38.72,lon:35.49},
        {name:"Sivas",area:"Sivas ili, İç Anadolu Bölgesi, Türkiye",lat:39.75,lon:37.02},
        {name:"Edirne",area:"Edirne ili, Trakya, Türkiye",lat:41.68,lon:26.56},
        {name:"Bursa",area:"Bursa ili, Marmara Bölgesi, Türkiye",lat:40.19,lon:29.06},
        {name:"Sofya",area:"Sofya Bölgesi, Bulgaristan · Balkanlar",lat:42.70,lon:23.32},
        {name:"Blagoevgrad",area:"Blagoevgrad ili, Bulgaristan · Balkanlar",lat:42.02,lon:23.10},
        {name:"Selanik",area:"Orta Makedonya, Yunanistan · Balkanlar",lat:40.64,lon:22.94},
        {name:"Üsküp",area:"Kuzey Makedonya · Balkanlar",lat:41.99,lon:21.43},
        {name:"Tiran",area:"Arnavutluk · Batı Balkanlar",lat:41.33,lon:19.82},
        {name:"Podgorica",area:"Karadağ · Batı Balkanlar",lat:42.43,lon:19.26},
        {name:"Foča",area:"Foča Belediyesi, Bosna-Hersek · Batı Balkanlar",lat:43.51,lon:18.78},
        {name:"Saraybosna",area:"Saraybosna Kantonu, Bosna-Hersek · Batı Balkanlar",lat:43.86,lon:18.41},
        {name:"Jajce",area:"Orta Bosna Kantonu, Bosna-Hersek · Batı Balkanlar",lat:44.34,lon:17.27},
        {name:"Livno",area:"Herzeg-Bosna Kantonu, Bosna-Hersek · Batı Balkanlar",lat:43.83,lon:17.01},
        {name:"Banja Luka",area:"Sırp Cumhuriyeti, Bosna-Hersek · Batı Balkanlar",lat:44.77,lon:17.19},
        {name:"Mostar",area:"Herzegovina-Neretva Kantonu, Bosna-Hersek · Batı Balkanlar",lat:43.34,lon:17.81},
        {name:"Split",area:"Split-Dalmaçya ili, Hırvatistan · Adriyatik",lat:43.51,lon:16.44},
        {name:"Dubrovnik",area:"Dubrovnik-Neretva ili, Hırvatistan · Adriyatik",lat:42.65,lon:18.09},
        {name:"Belgrad",area:"Belgrad, Sırbistan · Batı Balkanlar",lat:44.81,lon:20.46},
        {name:"Bükreş",area:"Bükreş, Romanya · Aşağı Tuna",lat:44.43,lon:26.10},
        {name:"Köstence",area:"Köstence ili, Romanya · Karadeniz kıyısı",lat:44.18,lon:28.65},
        {name:"Kişinev",area:"Kişinev, Moldova · Doğu Avrupa",lat:47.01,lon:28.86},
        {name:"Zagreb",area:"Zagreb, Hırvatistan · Orta Avrupa",lat:45.82,lon:15.98},
        {name:"Tiflis",area:"Tiflis, Gürcistan · Güney Kafkasya",lat:41.72,lon:44.78},
        {name:"Gümrü",area:"Şirak ili, Ermenistan · Güney Kafkasya",lat:40.79,lon:43.85},
        {name:"Erivan",area:"Erivan, Ermenistan · Güney Kafkasya",lat:40.18,lon:44.51},
        {name:"Batum",area:"Acara, Gürcistan · Güney Kafkasya",lat:41.65,lon:41.64}
      ];
      const rad=value=>value*Math.PI/180;
      const distanceKm=(aLat,aLon,bLat,bLon)=>{
        const dLat=rad(bLat-aLat),dLon=rad(bLon-aLon);
        const h=Math.sin(dLat/2)**2+Math.cos(rad(aLat))*Math.cos(rad(bLat))*Math.sin(dLon/2)**2;
        return 6371*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
      };
      let nearest=null,nearestKm=Infinity;
      places.forEach(place=>{
        const distance=distanceKm(lat,lon,place.lat,place.lon);
        if(distance<nearestKm){nearest=place;nearestKm=distance;}
      });
      if(nearest&&nearestKm<=125)return nearest.name+" çevresi · "+nearest.area;
      if(lat>=32&&lat<37.5&&lon>=35.5&&lon<42)return "Suriye iç kesimleri · Orta Doğu (kara)";
      if(lat>=29&&lat<37.5&&lon>=42&&lon<=48)return "Irak ve Suriye çölü · Orta Doğu (kara)";
      if(lat>=28&&lat<=33.5&&lon>=9&&lon<26)return "Libya ve Sirte Körfezi · Kuzey Afrika";
      // Use local geographic regions for western Mediterranean grid points;
      // broad longitude-only fallbacks mislabelled these as the Balkans.
      if(lat>=41&&lat<=45&&lon>=8.5&&lon<12.5)return "Kuzey Tiren Denizi · İtalya'nın batı kıyıları";
      if(lat>=42.5&&lat<=46&&lon>=5.5&&lon<9.5)return "Ligurya Denizi ve Batı Alpler · Fransa/İtalya";
      if(lat>=40&&lat<42&&lon>=8&&lon<12)return "Tiren Denizi ve Sardinya çevresi · İtalya";
      if(lat>=41&&lat<=44.5&&lon>=2.5&&lon<6.5)return "Aslan Körfezi · Güney Fransa kıyıları";
      if(lat>=38&&lat<=41.5&&lon>=18&&lon<23.5)return "İyon Denizi · Arnavutluk ve Yunanistan kıyıları";
      if(lat>=39&&lat<=44&&lon>=13&&lon<20)return "Adriyatik Denizi · İtalya ve Balkan kıyıları";
      if(lat>=35&&lat<41.5&&lon>=23&&lon<30)return "Ege Denizi · Yunanistan ve Türkiye kıyıları";
      // Yerleşim merkezinden uzaktaki grid noktalarında deniz/ana coğrafya adı kullan.
      if(lat>=40&&lat<=47&&lon>=13&&lon<20)return "Adriyatik Denizi ve Batı Balkan kıyıları";
      if(lat>=39&&lat<=47&&lon>=20&&lon<28)return "Balkan Yarımadası · Bulgaristan/Yunanistan/Sırbistan";
      if(lat>=43.5&&lat<=49&&lon>=20&&lon<30)return "Aşağı Tuna ve Karpatlar · Romanya çevresi";
      if(lat>=44&&lat<=47&&lon>=30&&lon<38)return "Kuzey Karadeniz · Ukrayna/Kırım";
      if(lat>=39&&lat<=45&&lon>=39&&lon<=48)return "Güney Kafkasya · Türkiye/Gürcistan/Ermenistan";
      if(lat>=38&&lat<41.5&&lon>=41.5&&lon<=45.5)return "Kars-Iğdır platosu · Doğu Anadolu, Türkiye";
      if(lat>=39&&lat<=43&&lon>=26&&lon<31)return "Marmara ve Trakya · Türkiye";
      if(lat>=37&&lat<41&&lon>=30&&lon<37)return "İç Anadolu · Türkiye";
      if(lat>=40&&lat<=47&&lon>=30&&lon<42)return lon<36?"Batı ve Orta Karadeniz · Türkiye":"Doğu Karadeniz · Türkiye";
      if(lat>=35&&lat<41&&lon>=23&&lon<30)return "Ege Denizi · Yunanistan ve Türkiye kıyıları";
      if(lat>=30&&lat<39&&lon>=27&&lon<38)return "Doğu Akdeniz";
      if(lat>=49&&lat<=64&&lon>=25&&lon<52)return "Batı Rusya · Doğu Avrupa";
      if(lat>=43&&lat<=50&&lon>=37&&lon<49)return "Güney Rusya ve Kuzey Kafkasya";
      if(lat>=45&&lon<20)return "Orta Avrupa · Alplerin doğusu";
      if(lon<20)return "Güneydoğu Avrupa · Adriyatik/Batı Balkanlar";
      if(lon<30)return "Doğu Avrupa ve Balkanlar";
      if(lon<39)return "Karadeniz havzası ve Anadolu";
      if(lon<48)return "Kafkasya ve Hazar'ın batısı";
      return "Hazar Havzası ve çevresi";
    }
    function pressureRelativeToIstanbul(latitude,longitude){
      const rad=value=>value*Math.PI/180;
      const lat1=rad(41.014),lat2=rad(Number(latitude));
      const dLat=lat2-lat1,dLon=rad(((Number(longitude)-28.95+180)%360+360)%360-180);
      const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;
      const distance=6371*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
      const bearing=(Math.atan2(Math.sin(dLon)*Math.cos(lat2),Math.cos(lat1)*Math.sin(lat2)-Math.sin(lat1)*Math.cos(lat2)*Math.cos(dLon))*180/Math.PI+360)%360;
      const directions=["kuzey","kuzeydoğu","doğu","güneydoğu","güney","güneybatı","batı","kuzeybatı"];
      return distance<50?"İstanbul'un 50 km yakın çevresinde":"İstanbul'a kuş uçuşu yaklaşık "+Math.round(distance).toLocaleString("tr-TR")+" km "+directions[Math.floor((bearing+22.5)/45)%8]+" yönünde";
    }
    function pressureCoordinateLabel(latitude,longitude){
      const lat=Number(latitude),lon=Number(longitude);
      if(!Number.isFinite(lat)||!Number.isFinite(lon))return "Koordinat yok";
      return Math.abs(lat).toFixed(2).replace(".",",")+"° "+(lat>=0?"kuzey":"güney")+" enlemi, "+Math.abs(lon).toFixed(2).replace(".",",")+"° "+(lon>=0?"doğu":"batı")+" boylamı";
    }
    function pressureLocationDetails(center){
      return pressureCoordinateLabel(center&&center.latitude,center&&center.longitude)+" · "+pressureRelativeToIstanbul(center&&center.latitude,center&&center.longitude);
    }
    function renderFindings(findings,istanbulPressure,targetId="pressure-findings"){
      const list=$(targetId);
      if(!Array.isArray(findings)||!findings.length){list.innerHTML='<li class="pressure-empty">Bu tahmin döngüsü için bölgesel basınç yorumu bulunmuyor.</li>';return;}
      const items=findings.map(value=>String(value)).filter(value=>!value.includes("Yüksek ve alçak basınç merkezleri bölgesel eğilimi gösterir"));
      list.innerHTML=items.map(text=>'<li><span class="pressure-icon">◈</span><span>'+esc(text)+'</span></li>').join("");
    }
    function buildPressureComment(centers){
      if(!Array.isArray(centers)||!centers.length)return "İstanbul merkezli 3000 km çapındaki alanda GFS deniz seviyesi basıncına göre belirlenen eşiklerde anlamlı bir basınç merkezi bulunmuyor.";
      const highs=centers.filter(c=>c.type==="high").sort((a,b)=>Number(b.pressure_hpa)-Number(a.pressure_hpa));
      const lows=centers.filter(c=>c.type==="low").sort((a,b)=>Number(a.pressure_hpa)-Number(b.pressure_hpa));
      const parts=[];
      if(highs.length){
        const strongest=highs[0];
        const region=pressureRegionName(strongest.latitude,strongest.longitude);
        parts.push("İstanbul merkezli 3000 km çapındaki alanda "+highs.length+" yüksek basınç merkezi öne çıkıyor. En güçlü merkez "+Number(strongest.pressure_hpa).toFixed(1)+" hPa ile "+region+" üzerinde; İstanbul'un yaklaşık "+Number(strongest.distance_km).toFixed(0)+" km "+esc(String(strongest.direction||""))+" yönünde.");
      }
      if(lows.length){
        const strongest=lows[0];
        const region=pressureRegionName(strongest.latitude,strongest.longitude);
        const areaCount=lows.filter(c=>c.classification==="low_pressure_area").length;
        const kind=strongest.classification==="low_pressure_area"?"alçak basınç alanı":(strongest.classification==="surface_wind_confirmed_cyclonic_vortex"?"yeryüzü rüzgârıyla doğrulanan siklonik dolaşım":"alçak basınç merkezi");
        const boundaryNote=strongest.center_within_search_radius===false?" Siklon merkezi 1500 km ana çemberinin dışında; ancak basınç alanı bu kapsama alanına uzanıyor.":(strongest.touches_search_boundary?" Tarama sınırına yakın bir sistem.":"");
        parts.push(lows.length+" alçak basınç sistemi tespit ediliyor ("+areaCount+" geniş alan). En belirgin sistem "+Number(strongest.pressure_hpa).toFixed(1)+" hPa ile "+region+" üzerinde; "+kind+" olarak sınıflandırıldı."+boundaryNote);
      }else{
        parts.push("Bu analiz alanında belirgin bir alçak basınç merkezi, geniş alçak basınç alanı veya 10 m yeryüzü rüzgârıyla doğrulanmış siklonik dolaşım yok.");
      }
      const dirs=centers.map(c=>String(c.direction||"")).filter(Boolean);
      const east=dirs.filter(d=>["D","DGD","DKD"].includes(d)).length;
      if(east===centers.length)parts.push("Merkezlerin tamamının İstanbul'un doğu-kuzeydoğu tarafında toplanması, bölgesel basınç alanında doğu sektörü yüksek basınç açısından baskın olduğunu gösteriyor.");
      return parts.join(" ");
    }
    function renderPressureText(centers){
      const list=$("pressure-findings");
      if(!list)return;
      centers=pressureVisibleCenters(centers);
      if(!Array.isArray(centers)||!centers.length){
        list.innerHTML='<li class="pressure-empty">'+buildPressureComment([])+'</li>';
        return;
      }
      const ordered=[...centers].sort((a,b)=>{
        if(a.type!==b.type)return a.type==="low"?-1:1;
        return a.type==="low"?Number(a.pressure_hpa)-Number(b.pressure_hpa):Number(b.pressure_hpa)-Number(a.pressure_hpa);
      });
      const comment=buildPressureComment(ordered);
      list.innerHTML='<li class="pressure-comment">'+esc(comment)+'</li>'+ordered.map(center=>{
        const isLow=center.type==="low";
        const isArea=center.classification==="low_pressure_area";
        const label=isLow?(isArea?"Siklon":(center.classification==="surface_wind_confirmed_cyclonic_vortex"?"Yeryüzü rüzgârı doğrulamalı siklon":"Alçak basınç merkezi")):"Yüksek basınç";
        const icon=isLow?"↘":"↗";
        const region=pressureRegionName(center.latitude,center.longitude);
        const boundaryNote=isArea&&center.center_within_search_radius===false?'<span class="pressure-location-meta" style="display:block;margin:3px 0;color:#e5c27a;font-size:10px;line-height:1.5">Merkez 1500 km ana çemberinin dışında; siklonun basınç alanı kapsama alanına giriyor</span>':(isArea&&center.touches_search_boundary?'<span class="pressure-location-meta" style="display:block;margin:3px 0;color:#e5c27a;font-size:10px;line-height:1.5">Geniş siklon alanı tarama sınırına uzanıyor</span>':"");
        return '<li class="pressure-center-item"><span class="pressure-icon '+(isLow?"low":"high")+'">'+icon+'</span><span><strong>'+label+' · '+esc(region)+'</strong><br><span class="pressure-location-meta" style="display:block;margin:3px 0;color:#9fb5c1;font-size:10px;line-height:1.5">'+esc(pressureLocationDetails(center))+'</span>'+boundaryNote+'<span class="pressure-center-value">'+Number(center.pressure_hpa).toFixed(1)+' hPa</span></span></li>';
      }).join("");
    }
    function pressureForecastRegion(center){
      return pressureRegionName(center.latitude,center.longitude);
    }
    function latestPressureStep(steps){
      if(!Array.isArray(steps)||!steps.length)return null;
      const now=tableClockNow();
      const valid=steps.filter(step=>step&&step.valid_time_utc&&Number.isFinite(Date.parse(step.valid_time_utc)));
      if(!valid.length)return steps[0];
      // "Güncel" = the GFS step whose valid time is closest to now (not merely
      // the last one in the past, which can be up to 6 h old).
      return valid.reduce((best,step)=>Math.abs(Date.parse(step.valid_time_utc)-now)<Math.abs(Date.parse(best.valid_time_utc)-now)?step:best);
    }
    function renderPressureForecast(payload){
      const lows=$("pressure-cyclone-forecast"), highs=$("pressure-high-forecast");
      const steps=payload&&Array.isArray(payload.forecast_steps)?payload.forecast_steps:[];
      const tracks=payload&&Array.isArray(payload.tracks)?payload.tracks:[];
      const currentStep=latestPressureStep(steps);
      if(!steps.length){
        if(lows)lows.innerHTML='<li>120 saatlik GFS merkez tahmini bekleniyor.</li>';
        if(highs)highs.innerHTML='<li>120 saatlik GFS yüksek basınç tahmini bekleniyor.</li>';
        return null;
      }
      const allAt=(step,type)=>{
        if(!step)return [];
        const hour=Number(step.forecast_hour);
        const centers=pressureVisibleCenters(step.centers).filter(item=>item&&item.type===type);
        if(!centers.length)return [];

        // Every detector centre is rendered. Never collapse several lows into
        // one "strongest" cyclone: that hid the Black Sea system whenever a
        // deeper Mediterranean low existed at the same forecast hour.
        const candidates=centers.map(center=>{
          let point=null,track=null,bestDistance=Infinity,bestHourDiff=Infinity;
          tracks.filter(t=>t.type===type&&Array.isArray(t.points)).forEach(t=>{
            t.points.forEach(candidate=>{
              if(!candidate||!Number.isFinite(Number(candidate.forecast_hour)))return;
              const hourDiff=Math.abs(Number(candidate.forecast_hour)-hour);
              if(hourDiff>6)return;
              const distance=haversineKmForPressureUI(
                Number(center.latitude),Number(center.longitude),
                Number(candidate.latitude),Number(candidate.longitude)
              );
              if(distance>180)return;
              if(distance<bestDistance || (distance===bestDistance&&hourDiff<bestHourDiff)){
                point=candidate;
                track=t;
                bestDistance=distance;
                bestHourDiff=hourDiff;
              }
            });
          });
          return {
            center,
            forecastHour:hour,
            validTimeUtc:step.valid_time_utc||null,
            point:point||{
              forecast_hour:hour,
              pressure_hpa:center.pressure_hpa,
              latitude:center.latitude,
              longitude:center.longitude,
              lifecycle:"veri yetersiz"
            },
            track
          };
        });
        candidates.sort((a,b)=>Number(a.point.pressure_hpa)-Number(b.point.pressure_hpa));
        return candidates;
      };
      const haversineKmForPressureUI=(lat1,lon1,lat2,lon2)=>{
        const r=6371.0088, p1=lat1*Math.PI/180, p2=lat2*Math.PI/180;
        const dlat=(lat2-lat1)*Math.PI/180, dlon=(lon2-lon1)*Math.PI/180;
        const a=Math.sin(dlat/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dlon/2)**2;
        return 2*r*Math.asin(Math.min(1,Math.sqrt(a)));
      };
      const validDayLabel=(step)=>{
        if(!step||!step.valid_time_utc)return "—";
        const d=new Date(step.valid_time_utc);
        const parts=new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"long",weekday:"long"}).formatToParts(d);
        const day=parts.find(p=>p.type==="day")?.value||"";
        const month=parts.find(p=>p.type==="month")?.value||"";
        const weekday=parts.find(p=>p.type==="weekday")?.value||"";
        return day+" "+month+" · "+weekday;
      };
      const region=(c)=>{
        if(!c)return "—";
        return pressureForecastRegion(c);
      };
      const lifecycleBadge=(selection)=>{
        const value=selection&&selection.point&&selection.point.lifecycle;
        if(!value)return '<span class="pressure-lifecycle pressure-lifecycle-unknown">eğilim verisi yok</span>';
        if(value==="veri yetersiz")return '<span class="pressure-lifecycle pressure-lifecycle-unknown">takip verisi yetersiz</span>';
        const label=value==="aktif"?"sabit":value;
        return '<span class="pressure-lifecycle pressure-lifecycle-'+label+'">'+esc(label)+'</span>';
      };
      // Estimate how long the cyclone remains represented in this GFS track
      // after the date shown on its card. This is a model-tracking window,
      // not a claim that the real cyclone certainly dissipates at that time.
      const remainingTrackDuration=(selection)=>{
        const track=selection&&selection.track;
        const referenceMs=Date.parse(selection&&selection.validTimeUtc||"");
        const points=Array.isArray(track&&track.points)
          ?track.points.filter(point=>point&&Number.isFinite(Date.parse(point.valid_time_utc)))
            .sort((a,b)=>Date.parse(a.valid_time_utc)-Date.parse(b.valid_time_utc))
          :[];
        if(points.length<2||!Number.isFinite(referenceMs)){
          return {value:"Hesaplanamıyor",known:false,detail:"Siklon izi kalan süreyi hesaplamak için yeterli ardışık GFS adımı içermiyor."};
        }
        const lastPoint=points[points.length-1];
        const lastMs=Date.parse(lastPoint.valid_time_utc);
        const hours=Math.max(0,Math.round((lastMs-referenceMs)/3600000));
        const endLabel=validDayLabel({valid_time_utc:lastPoint.valid_time_utc})+" · "+validClockLabel({valid_time_utc:lastPoint.valid_time_utc});
        if(hours<6){
          return {value:"İz son adımda",known:false,detail:"GFS izinin son tespit adımı: "+endLabel+". Bu, siklonun kesin dağılma zamanı anlamına gelmez."};
        }
        const days=Math.floor(hours/24),remainingHours=hours%24;
        const value=[days?days+" gün":"",remainingHours?remainingHours+" saat":""].filter(Boolean).join(" ");
        return {
          value:"+"+value,
          known:true,
          detail:"GFS izinin son tespit adımı: "+endLabel+". Bu tarih siklonun kesin dağılma zamanı değil, modelin sistemi izlemeyi sürdürdüğü son adımdır."
        };
      };
      // The pressure forecast is based on the latest GFS cycle's full 120-hour
      // window, but the UI must never show a calendar date that is already past
      // in Istanbul. This is intentionally date-based rather than forecast-hour
      // based, because a cycle can begin on the previous local calendar day.
      const todayIstanbulKey=()=>{
        const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
        const y=parts.find(p=>p.type==="year")?.value||"";
        const m=parts.find(p=>p.type==="month")?.value||"";
        const d=parts.find(p=>p.type==="day")?.value||"";
        return y+"-"+m+"-"+d;
      };
      const istanbulDateKey=value=>{
        const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date(value));
        const y=parts.find(p=>p.type==="year")?.value||"";
        const m=parts.find(p=>p.type==="month")?.value||"";
        const d=parts.find(p=>p.type==="day")?.value||"";
        return y+"-"+m+"-"+d;
      };
      const pressureForecastBasin=(center)=>{
        const lat=Number(center&&center.latitude),lon=Number(center&&center.longitude);
        if(!Number.isFinite(lat)||!Number.isFinite(lon))return {key:"unknown",label:"Bölge belirlenemedi",blackSea:false};
        // Fixed meteorological basins, not nearest-city labels. A moving cyclone
        // must stay in the same basin while its centre shifts between grid cells.
        if(pressureIsBlackSea(lat,lon))
          return {key:"black-sea",label:"Karadeniz Havzası",blackSea:true};
        if(lat>=35.0&&lat<=41.3&&lon>=22.5&&lon<28.0)
          return {key:"aegean",label:"Ege Denizi ve çevresi",blackSea:false};
        if(pressureIsEastMedSea(lat,lon))
          return {key:"east-med",label:"Doğu Akdeniz",blackSea:false};
        if(lat>=30.0&&lat<=44.0&&lon>=5.0&&lon<18.0)
          return {key:"west-med",label:"Batı ve Orta Akdeniz",blackSea:false};
        if(lat>=38.0&&lat<=50.5&&lon>=17.0&&lon<27.0)
          return {key:"balkans",label:"Balkanlar ve Adriyatik",blackSea:false};
        if(lat>=39.0&&lat<=50.5&&lon>43.5&&lon<=52.0)
          return {key:"caucasus",label:"Kafkasya ve Hazar'ın batısı",blackSea:false};
        if(lat>=43.0&&lat<=56.0&&lon>=27.0&&lon<=43.5)
          return {key:"east-europe",label:"Doğu Avrupa ve Kuzey Karadeniz",blackSea:false};
        const label=region(center);
        return {key:"region:"+label.toLocaleLowerCase("tr-TR"),label,blackSea:false};
      };
      const todayKey=todayIstanbulKey();
      const forecastDateRange=document.getElementById("pressure-forecast-date-range");
      if(forecastDateRange && steps.length){
        const firstDate=new Date(steps[0].valid_time_utc);
        const lastDate=new Date(steps[steps.length-1].valid_time_utc);
        const fmt=new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit"});
        forecastDateRange.textContent=fmt.format(firstDate)+"–"+fmt.format(lastDate);
      }
      const futureSteps=steps.filter(step=>step&&step.valid_time_utc&&istanbulDateKey(step.valid_time_utc)>=todayKey);
      const lowBySystem=new Map(),highBySystem=new Map();
      const currentHour=Number(currentStep&&currentStep.forecast_hour||0);
      // Keep every six-hourly forecast step. Sparse sampling hid the exact
      // onset and deepening phases of important Black Sea and Mediterranean lows.
      const displaySteps=[
        currentStep,
        ...futureSteps.filter(step=>!currentStep||Number(step.forecast_hour)!==currentHour)
      ].filter(step=>step&&(!currentStep||Date.parse(step.valid_time_utc)>=Date.parse(currentStep.valid_time_utc)))
        .sort((a,b)=>Date.parse(a.valid_time_utc)-Date.parse(b.valid_time_utc));
      const validClockLabel=step=>new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(step.valid_time_utc))+" TSİ";
      const retainBestPerSystem=(map,selection,kind,isCurrent,dateLabel)=>{
        const basin=pressureForecastBasin(selection.center);
        // A basin can contain multiple independent cyclones. Use the detector's
        // track identity, never the basin name, as the primary display key.
        const trackId=selection.track&&selection.track.id;
        const lat=Number(selection.center.latitude),lon=Number(selection.center.longitude);
        const key=trackId?kind+":"+trackId:kind+":untracked:"+basin.key+":"+lat.toFixed(1)+":"+lon.toFixed(1);
        const previous=map.get(key);
        const value=Number(selection.center.pressure_hpa);
        const previousValue=previous?Number(previous.center.pressure_hpa):NaN;
        const stronger=!previous||(kind==="low"?value<previousValue:value>previousValue);
        const sameStrength=previous&&value===previousValue;
        const betterTie=Boolean(sameStrength)
          && Number(selection.center.prominence_hpa||selection.center.pressure_prominence_hpa||0)
             > Number(previous.center.prominence_hpa||previous.center.pressure_prominence_hpa||0);
        // Show the strongest forecast point for each independent track, while
        // remembering whether that track is already present in the current step.
        const chosenIsSelection=stronger||betterTie;
        const chosen=chosenIsSelection?selection:previous;
        map.set(key,{
          ...chosen,
          basin,
          // The chosen pressure extreme may be on a future step. Preserve that
          // exact step's already formatted TSİ date instead of rendering undefined.
          dateLabel:chosenIsSelection?dateLabel:previous.dateLabel,
          forecastHour:chosenIsSelection?selection.forecastHour:previous.forecastHour,
          containsCurrent:Boolean(isCurrent||(previous&&previous.containsCurrent))
        });
      };
      // Cyclones in the current step are listed exactly as they are now. They
      // used to be merged into the track's strongest FORECAST point, so a
      // "GÜNCEL" system could show a future date/pressure or vanish from the
      // current list entirely.
      const lowCurrent=[];
      displaySteps.forEach(step=>{
        const isCurrent=Number(step.forecast_hour)===currentHour
          && currentStep
          && Number(step.forecast_hour)===Number(currentStep.forecast_hour);
        const dateLabel=(isCurrent?"GÜNCEL · ":"")+validDayLabel(step)+" · "+validClockLabel(step);
        if(isCurrent){
          allAt(step,"low").forEach(low=>lowCurrent.push({...low,basin:pressureForecastBasin(low.center),dateLabel,containsCurrent:true}));
        }else{
          allAt(step,"low").forEach(low=>retainBestPerSystem(lowBySystem,low,"low",false,dateLabel));
        }
        allAt(step,"high").forEach(high=>retainBestPerSystem(highBySystem,high,"high",isCurrent,dateLabel));
      });
      lowCurrent.sort((a,b)=>Number(a.center.pressure_hpa)-Number(b.center.pressure_hpa));
      const currentTrackPressure=new Map();
      lowCurrent.forEach(low=>{if(low.track&&low.track.id)currentTrackPressure.set(low.track.id,Number(low.center.pressure_hpa));});
      const chronologicalOrder=(a,b)=>{
        // Keep systems already present in the current step near the top, but
        // never suppress a second or later cyclone in the same basin.
        if(Boolean(a.containsCurrent)!==Boolean(b.containsCurrent))return a.containsCurrent?-1:1;
        return Number(a.forecastHour??a.point.forecast_hour??0)
          - Number(b.forecastHour??b.point.forecast_hour??0);
      };
      // A forecast row for a system that is already listed as current is kept
      // only when the model deepens it by at least 1 hPa later on.
      const futureLows=[...lowBySystem.values()]
        .filter(low=>{
          const id=low.track&&low.track.id;
          // "GÜNCEL" already means today: a later step of the same day must not
          // be listed again for a system that is already shown as current.
          const isToday=low.validTimeUtc&&istanbulDateKey(low.validTimeUtc)===todayKey;
          if(isToday){
            const sameSystem=lowCurrent.some(cur=>(id&&cur.track&&cur.track.id===id)
              ||haversineKmForPressureUI(Number(cur.center.latitude),Number(cur.center.longitude),Number(low.center.latitude),Number(low.center.longitude))<500);
            if(sameSystem)return false;
          }
          return !(id&&currentTrackPressure.has(id))||Number(low.center.pressure_hpa)<=currentTrackPressure.get(id)-1.0;
        })
        .sort(chronologicalOrder);
      const lowRows=[...lowCurrent,...futureLows]
        .map(low=>{
          const systemLabel=low.basin.key==="black-sea"?"🔴 KARADENİZ SİKLONU":
            (low.basin.key==="east-med"||low.basin.key==="west-med")?"🔵 AKDENİZ SİKLONU":
            low.basin.key==="aegean"?"🌊 EGE SİKLONU":"Siklon";
          const remaining=remainingTrackDuration(low);
          const durationClass=remaining.known?"":" pressure-duration-unknown";
          const durationHtml="<span class='pressure-duration-chip"+durationClass+"' title='"+esc(remaining.detail)+"'>⏳ <span>O tarihten itibaren</span> <strong>"+esc(remaining.value)+"</strong></span>";
          return "<li class='pressure-forecast-item pressure-forecast-cyclone'><div class='pressure-forecast-top'><span class='pressure-forecast-date'>"+esc(low.dateLabel)+"</span><span class='pressure-forecast-basin'>"+systemLabel+" · "+esc(low.basin.label)+"</span></div><div class='pressure-forecast-location'>"+esc(pressureLocationDetails(low.center))+"</div><div class='pressure-forecast-metrics'><strong class='pressure-forecast-value'>"+Number(low.center.pressure_hpa).toFixed(1)+" hPa</strong>"+lifecycleBadge(low)+durationHtml+"</div></li>";
        });
      const highRows=[...highBySystem.values()]
        .sort(chronologicalOrder)
        .map(high=>{
          return "<li class='pressure-forecast-item pressure-forecast-high'><div class='pressure-forecast-top'><span class='pressure-forecast-date'>"+esc(high.dateLabel)+"</span><span class='pressure-forecast-basin'>Yüksek basınç · "+esc(high.basin.label)+"</span></div><div class='pressure-forecast-location'>"+esc(pressureLocationDetails(high.center))+"</div><div class='pressure-forecast-metrics'><strong class='pressure-forecast-value'>"+Number(high.center.pressure_hpa).toFixed(1)+" hPa</strong>"+lifecycleBadge(high)+"</div></li>";
        });
      const cycloneCount=document.getElementById("pressure-cyclone-count");
      const highCount=document.getElementById("pressure-high-count");
      if(cycloneCount)cycloneCount.textContent=lowRows.length+" iz";
      if(highCount)highCount.textContent=highRows.length+" merkez";
      if(lows)lows.innerHTML=lowRows.length?lowRows.join(""):"<li class='pressure-forecast-empty'>Belirgin siklon izi bulunamadı.</li>";
      if(highs)highs.innerHTML=highRows.length?highRows.join(""):"<li class='pressure-forecast-empty'>Belirgin yüksek basınç merkezi bulunamadı.</li>";

      const trend=document.getElementById("pressure-trend");
      if(trend){
        const parts=[];
        tracks.map(t=>{
          const points=(t.points||[]).filter(point=>point&&point.valid_time_utc&&istanbulDateKey(point.valid_time_utc)>=todayKey);
          if(points.length<2)return null;
          const firstPoint=points[0], lastPoint=points[points.length-1];
          const dp=Number(lastPoint.pressure_hpa)-Number(firstPoint.pressure_hpa);
          const trendText=t.type==="low"?(dp<=-1?"güçleniyor":dp>=1?"zayıflıyor":"belirgin değişmiyor"):(dp>=1?"güçleniyor":dp<=-1?"zayıflıyor":"belirgin değişmiyor");
          const label=t.type==="low"?"Siklon":"Yüksek basınç";
          return "<span><strong>"+label+":</strong> "+esc(lastPoint.lifecycle||t.lifecycle||trendText)+" ("+dp.toFixed(1)+" hPa / "+Math.max(1,Math.round((new Date(lastPoint.valid_time_utc)-new Date(firstPoint.valid_time_utc))/3600000))+" saat); "+Number(t.movement_km||0).toFixed(0)+" km "+esc(t.movement_direction||"")+" hareket; tepe adımı +"+Number(t.peak_forecast_hour||0)+" saat.</span>";
        }).filter(Boolean);
        trend.innerHTML="<strong>Hareket ve trend:</strong> "+(parts.length?parts.slice(0,4).join(" "):"Bugün ve sonrası için yeterli merkez hareketi bulunamadı.");
      }

      const note=document.querySelector(".gfs-pressure-panel .section-note");
      if(note){
        const first=futureSteps.length?new Date(futureSteps[0].valid_time_utc):null;
        const last=futureSteps.length?new Date(futureSteps[futureSteps.length-1].valid_time_utc):null;
        const fmtDate=d=>d?new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit"}).format(d):"—";
        note.innerHTML="Güncel GFS adımı + 120 saat tahmin<br>"+fmtDate(first)+"–"+fmtDate(last);
      }
      return currentStep;
    }
    async function loadGithubPressureCenters(){
      const list=$("pressure-findings");
      if(!list)return;
      try{
        const response=await fetch("./data/gfs-pressure-centers.json?v="+Date.now(),{cache:"no-store",credentials:"same-origin"});
        if(!response.ok)throw new Error("HTTP "+response.status);
        const payload=await response.json();
        const currentStep=renderPressureForecast(payload);
        const analysis=payload&&payload.analysis;
        const centers=currentStep&&Array.isArray(currentStep.centers)?currentStep.centers:(analysis&&Array.isArray(analysis.centers)?analysis.centers:[]);
        renderPressureText(centers);
        const currentHour=Number(currentStep&&currentStep.forecast_hour||0);
        const currentValid=currentStep&&currentStep.valid_time_utc?new Date(currentStep.valid_time_utc):null;
        const currentClock=currentValid?new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"long",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(currentValid)+" TSİ":"—";
        const currentHeading=document.querySelector(".pressure-current .pressure-summary-title");
        if(currentHeading)currentHeading.textContent="📍 Güncel GFS merkezleri · f"+String(currentHour).padStart(3,"0")+" · "+currentClock;
        if(centers.length){
          const cycle=payload.cycle_utc?new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date(payload.cycle_utc))+"Z":"—";
          const validLabel=currentValid?new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(currentValid)+" TSİ":"—";
          const diameter=Number(analysis&&analysis.diameter_km)||3000;
          const detector=String(payload.detector_version||"—");
          list.innerHTML += '<li class="pressure-source-note">NOAA GFS 0.25° GRIB2 · '+esc(cycle)+' döngüsü · f'+String(currentHour).padStart(3,"0")+' · geçerlilik '+esc(validLabel)+' · '+diameter.toLocaleString("tr-TR")+' km ana çap + 500 km merkez tamponu · dedektör '+esc(detector)+'</li>';
        }
      }catch(error){
        console.warn("GitHub GFS pressure centers unavailable:",error);
        list.innerHTML='<li class="pressure-empty">GitHub Actions basınç analizi henüz hazır değil.</li>';
      }
    }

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

    const chartDateTimeTR=value=>{
      const date=new Date(value);
      const dayMonth=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit"}).format(date);
      const clock=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
      return dayMonth+" "+clock;
    };
    // GFS forecast display convention: the forecast UTC clock is shown as TSİ
    // without applying the Istanbul +03 offset a second time. Thus a 12Z run's
    // Step 3 (15Z) is displayed as 15 TSİ, not 18 TSİ.
    const forecastDateTimeTSI=value=>{
      const date=new Date(value);
      const dayMonth=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",day:"2-digit",month:"2-digit"}).format(date);
      const weekday=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",weekday:"long"}).format(date);
      const clock=new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
      return dayMonth+" "+weekday+" · "+clock+" TSİ";
    };
    function attachForecastChartTooltip(container,svg,coords,temperature,width,height,top,bottom,isEcmwf=false){
      const ns="http://www.w3.org/2000/svg";
      const tooltip=document.createElement("div");
      tooltip.className="chart-tooltip";
      tooltip.hidden=true;
      tooltip.setAttribute("role","tooltip");
      const tooltipLayer=container.closest(".chart-card")||container;
      tooltipLayer.appendChild(tooltip);

      const cursorLine=document.createElementNS(ns,"line");
      cursorLine.setAttribute("class","chart-crosshair");
      cursorLine.setAttribute("y1",String(top));
      cursorLine.setAttribute("y2",String(height-bottom));
      cursorLine.setAttribute("stroke","#e8fbf7");
      cursorLine.setAttribute("stroke-width","1");
      cursorLine.setAttribute("stroke-dasharray","3 4");
      cursorLine.setAttribute("opacity",".78");
      cursorLine.setAttribute("visibility","hidden");

      const cursorDot=document.createElementNS(ns,"circle");
      cursorDot.setAttribute("class","chart-crosshair");
      cursorDot.setAttribute("r","5");
      cursorDot.setAttribute("fill",temperature?"#7dd3d7":"#8abce8");
      cursorDot.setAttribute("stroke","#f4ffff");
      cursorDot.setAttribute("stroke-width","2");
      cursorDot.setAttribute("visibility","hidden");
      svg.appendChild(cursorLine);
      svg.appendChild(cursorDot);

      const hitArea=document.createElementNS(ns,"rect");
      hitArea.setAttribute("class","chart-hit-area");
      hitArea.setAttribute("x","48");
      hitArea.setAttribute("y",String(top));
      hitArea.setAttribute("width",String(width-48-18));
      hitArea.setAttribute("height",String(height-top-bottom));
      hitArea.setAttribute("aria-label","Grafikte bir noktaya dokunarak tarih, saat ve tahmin değerini görüntüleyin");
      hitArea.setAttribute("tabindex","0");
      hitArea.style.touchAction="pan-y";
      hitArea.style.webkitTapHighlightColor="transparent";
      svg.appendChild(hitArea);

      const hideTooltip=()=>{
        clearScheduledTouchChartTooltip(hideTooltip);
        tooltip.hidden=true;
        cursorLine.setAttribute("visibility","hidden");
        cursorDot.setAttribute("visibility","hidden");
      };
      const showPoint=point=>{
        if(!point)return;
        cursorLine.setAttribute("x1",String(point.x));
        cursorLine.setAttribute("x2",String(point.x));
        cursorDot.setAttribute("cx",String(point.x));
        cursorDot.setAttribute("cy",String(point.y));
        cursorLine.setAttribute("visibility","visible");
        cursorDot.setAttribute("visibility","visible");

        const valueLabel=temperature
          ? "Sıcaklık: "+fmt(point.value,1)+" °C"
          : "Yağış: "+fmt(point.value,2)+" mm";
        const forecastFormatter=isEcmwf?chartDateTimeTR:forecastDateTimeTSI;
        const intervalLabel=!temperature&&point.intervalStart
          ? '<div class="chart-tooltip-meta">Yağış aralığı: '+esc(forecastFormatter(point.intervalStart))+' – '+esc(forecastFormatter(point.date))+(isEcmwf?" TSİ":"")+'</div>'
          : "";
        const intervalDuration=!temperature&&point.intervalHours
          ? '<div class="chart-tooltip-meta">'+point.intervalHours+' saatlik yağış dilimi</div>'
          : "";
        tooltip.innerHTML=
          '<div class="chart-tooltip-time">'+esc(forecastFormatter(point.date))+'</div>'+
          '<div class="chart-tooltip-value">'+esc(valueLabel)+'</div>'+
          intervalLabel+
          '<div class="chart-tooltip-meta">Tahmin adımı: +'+esc(point.forecastHour)+' saat</div>'+
          intervalDuration;
        tooltip.hidden=false;

        const layerRect=tooltipLayer.getBoundingClientRect();
        const svgRect=svg.getBoundingClientRect();
        const localX=(point.x/width)*svgRect.width+(svgRect.left-layerRect.left);
        const localY=(point.y/height)*svgRect.height+(svgRect.top-layerRect.top);
        const tooltipWidth=tooltip.offsetWidth;
        const tooltipHeight=tooltip.offsetHeight;
        const edgePadding=8;
        const gap=10;
        let desiredLeft=localX-tooltipWidth/2;
        // Keep the full popup visible: open left of points near the right edge,
        // and right of points near the left edge.
        if(localX+tooltipWidth/2>layerRect.width-edgePadding){
          desiredLeft=localX-tooltipWidth-gap;
        }else if(localX-tooltipWidth/2<edgePadding){
          desiredLeft=localX+gap;
        }
        const maxLeft=Math.max(edgePadding,layerRect.width-tooltipWidth-edgePadding);
        const clampedLeft=Math.min(maxLeft,Math.max(edgePadding,desiredLeft));
        const spaceAbove=localY-tooltipHeight-gap;
        const showBelow=spaceAbove<8;
        const desiredTop=showBelow?localY+gap:spaceAbove;
        const maxTop=Math.max(8,layerRect.height-tooltipHeight-8);
        tooltip.style.left=clampedLeft+"px";
        tooltip.style.top=Math.min(maxTop,Math.max(8,desiredTop))+"px";
        tooltip.classList.toggle("below",showBelow);
      };
      const selectNearestPoint=event=>{
        const rect=svg.getBoundingClientRect();
        if(!rect.width)return;
        const chartX=(event.clientX-rect.left)*(width/rect.width);
        let nearest=coords[0],distance=Math.abs(coords[0].x-chartX);
        for(let index=1;index<coords.length;index++){
          const candidateDistance=Math.abs(coords[index].x-chartX);
          if(candidateDistance<distance){
            nearest=coords[index];
            distance=candidateDistance;
          }
        }
        showPoint(nearest);
      };

      hitArea.addEventListener("pointermove",event=>{
        if(event.pointerType==="touch"){
          selectNearestPoint(event);
          scheduleTouchChartTooltipDismiss(hideTooltip);
          return;
        }
        selectNearestPoint(event);
      });
      hitArea.addEventListener("pointerdown",event=>{
        selectNearestPoint(event);
        if(event.pointerType==="touch"){
          try{hitArea.setPointerCapture(event.pointerId);}catch(_){}
          scheduleTouchChartTooltipDismiss(hideTooltip);
        }
      });
      hitArea.addEventListener("pointerup",event=>{
        if(event.pointerType==="touch")scheduleTouchChartTooltipDismiss(hideTooltip);
      });
      hitArea.addEventListener("pointerleave",event=>{
        if(event.pointerType!=="touch")hideTooltip();
      });
      hitArea.addEventListener("pointercancel",hideTooltip);
      hitArea.addEventListener("keydown",event=>{
        if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
        event.preventDefault();
        const currentX=Number(cursorDot.getAttribute("cx"));
        let currentIndex=coords.findIndex(point=>point.x===currentX);
        if(currentIndex<0)currentIndex=0;
        currentIndex=Math.max(0,Math.min(coords.length-1,currentIndex+(event.key==="ArrowRight"?1:-1)));
        showPoint(coords[currentIndex]);
      });
    }
    function renderChart(metric,targetId,sourceData=forecastData){
      const container=$(targetId);
      const points=sourceData&&sourceData.forecast_6_hourly;
      const temperature=metric==="temperature";
      const isEcmwf=sourceData&&sourceData.schema==="gfs-watch.ecmwf-eps.v1";
      const field=temperature?"temperature_2m_c":"precipitation_6h_mm";
      const title=temperature?"2 m sıcaklık · °C":(isEcmwf?"Tahmin adımı yağış birikimi · mm":"3 saatlik toplam yağış · mm");
      const counter=$(isEcmwf?(temperature?"ecmwf-temperature-count":"ecmwf-precipitation-count"):(temperature?"temperature-count":"precipitation-count"));
      if(!Array.isArray(points)){container.innerHTML='<div class="chart-empty">Tahmin verisi bulunamadı.</div>';return;}

      // GFS provides hourly data through +120h and then three-hourly data.
      // Display both charts on a uniform three-hour timeline.
      const byLead=points
        .map(point=>({...point,lead:Number(point.forecast_hour)}))
        .filter(point=>Number.isFinite(point.lead))
        .sort((a,b)=>a.lead-b.lead);

      let valid=[];
      if(temperature){
        valid=byLead
          .filter(point=>point.lead%3===0&&numeric(point[field]))
          .map(point=>({
            value:point[field],
            date:point.valid_time_utc,
            forecastHour:point.lead
          }));
      }else if(isEcmwf){
        valid=byLead.slice(1).map((endpoint,index)=>{
          const startPoint=byLead[index];
          return {
            value:endpoint.precipitation_6h_mm,
            date:endpoint.valid_time_istanbul,
            forecastHour:endpoint.lead,
            intervalStart:startPoint.valid_time_istanbul,
            intervalHours:Number(endpoint.precipitation_interval_hours)||endpoint.lead-startPoint.lead
          };
        }).filter(point=>numeric(point.value));
      }else{
        const threeHourEndpoints=byLead.filter(point=>point.lead>0&&point.lead%3===0);
        valid=threeHourEndpoints.map(endpoint=>{
          const startLead=endpoint.lead-3;
          const intervalPoints=byLead.filter(point=>point.lead>startLead&&point.lead<=endpoint.lead);
          const expectedCount=endpoint.lead<=120?3:1;
          const measured=intervalPoints.filter(point=>numeric(point[field]));
          const startPoint=byLead.find(point=>point.lead===startLead);
          if(measured.length!==expectedCount||!startPoint)return null;
          return {
            value:measured.reduce((total,point)=>total+point[field],0),
            date:endpoint.valid_time_istanbul,
            forecastHour:endpoint.lead,
            intervalStart:startPoint.valid_time_istanbul,
            intervalHours:3
          };
        }).filter(Boolean);
      }

      counter.textContent=temperature
        ? valid.length+" nokta · 3 saatlik"
        : valid.length+(isEcmwf?" aralık · 3 / 6 saatlik":" aralık · 3 saatlik");
      if(valid.length<2){container.innerHTML='<div class="chart-empty">Bu değişken için yeterli grafik verisi bulunmuyor.</div>';return;}

      const width=900,height=250,left=48,right=18,top=18,bottom=40;
      const min=Math.min(...valid.map(point=>point.value));
      const max=Math.max(...valid.map(point=>point.value));
      const span=(max-min)||1;
      const low=temperature?min-span*.16:Math.max(0,min-span*.12);
      const high=max+span*.16;
      const maxForecastHour=numeric(sourceData.forecast_horizon_hours)
        ? sourceData.forecast_horizon_hours
        : Math.max(...valid.map(point=>point.forecastHour));
      const xFor=hour=>left+(hour/maxForecastHour)*(width-left-right);
      const yFor=value=>top+((high-value)/(high-low))*(height-top-bottom);
      const coords=valid.map(point=>({
        x:xFor(point.forecastHour),
        y:yFor(point.value),
        value:point.value,
        date:point.date,
        forecastHour:point.forecastHour,
        intervalStart:point.intervalStart||null,
        intervalHours:point.intervalHours||0
      }));
      const line=coords.map((point,index)=>(index?"L":"M")+point.x.toFixed(1)+" "+point.y.toFixed(1)).join(" ");
      const last=coords[coords.length-1],first=coords[0];
      const area=line+" L "+last.x.toFixed(1)+" "+(height-bottom)+" L "+first.x.toFixed(1)+" "+(height-bottom)+" Z";
      const ticks=[0,1,2,3].map(index=>low+(high-low)*index/3);
      const grid=ticks.map(value=>{
        const y=yFor(value);
        return '<line x1="'+left+'" y1="'+y+'" x2="'+(width-right)+'" y2="'+y+'" stroke="rgba(194,220,232,.12)" stroke-dasharray="4 6"/><text x="'+(left-10)+'" y="'+(y+4)+'" fill="#91a9b8" font-size="11" text-anchor="end">'+fmt(value,temperature?0:1)+'</text>';
      }).join("");
      const markers=coords.filter((point,index)=>index===0||index===coords.length-1||index%8===0)
        .map(point=>'<circle cx="'+point.x+'" cy="'+point.y+'" r="3.2" fill="#c8f2ec" stroke="#133548" stroke-width="2"/>').join("");
      const labels=[coords[0],coords[Math.floor(coords.length/2)],coords[coords.length-1]]
        .map(point=>'<text x="'+point.x+'" y="'+(height-12)+'" fill="#91a9b8" font-size="7" text-anchor="middle">'+esc(new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit"}).format(new Date(point.date)))+'</text>').join("");
      const gradientId=targetId+"-fill";
      const stroke=temperature?"#7dd3d7":"#8abce8";
      container.innerHTML='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+title+' grafiği"><defs><linearGradient id="'+gradientId+'" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="'+stroke+'" stop-opacity=".28"/><stop offset="100%" stop-color="'+stroke+'" stop-opacity="0"/></linearGradient></defs>'+grid+'<path d="'+area+'" fill="url(#'+gradientId+')"/><path d="'+line+'" fill="none" stroke="'+stroke+'" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'+markers+labels+'</svg>';
      const svg=container.querySelector("svg");
      attachForecastChartTooltip(container,svg,coords,temperature,width,height,top,bottom,isEcmwf);
    }
    let latestRainForecastPoints=[],ecmwfRainLoaded=false;
    // The station rain badges consume the live ECMWF package (the same payload as the visible
    // ECMWF table). Every step carries the precipitation of its own interval, ending at the step's
    // valid time, so the badge reads exact interval edges instead of guessing a step length.
    function ecmwfRainPoints(doc){
      const list=doc&&Array.isArray(doc.forecasts)?doc.forecasts:[];
      const points=[];
      let previousHour=0;
      for(const item of list){
        const stamp=Date.parse(item&&item.valid_time_utc||"");
        const hour=Number(item&&item.forecast_hour);
        const mm=Number(item&&(item.precipitation_interval_mm!=null?item.precipitation_interval_mm:item.precipitation_6h_mm));
        let hours=Number(item&&item.precipitation_interval_hours);
        if(!Number.isFinite(hours)||hours<=0)hours=Number.isFinite(hour)&&hour>previousHour?hour-previousHour:3;
        if(Number.isFinite(hour))previousHour=hour;
        if(!Number.isFinite(stamp)||!Number.isFinite(mm)||!(hour>0))continue;
        points.push({stamp,mm,hours,validIso:item.valid_time_utc,tempC:Number(item.temperature_2m_c),humidity:Number(item.humidity_2m_percent)});
      }
      return points.sort((a,b)=>a.stamp-b.stamp);
    }
    function renderRainWindow(parsed){
      latestRainForecastPoints=Array.isArray(parsed)?parsed:[];
      const current=$("rain-brief-current"),forecast=$("rain-brief-forecast"),heavy=$("rain-brief-heavy");
      if(!forecast)return;
      // Hard guard: the forecast renderer is forbidden from writing the current-station badge.
      // That badge is exclusively controlled by renderStationCard().
      if(current) current.dataset.source="live-station";
      // Same clock as the ECMWF table: the table labels the published valid time minus 3 h
      // as TSİ (window.__METEOPT_CANONICAL_DATE_LABEL), so the sentence uses that exact label.
      const dateTime=ms=>window.__METEOPT_CANONICAL_DATE_LABEL(ms);
      const points=latestRainForecastPoints.filter(p=>Number.isFinite(p.stamp)&&Number.isFinite(p.mm)&&p.hours>0).sort((a,b)=>a.stamp-b.stamp);
      if(points.length<2){
        forecast.textContent=ecmwfRainLoaded?"MeteoPT ECMWF verisi yeterli değil; yağış zamanı hesaplanamıyor.":"MeteoPT ECMWF tahmini bekleniyor.";
        if(heavy){heavy.textContent="";heavy.hidden=true;}
        return;
      }
      const now=Date.now();
      // The MeteoPT table deliberately displays UTC forecast clock values as TSİ
      // (without adding +03:00). Compare forecast timestamps against the same
      // wall-clock scale; otherwise the countdown is exactly three hours too long.
      const tableClockNow=now+3*3600000;
      // 0.1-0.19 mm slots count as dry, except when the sea-effect precipitation rule holds for
      // that slot (same rule as the station-card badge): then the slot stays in the rain window.
      const seaEffect=window.GFSWatchSeaEffect;
      const rainySlot=p=>p.mm>=0.2||(p.mm>=0.1&&!!seaEffect&&seaEffect.slotActive(p.validIso,p.tempC,p.mm));
      const intervals=points.map(p=>({start:p.stamp-p.hours*3600000,end:p.stamp,mm:p.mm,hours:p.hours,rainy:rainySlot(p),tempC:p.tempC,humidity:p.humidity}))
        .filter(x=>x.rainy&&x.end>tableClockNow);
      const active=intervals.filter(x=>x.start<=tableClockNow&&x.end>tableClockNow);
      const upcoming=intervals.filter(x=>x.start>tableClockNow);
      if(active.length){
        // Yağış sürüyorsa, birbirine bitişik yağışlı model adımlarını birleştir
        // ve mevcut yağış periyodunun sona ereceği ilk kuru zamanı göster.
        const orderedRain=intervals.slice().sort((a,b)=>a.start-b.start);
        let dryAt=Math.max(...active.map(x=>x.end));
        let extended=true;
        while(extended){
          extended=false;
          for(const period of orderedRain){
            if(period.start<=dryAt&&period.end>dryAt){
              dryAt=period.end;
              extended=true;
            }
          }
        }
        const resumesAt=orderedRain
          .filter(period=>period.start>dryAt)
          .sort((a,b)=>a.start-b.start)[0];
        // Sentence times are ECMWF table row labels: the dry range runs from the first row after
        // the last rainy row to the last dry row before the next rainy row; the resume time is
        // that next rainy row's own label.
        const dryRows=points.filter(p=>p.stamp>dryAt&&(!resumesAt||p.stamp<resumesAt.end));
        const dryFrom=dryRows.length?dryRows[0].stamp:dryAt;
        if(resumesAt){
          const dryTo=dryRows.length?dryRows[dryRows.length-1].stamp:dryFrom;
          forecast.textContent="MeteoPT ECMWF tahminine göre kuru aralık: "+dateTime(dryFrom)+"–"+dateTime(dryTo)+". Yağışın "+dateTime(resumesAt.end)+" itibarıyla yeniden başlaması bekleniyor.";
        }else{
          forecast.textContent="MeteoPT ECMWF tahminine göre "+dateTime(dryFrom)+" itibarıyla yağış sona eriyor; tahmin süresinin kalanında yeniden yağış görünmüyor.";
        }
      }else if(upcoming.length){
        const next=upcoming[0],forecastAt=next.end,hours=Math.max(0,(forecastAt-tableClockNow)/3600000);
        const lead=hours<1?"1 saatten az":Math.round(hours)+" saat";
        forecast.innerHTML="MeteoPT ECMWF tahminine göre yaklaşık "+lead+" içinde<br>("+dateTime(forecastAt)+") yağış bekleniyor.";
      }else{
        forecast.textContent="MeteoPT ECMWF tahmininde mevcut zamandan sonra belirgin yağış görünmüyor.";
      }
      if(heavy){
        // "Kuvvetli" follows the MGM intensity classes, which are defined on a 12-hour total:
        // rain 21 mm and above; snow / sleet 5 mm water equivalent (about 5 cm, MGM "kuvvetli kar").
        // A window starts at every clearly rainy step (>= 1 mm) and the earliest window that reaches
        // the threshold is reported, so a minor early shower can never hide or replace the real event.
        const HEAVY_WINDOW_MS=12*3600000,HEAVY_RAIN_MM=21,HEAVY_SNOW_MM=5;
        const kindOfStep=x=>{
          const wb=typeof calculateWetBulb==="function"&&Number.isFinite(x.tempC)&&Number.isFinite(x.humidity)?calculateWetBulb(x.tempC,x.humidity):null;
          return typeof precipitationKind!=="function"?"unknown":precipitationKind(x.mm,Number.isFinite(x.tempC)?x.tempC:null,wb);
        };
        const ordered=intervals.slice().sort((a,b)=>a.start-b.start);
        let target=null;
        for(const first of ordered){
          if(first.mm<1)continue;
          const members=ordered.filter(x=>x.start>=first.start&&x.end<=first.start+HEAVY_WINDOW_MS);
          const total=members.reduce((sum,x)=>sum+x.mm,0);
          const peak=members.reduce((best,x)=>x.mm>best.mm?x:best,members[0]);
          const kind=kindOfStep(peak);
          const threshold=kind==="snow"||kind==="mixed"?HEAVY_SNOW_MM:HEAVY_RAIN_MM;
          if(total>=threshold){
            const last=members[members.length-1];
            target={first,total,kind,threshold,hours:Math.max(1,Math.round((last.end-first.start)/3600000))};
            break;
          }
        }
        if(target){
          const when=target.first.start<=tableClockNow?"Şu anda":" "+dateTime(target.first.end)+" itibarıyla";
          heavy.hidden=false;
          // Tür, penceredeki en yoğun tablo satırının sıcaklığı ve nemiyle (ıslak termometre) belirlenir; veri yoksa "yağış" kalır.
          const heavyWord=target.kind==="snow"?"kar":target.kind==="mixed"?"sulu kar":"yağış";
          heavy.textContent="Kuvvetli "+heavyWord+" uyarısı: "+when+" "+fmt(target.total,1)+" mm / "+target.hours+" saat ("+target.threshold+" mm ve üzeri) tahmin ediliyor.";
        }else{
          heavy.textContent="";
          heavy.hidden=true;
        }
      }
    }
    
    function attachStationHistoryTooltip(holder,svg,coords,width,height,top,bottom,color,forecastUTC=false){
      if(!coords.length||typeof document==="undefined")return;
      const tip=document.createElement("div");
      tip.className="station-history-tooltip";tip.hidden=true;tip.setAttribute("role","tooltip");
      document.body.appendChild(tip);
      const ns="http://www.w3.org/2000/svg",line=document.createElementNS(ns,"line"),dot=document.createElementNS(ns,"circle"),hit=document.createElementNS(ns,"rect");
      line.setAttribute("y1",String(top));line.setAttribute("y2",String(height-bottom));line.setAttribute("stroke","#e8fbf7");line.setAttribute("stroke-width","1");line.setAttribute("stroke-dasharray","3 4");line.setAttribute("visibility","hidden");
      dot.setAttribute("r","5");dot.setAttribute("fill",color);dot.setAttribute("stroke","#f4ffff");dot.setAttribute("stroke-width","2");dot.setAttribute("visibility","hidden");
      hit.setAttribute("class","station-chart-hit-area");hit.setAttribute("x","42");hit.setAttribute("y",String(top));hit.setAttribute("width",String(width-54));hit.setAttribute("height",String(height-top-bottom));hit.setAttribute("fill","transparent");hit.setAttribute("tabindex","0");hit.setAttribute("aria-label","Grafikte zaman seçerek ölçüm ayrıntılarını görüntüleyin");hit.style.cursor="crosshair";hit.style.touchAction="pan-y";hit.style.webkitTapHighlightColor="transparent";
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
        const stampLabel=forecastUTC?forecastDateTimeTSI(p.time):chartDateTimeTR(p.time)+" TSİ";
        tip.innerHTML='<div class="station-history-tooltip-time">'+esc(stampLabel)+'</div><div class="station-history-tooltip-value">'+esc(p.valueLabel)+'</div>'+(p.detail?'<div class="station-history-tooltip-detail">'+esc(p.detail)+'</div>':"");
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
    function renderStationTemperatureTrend(samples,stationName){
      if(window.GFSDaySummary)window.GFSDaySummary.setObserved(samples);
      stationName=stationName||"İstasyon";const holder=$("station-temperature-trend"),meta=$("station-trend-meta");if(!holder)return;
      const now=Date.now(),windowMs=86400000,bucketMs=600000;
      // Standardize the station time axis: exact hour boundaries, shared by temperature and rain.
      const chartEnd=Math.floor(now/3600000)*3600000,start=chartEnd-windowMs;
      const valid=(Array.isArray(samples)?samples:[]).map(s=>({time:Date.parse(s.fetched_at_utc||s.observed_at_utc||s.logged_at_utc||""),temperature:reading(s.temperature_2m_c)})).filter(s=>Number.isFinite(s.time)&&Number.isFinite(s.temperature)&&s.time>=start&&s.time<=now).sort((x,y)=>x.time-y.time);
      const bins=[];for(let t=start;t<now;t+=bucketMs)bins.push({start:t,values:[]});
      valid.forEach(s=>{const i=Math.floor((s.time-start)/bucketMs);if(i>=0&&i<bins.length)bins[i].values.push(s.temperature);});
      const data=bins.map((bin,index)=>({index,start:bin.start,count:bin.values.length,min:bin.values.length?Math.min(...bin.values):null,max:bin.values.length?Math.max(...bin.values):null,mean:bin.values.length?bin.values.reduce((a,v)=>a+v,0)/bin.values.length:null})).filter(x=>x.count);
      const coverage=valid.length?Math.min(24,Math.max(0,(now-valid[0].time)/3600000)):0;
      if(meta)meta.textContent=stationName+" · "+valid.length+" kayıt · "+(coverage>=23.9?"24 saat arşiv kapsamı":"arşiv kapsamı "+fmt(coverage,1)+" saat")+" · 10 dk ortalama / min–maks";
      if(!data.length){
        ["station-temp-range-badge","station-rain-range-badge"].forEach(id=>{const el=$(id);if(el){el.hidden=true;el.textContent="";}});
        holder.innerHTML='<div class="station-trend-empty">İlk sıcaklık kaydı bekleniyor. '+esc(stationName)+' ölçümleri geldikçe grafik dolacak.</div>';return;
      }
      const maxSample=valid.reduce((best,s)=>!best||s.temperature>best.temperature?s:best,null);
      const minSample=valid.reduce((best,s)=>!best||s.temperature<best.temperature?s:best,null);
      const tempRangeBadge=$("station-temp-range-badge");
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
      if(typeof document!=="undefined"){const svg=holder.querySelector("svg");attachStationHistoryTooltip(holder,svg,data.map(p=>({x:xb(p),y:yv(p.mean),time:p.start+bucketMs/2,valueLabel:fmt(p.mean,1)+" °C ortalama",detail:"10 dk · Min "+fmt(p.min,1)+" °C · Maks "+fmt(p.max,1)+" °C · "+p.count+" kontrol"})),width,height,top,bottom,"#7dd3d7");}
    }
    // The "Son 24 saat" charts used a fixed 560×200 viewBox; in the 262 px desktop
    // card that scaled the 10 px labels down to ~5 px. Draw at the box's real pixel
    // size instead, so text stays 10 px, and thin out hour labels to fit.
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
    function renderEyupsultanHourlyRain(samples,stationName,holder,meta,currentObservation){
      const now=Date.now(),windowMs=86400000,hourMs=3600000;
      // Same time axis as the temperature chart (exact hour boundaries, ending at the current hour),
      // so both station charts show identical labels. The still-running hour is plotted as a
      // provisional point at the right edge; one point per hourly slot is kept.
      const chartEnd=Math.floor(now/hourMs)*hourMs,start=chartEnd-windowMs;
      const rows=Array.isArray(samples)?samples.slice():[];

      // The live observation is always a valid fallback and is also used to
      // populate the current (still-running) hour when the archive is empty.
      if(currentObservation&&numeric(currentObservation.precipitation_1h_mm)){
        rows.push({
          observed_at_utc:currentObservation.observed_at_utc||currentObservation.fetched_at_utc,
          precipitation_1h_mm:currentObservation.precipitation_1h_mm
        });
      }

      // MGM's precipitation_1h_mm is a rolling one-hour accumulation.
      // Keep the latest reading in each hourly slot so the chart advances
      // once per hour instead of drawing every 5/10-minute poll.
      const rawByTime=new Map();
      rows.forEach(sample=>{
        const time=Date.parse(sample.observed_at_utc||sample.logged_at_utc||"");
        const mm=sample.precipitation_1h_mm==null?NaN:Number(sample.precipitation_1h_mm);
        if(Number.isFinite(time)&&time>=start&&time<=now&&Number.isFinite(mm)&&mm>=0){
          rawByTime.set(time,{time,mm});
        }
      });

      const hourlyPoints=new Map();
      [...rawByTime.values()].sort((a,b)=>a.time-b.time).forEach(point=>{
        const slot=Math.floor(point.time/hourMs);
        const previous=hourlyPoints.get(slot);
        if(!previous||point.time>previous.time)hourlyPoints.set(slot,point);
      });
      const points=[...hourlyPoints.values()].sort((a,b)=>a.time-b.time);

      const rainRangeBadge=$( "station-rain-range-badge" );
      if(!points.length){
        if(rainRangeBadge){rainRangeBadge.hidden=true;rainRangeBadge.textContent="";}
        holder.innerHTML='<div class="station-trend-empty">MGM saatlik yağış arşivi henüz oluşuyor. İlk ölçüm geldiğinde grafik otomatik başlayacak.</div>';
        if(meta)meta.textContent=stationName+" · MGM · saatlik arşiv oluşturuluyor";
        return;
      }

      // Görünüm Köy sayfasındaki yağış grafiğiyle aynı: alan dolgusu, kalın çizgi, 5 eşit çizgi, son noktada beyaz işaret.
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
      // Görünmez dokunma/üzerine gelme hedefleri: her saatin değeri tarayıcı ipucu ve erişilebilirlik için başlıkta kalır.
      const targets=points.map(point=>{
        const provisional=((Math.floor(point.time/hourMs)+1)*hourMs>now);
        return '<circle cx="'+x(point.time).toFixed(1)+'" cy="'+y(point.mm).toFixed(1)+'" r="6" fill="transparent"><title>'+esc(timeTR(point.time))+' · '+fmt(point.mm,1)+' · son 1 saatte '+fmt(point.mm,1)+' mm'+(provisional?' (saat dolmadı, artabilir)':'')+'</title></circle>';
      }).join("");
      const lastDot='<circle cx="'+x(last.time).toFixed(1)+'" cy="'+y(last.mm).toFixed(1)+'" r="6" fill="#f1fff9" stroke="#a4e7d5" stroke-width="1.5"/>';
      holder.innerHTML='<svg viewBox="0 0 '+width+' '+height+'" role="img" aria-label="'+esc(stationName)+' son 24 saatteki saatlik kayan yağış toplamı; her saatten bir ölçüm">'+grid+gap+'<path d="'+area+'" fill="rgba(125,211,215,.10)" stroke="none"/><path d="'+line+'" fill="none" stroke="#8edbd2" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>'+singles+lastDot+targets+labels+'</svg>';

      const completedPoints=points.filter(point=>((Math.floor(point.time/hourMs)+1)*hourMs<=now));
      const latest=completedPoints.length?completedPoints[completedPoints.length-1]:points[points.length-1];
      if(rainRangeBadge){
        const peak=points.reduce((best,p)=>!best||p.mm>best.mm?p:best,null);
        // The archive may cover less than 24 h; name the real span instead of claiming 24 h.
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
        return {
          x:x(point.time),y:y(point.mm),time:point.time,
          valueLabel:"Son 1 saatte "+fmt(point.mm,1)+" mm",
          detail:provisional?"Saat dolmadı, değer artabilir":timeTR(point.time)
        };
      }),width,height,top,bottom,"#8edbd2");
    }
    function renderStationRainTrend(samples,stationName){
      const holder=$("station-rain-trend"),meta=$("station-rain-meta");if(!holder)return;
      const caption=$("station-rain-caption"),title=$("station-rain-title");
      if(title)title.textContent="Yağış";
      if(activeStation==="eyupsultan"||activeStation==="sisli"||activeStation==="enka"){
        if(caption)caption.textContent="mm · kayan 1 saatlik toplam";
        const observation=activeStation==="sisli"?sisliStationObservation:eyupsultanStationObservation;
        return renderEyupsultanHourlyRain(samples,stationName,holder,meta,observation);
      }
      return;
    }
    // Charts are drawn at their box's pixel size, so redraw when that box changes
    // width (window resize, phone rotation, a hidden card becoming visible).
    (function watchStationChartSize(){
      let timer=0;
      const check=()=>{
        const holder=$("station-temperature-trend");
        if(!holder||!holder.querySelector("svg"))return;
        const width=holder.clientWidth,drawn=Number(holder.dataset.drawnWidth||0);
        if(width&&Math.abs(width-drawn)>8)renderStationHistory();
      };
      const schedule=()=>{clearTimeout(timer);timer=setTimeout(check,150);};
      const holder=$("station-temperature-trend");
      if(holder&&typeof ResizeObserver==="function")new ResizeObserver(schedule).observe(holder);
      window.addEventListener("resize",schedule);
    })();
    // Balkon: sensör sıcaklık/nem + MGM Eyüpsultan diğer veriler. Seçilince veri anahtarı "eyupsultan" kalır,
    // yalnızca kartın sıcaklık/nem alanları ve sıcaklık geçmişi Balkon verisiyle değişir.
    var balkonMode=false,balkonObservation=null,balkonHistorySamples=[];
    function eyupsultanTemperatureSamples(){return balkonMode&&balkonHistorySamples.length?balkonHistorySamples:eyupsultanStationHistorySamples;}
    function renderStationHistory(){
      const stationName=balkonMode?"Balkon":activeStation==="eyupsultan"?"Eyüpsultan":activeStation==="sisli"?"Şişli":"ENKA Balmumcu";
      const samples=activeStation==="eyupsultan"?eyupsultanTemperatureSamples():activeStation==="sisli"?sisliStationHistorySamples:enkaStationHistorySamples;
      $("history-station-source").textContent=stationName.toLocaleUpperCase("tr-TR")+" · GERÇEK ÖLÇÜMLER";
      $("station-history-panel").setAttribute("aria-label",stationName+" son 24 saat geçmişi");
      $("history-source-note").hidden=false;
      const enkaCamera=activeStation==="enka"&&enkaStationObservation&&enkaStationObservation.observation_method==="enka-camera-overlay";
      $("history-source-note").textContent=activeStation==="enka"?(enkaCamera?"Sıcaklık, nem, basınç ve rüzgâr: ENKA kamera yedek kaynak. Yağış: MGM Şişli ölçümleri.":"Sıcaklık, nem, basınç ve rüzgâr: ENKA WeatherLink. Yağış: MGM Şişli ölçümleri."):activeStation==="eyupsultan"?"Sıcaklık ve yağış: MGM Eyüpsultan ölçümleri.":"Sıcaklık ve yağış: MGM Şişli ölçümleri.";
      if(balkonMode)$("history-source-note").textContent="Sıcaklık ve nem: balkon sensörü. Yağış, rüzgâr ve basınç: MGM Eyüpsultan ölçümleri.";
      renderStationTemperatureTrend(samples,stationName);
      // Balmumcu rainfall intentionally uses the Şişli MGM archive.
      // Eyüpsultan and Şişli keep their own rainfall archives.
      const dedicatedRainSamples=activeStation==="enka"?sisliStationRainHistorySamples:activeStation==="eyupsultan"?eyupsultanStationRainHistorySamples:sisliStationRainHistorySamples;
      // Fallback to the selected station archive if the rainfall-source archive is not loaded yet.
      const fallbackRainSamples=activeStation==="enka"?sisliStationHistorySamples:activeStation==="eyupsultan"?eyupsultanStationHistorySamples:sisliStationHistorySamples;
      const rainSamples=dedicatedRainSamples.length?dedicatedRainSamples:fallbackRainSamples;
      renderStationRainTrend(rainSamples,stationName);
    }

    
    function calculateWetBulb(tempC, humidityPercent) {
      if (!Number.isFinite(tempC) || !Number.isFinite(humidityPercent) ||
          tempC < -20 || tempC > 50 || humidityPercent < 5 || humidityPercent > 100) return null;
      if (humidityPercent === 100) return tempC;
      const rh = Math.min(humidityPercent, 99);
      const value = tempC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659))
        + Math.atan(tempC + rh)
        - Math.atan(rh - 1.676331)
        + 0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh)
        - 4.686035;
      return Number.isFinite(value) ? Math.min(tempC, value) : null;
    }

/* feels-like:start */
    function calculateFeelsLike(tempC, humidity, windKmh) {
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

    function updateStationLiveRanges(station) {
      const rangeText=(min,max,unit)=>"min "+fmt(min,1)+unit+" · maks "+fmt(max,1)+unit;
      const history=activeStation==="enka"?enkaStationHistorySamples:activeStation==="sisli"?sisliStationHistorySamples:eyupsultanTemperatureSamples();
      const rows=Array.isArray(history)?history:[];
      const now=Date.now(),cutoff=now-86400000;
      const recent=rows.filter(s=>{
        const t=Date.parse(s.observed_at_utc||s.logged_at_utc||"");
        return Number.isFinite(t)&&t>=cutoff&&t<=now+300000;
      });
      const tempValues=recent.map(s=>reading(s.temperature_2m_c)).filter(Number.isFinite);
      const tempEl=$("station-live-temp-range");
      if(tempEl){
        if(tempValues.length){tempEl.textContent=rangeText(Math.min(...tempValues),Math.max(...tempValues),"°");tempEl.hidden=false}
        else{tempEl.textContent="";tempEl.hidden=true}
      }

      const rainHistory=activeStation==="enka"?sisliStationRainHistorySamples:activeStation==="eyupsultan"?eyupsultanStationRainHistorySamples:sisliStationRainHistorySamples;
      const rainRows=Array.isArray(rainHistory)&&rainHistory.length?rainHistory:rows;
      const rainValues=rainRows.filter(s=>{
        const t=Date.parse(s.observed_at_utc||s.logged_at_utc||"");
        const mm=reading(s.precipitation_1h_mm);
        return Number.isFinite(t)&&t>=cutoff&&t<=now+300000&&Number.isFinite(mm)&&mm>=0;
      }).map(s=>Number(s.precipitation_1h_mm));
      if(station&&Number.isFinite(Number(station.precipitation_1h_mm)))rainValues.push(Number(station.precipitation_1h_mm));
      const rainEl=$("station-live-rain-range");
      if(rainEl){
        if(rainValues.length){rainEl.textContent=rangeText(Math.min(...rainValues),Math.max(...rainValues)," mm");rainEl.hidden=false}
        else{rainEl.textContent="";rainEl.hidden=true}
      }

      const feelsEl=$("feels-like-24h");
      if(feelsEl){
        const archivedMin=station&&numeric(station.feels_like_24h_min_c)?Number(station.feels_like_24h_min_c):null;
        const archivedMax=station&&numeric(station.feels_like_24h_max_c)?Number(station.feels_like_24h_max_c):null;
        const feelsValues=recent.map(s=>{
          const stored=reading(s.feels_like_c);
          return Number.isFinite(stored)?stored:calculateFeelsLike(s.temperature_2m_c,s.humidity_percent,s.wind_speed_10m_kmh);
        }).filter(Number.isFinite);
        const minFeels=archivedMin!==null&&archivedMax!==null?archivedMin:(feelsValues.length?Math.min(...feelsValues):null);
        const maxFeels=archivedMin!==null&&archivedMax!==null?archivedMax:(feelsValues.length?Math.max(...feelsValues):null);
        if(minFeels!==null&&maxFeels!==null){
          feelsEl.hidden=false;feelsEl.removeAttribute("hidden");feelsEl.textContent="min "+fmt(minFeels,1)+"° · maks "+fmt(maxFeels,1)+"°";
        }else{feelsEl.hidden=true;feelsEl.textContent=""}
      }
    }

    function updateStation24hDiff(station) {
      const el = $("station-24h-diff");
      
      if (!el) return;
      el.textContent = "";
      
      if (!station || !numeric(station.temperature_2m_c)) return;
      const current = Number(station.temperature_2m_c);
      const samples = activeStation === "enka" ? enkaStationHistorySamples : activeStation === "sisli" ? sisliStationHistorySamples : eyupsultanTemperatureSamples();
      if (Array.isArray(samples) && samples.length) {
        const now = Date.now();
        const target = now - 86400000;
        let best = null;
        let bestDiff = Infinity;
        for (const s of samples) {
          const t = Date.parse(s.observed_at_utc || s.logged_at_utc || "");
          const temp = reading(s.temperature_2m_c);
          if (!Number.isFinite(t) || !Number.isFinite(temp)) continue;
          const diff = Math.abs(t - target);
          if (diff < bestDiff && diff < 3 * 3600000) {
            bestDiff = diff;
            best = temp;
          }
        }
        if (best !== null) {
          const delta = current - best;
          const absDelta = Math.abs(delta);
          if (absDelta < 0.05) {
            el.textContent = "Son 24 saatle aynı";
          } else {
            const dir = delta > 0 ? "daha sıcak" : "daha soğuk";
            el.textContent = "Son 24 saatten " + fmt(absDelta, 1) + "° " + dir;
          }
        }
      }
      const wetBulbValueEl = $("wetbulb-value");
      if (wetBulbValueEl) {
        const storedWetBulb = numeric(station.wet_bulb_c) ? Number(station.wet_bulb_c) : null;
        const calculatedWetBulb = calculateWetBulb(current, Number(station.humidity_percent));
        const wetBulb = storedWetBulb !== null ? storedWetBulb : calculatedWetBulb;
        wetBulbValueEl.innerHTML = wetBulb !== null && Number.isFinite(wetBulb)
          ? fmt(wetBulb, 1) + "<span class=\"unit\">°</span>"
          : "—<span class=\"unit\">°</span>";
      }
    }
    function stationObservationIsFresh(station){
      if(!station||!numeric(station.temperature_2m_c)||!station.observed_at_utc)return false;
      const observedAt=Date.parse(station.observed_at_utc);
      if(!Number.isFinite(observedAt))return false;
      const ageMinutes=Math.max(0,(Date.now()-observedAt)/60000);
      // Keep showing the last known reading for up to 90 minutes so a short
      // collection outage does not blank the homepage.
      return ageMinutes<=90;
    }
    // Yağış türü: sitenin ortak kuralı (precipitation-type.js, ıslak termometre <= 0,9 °C kar).
    // Kural yüklenmemişse ya da veri eksikse tür "unknown" kalır ve eski "Yağışlı" metni korunur.
    function precipitationKind(precipitationMm,tempC,wetBulbC){
      const rules=typeof window!=="undefined"?window.IstanbulHavasiPrecipitationRules:null;
      if(!rules||typeof rules.classify!=="function")return "unknown";
      const result=rules.classify(precipitationMm,tempC,wetBulbC);
      return result&&result.category?result.category:"unknown";
    }
    function precipitationWord(kind){return kind==="snow"?"Kar yağışı":kind==="mixed"?"Sulu kar":"Yağışlı";}
    function stationWeatherSymbol(rain1h,kind){
      const mm=numeric(rain1h)?rain1h:0;
      if(mm>0&&kind==="snow")return "🌨️";
      if(mm>0&&kind==="mixed")return "🌧️";
      if(mm>0&&mm<1&&kind==="rain")return "🌦️";
      return symbolFor(mm);
    }
    function renderStationCard(station){
      if(balkonMode&&balkonObservation&&station&&station===eyupsultanStationObservation)station=balkonObservation;
      const hasStation=!!station;
      const stationName=station&&station.station_name?station.station_name:(activeStation==="enka"?"ENKA Balmumcu":activeStation==="sisli"?"Şişli":"Eyüpsultan");
      $("station-card-title").textContent=stationName+" · İstanbul";
      const fallbackLabel=$("station-source-fallback");
      if(fallbackLabel)fallbackLabel.hidden=!(activeStation==="enka"&&hasStation&&station.observation_method==="enka-camera-overlay");
      const observed=hasStation&&station.observed_at_utc?new Date(station.observed_at_utc):null;
      const observedValid=observed&&!Number.isNaN(observed.getTime());
      const ageMinutes=observedValid?Math.max(0,(Date.now()-observed.getTime())/60000):null;
      const isFresh=stationObservationIsFresh(station);
      $("temperature").textContent=isFresh&&numeric(station.temperature_2m_c)?fmt(station.temperature_2m_c,1)+"°":"—°";
      $("wind").innerHTML=isFresh&&numeric(station.wind_speed_10m_kmh)?fmt(station.wind_speed_10m_kmh,1)+'<span class="unit">km/sa</span>':'—<span class="unit">km/sa</span>';
      const direction=hasStation?(station.wind_direction_tr||windDirectionTr[station.wind_direction_cardinal]||station.wind_direction_cardinal):null;
      $("wind-direction").textContent=isFresh&&direction?direction:"Yön —";
      // Rainfall source: Balmumcu uses Şişli MGM; Eyüpsultan and Şişli use their own MGM observation.
      const rainSource=activeStation==="enka"||activeStation==="sisli"?sisliStationObservation:eyupsultanStationObservation;
      const rain1h=rainSource&&typeof rainSource.precipitation_1h_mm==="number"?rainSource.precipitation_1h_mm:null;
      $("rain").innerHTML=numeric(rain1h)?fmt(rain1h,1)+'<span class="unit">mm</span>':'—<span class="unit">mm</span>';
      // Yağış türü, istasyonun kendi sıcaklığı ve ıslak termometresiyle belirlenir (kar / sulu kar / yağmur).
      const kindTemp=isFresh&&numeric(station.temperature_2m_c)?Number(station.temperature_2m_c):null;
      const kindWetBulb=isFresh?(numeric(station.wet_bulb_c)?Number(station.wet_bulb_c):calculateWetBulb(kindTemp,Number(station.humidity_percent))):null;
      const precipKind=numeric(rain1h)&&rain1h>0?precipitationKind(rain1h,kindTemp,kindWetBulb):"none";
      const rainBriefCurrent=$("rain-brief-current");
      if(rainBriefCurrent){
        const windSpeed=Number(station&&station.wind_speed_10m_kmh);
        const rawWindDirection=String(station&&(
          station.wind_direction_cardinal||
          station.wind_direction_tr||
          station.wind_direction||
          ""
        )).trim();
        const windCardinal=(()=>{
          const v=rawWindDirection.toUpperCase().replace(/[İI]/g,"I");
          const map={
            "N":"N","NORTH":"N","KUZEY":"N",
            "NNE":"NNE","NORTH-NORTHEAST":"NNE","KUZEY-KUZEYDOĞU":"NNE","KUZEY KUZEYDOĞU":"NNE",
            "NNW":"NNW","NORTH-NORTHWEST":"NNW","KUZEY-KUZEYBATI":"NNW","KUZEY KUZEYBATI":"NNW",
            "NW":"NW","NORTHWEST":"NW","KUZEYBATI":"NW","KUZEY BATI":"NW",
            "NE":"NE","NORTHEAST":"NE","KUZEYDOĞU":"NE","KUZEY DOĞU":"NE","KUZEYDOGU":"NE","KUZEY DOGU":"NE",
            "NEE":"NE","NWW":"NW",
            "WNW":"WNW","WEST-NORTHWEST":"WNW","BATI-KUZEYBATI":"WNW","BATI KUZEYBATI":"WNW",
            "ENE":"ENE","EAST-NORTHEAST":"ENE","DOĞU-KUZEYDOĞU":"ENE","DOĞU KUZEYDOĞU":"ENE",
            "W":"W","WEST":"W","BATI":"W",
            "WSW":"WSW","WEST-SOUTHWEST":"WSW","BATI-GÜNEYBATI":"WSW","BATI GÜNEYBATI":"WSW",
            "S":"S","SOUTH":"S","GÜNEY":"S","GUNEY":"S",
            "SSW":"SSW","SOUTH-SOUTHWEST":"SSW","GÜNEY-GÜNEYBATI":"SSW","GÜNEY GÜNEYBATI":"SSW",
            "SSE":"SSE","SOUTH-SOUTHEAST":"SSE","GÜNEY-GÜNEYDOĞU":"SSE","GÜNEY GÜNEYDOĞU":"SSE",
            "SW":"SW","SOUTHWEST":"SW","GÜNEYBATI":"SW","GÜNEY BATI":"SW","GUNEYBATI":"SW","GUNEY BATI":"SW"
          };
          if(map[v]) return map[v];
          const d=Number(station&&(
            station.wind_direction_degrees||
            station.wind_direction
          ));
          if(Number.isFinite(d)){
            return ["N","NNE","NE","ENE","E","ESE","SE","SSE","S","SSW","SW","WSW","W","WNW","NW","NNW"][Math.round((((d%360)+360)%360)/22.5)%16];
          }
          return "";
        })();
        let windBadge="";
        if(Number.isFinite(windSpeed)&&windSpeed>=WIND_BADGE_MIN_KMH){
          if(windCardinal==="NNW"||windCardinal==="NW"||windCardinal==="WNW") windBadge="Karayel hakim";
          else if(windCardinal==="NNE"||windCardinal==="NE"||windCardinal==="ENE") windBadge="Poyraz hakim";
          else if(windCardinal==="N") windBadge="Rüzgarlı";
          else if(windCardinal==="S"||windCardinal==="SSW"||windCardinal==="SW"||windCardinal==="SSE"||windCardinal==="WSW"||windCardinal==="W") windBadge="Lodos hakim";
        }
        const rainLabel=(rain1h!==null && rain1h>0)
          ? precipitationWord(precipKind)+" · "+fmt(rain1h,1)+" mm / son 1 saat"
          : "Yağış yok";
        rainBriefCurrent.textContent=windBadge
          ? rainLabel+" · "+windBadge
          : rainLabel;
      }
      const rainDetail=$("rain-detail");
      if(rainDetail)rainDetail.textContent="Son 1 saat";
      $("humidity").innerHTML=isFresh&&numeric(station.humidity_percent)?fmt(station.humidity_percent,0)+'<span class="unit">%</span>':'—<span class="unit">%</span>';
      const feels = isFresh ? calculateFeelsLike(station.temperature_2m_c, station.humidity_percent, station.wind_speed_10m_kmh) : null;
      const feelsEl = $("feels-like");
      if (feelsEl) {
        const archivedFeels = station && numeric(station.feels_like_c) ? Number(station.feels_like_c) : feels;
        feelsEl.innerHTML = (archivedFeels !== null) ? fmt(archivedFeels, 1) + '<span class="unit">°</span>' : '—<span class="unit">°</span>';
      }
      const feelsRangeEl = $("feels-like-24h");
      if (feelsRangeEl) {
        const minFeels = hasStation && numeric(station.feels_like_24h_min_c) ? Number(station.feels_like_24h_min_c) : null;
        const maxFeels = hasStation && numeric(station.feels_like_24h_max_c) ? Number(station.feels_like_24h_max_c) : null;
        if (isFresh && minFeels !== null && maxFeels !== null) {
          feelsRangeEl.dataset.min = fmt(minFeels, 1);
          feelsRangeEl.dataset.max = fmt(maxFeels, 1);
          feelsRangeEl.hidden = false;
          feelsRangeEl.textContent = "";
        } else {
          feelsRangeEl.hidden = true;
          feelsRangeEl.textContent = "";
        }
      }
      const livePressure=isFresh?(numeric(station.actual_station_pressure_hpa)?Number(station.actual_station_pressure_hpa):numeric(station.station_pressure_hpa)?Number(station.station_pressure_hpa):null):null;
      $("pressure").innerHTML=livePressure!==null?fmt(livePressure,1)+'<span class="unit">hPa</span>':'—<span class="unit">hPa</span>';
      $("pressure-detail").textContent="";
      $("pressure-detail").hidden=true;
      $("weather-symbol").textContent=stationWeatherSymbol(rain1h,precipKind);
      updateStationSky();
      if(hasStation){
        const stale=!isFresh;
        const observedText=observedValid?new Intl.DateTimeFormat("tr-TR",{timeZone:"Europe/Istanbul",dateStyle:"short",timeStyle:"short"}).format(observed):"zaman bilinmiyor";
        const ageText=ageMinutes===null?"":ageMinutes<60?Math.round(ageMinutes)+" dk önce":(ageMinutes/60).toFixed(1).replace(".",",")+" saat önce";
        const enkaWaitingForOcr=activeStation==="enka"&&stale&&station.observation_method!=="enka-camera-overlay";
        const sourceLabel=station.observation_method==="enka-camera-overlay"?"ENKA · OCR":station.station_id==="BALKON-NOVATO-SHT40"?"Balkon sensörü + MGM 18101"+(station.sensor_battery_state==="low"?" · SENSÖR PİLİ DÜŞÜK":""):station.station_id==="18101"?"MGM 18101":station.station_id==="18401"?"MGM 18401":station.station_id==="ENKA-BALMUMCU-WEATHERLINK"||station.observation_method==="weatherlink-currentvalues-html"?"ENKA WeatherLink":(station.source||"İstasyon");
        const displaySourceLabel=enkaWaitingForOcr?"ENKA · OCR bekleniyor":sourceLabel;
        $("station-observation-meta").textContent=enkaWaitingForOcr?"Güncel ölçüm bekleniyor · kamera OCR devreye alınıyor":(stale?"Gecikmeli ölçüm":"Son ölçüm")+" · "+observedText+" TSİ · "+ageText+" · "+displaySourceLabel;
        updateStationLiveRanges(isFresh&&!enkaWaitingForOcr?station:null);
        updateStation24hDiff(isFresh&&!enkaWaitingForOcr?station:null);
        $("freshness").textContent=enkaWaitingForOcr?"OCR BEKLENİYOR":stale?"ÖLÇÜM ESKİ":"CANLI ÖLÇÜM";
        $("freshness").classList.toggle("stale",stale||enkaWaitingForOcr);
        const alert=$("station-alert");
        alert.hidden=!stale;
        if(stale)alert.textContent=enkaWaitingForOcr?"⚠ ENKA WeatherLink güncel değil. Kamera OCR ölçümü bekleniyor.":observedValid?"⚠ "+sourceLabel+" veri kaynağı güncel ölçüm sağlamıyor.":"⚠ İstasyon ölçüm zamanı doğrulanamadı; veri zaman damgası kontrol edilemiyor.";
      }else{
        $("station-observation-meta").textContent=stationName+" istasyon verisine şu anda ulaşılamıyor.";
        updateStationLiveRanges(null);
        updateStation24hDiff(null);
        $("freshness").textContent="İSTASYON VERİSİ YOK";
        $("freshness").classList.add("stale");
        $("station-alert").hidden=false;
        $("station-alert").textContent="⚠ "+stationName+" istasyon verisi alınamadı. Kartta güncel ölçüm bulunmuyor.";
      }
      fitStationStats();
    }
    function updateStationSky(now){
      const skyApi=window.IstanbulSky;
      const line=$("station-sun-times");
      const moon=$("station-moon");
      if(!skyApi||typeof skyApi.istanbulSky!=="function")return;
      const sky=skyApi.istanbulSky(now instanceof Date?now:new Date());
      if(line)line.textContent=sky.text;
      if(!moon)return;
      moon.hidden=!sky.night;
      if(!sky.night)return;
      const icon=$("station-moon-icon");
      const name=$("station-moon-name");
      if(icon)icon.innerHTML=skyApi.moonPhaseSvg(now instanceof Date?now:new Date());
      if(name)name.textContent=sky.moon.name;
    }
    updateStationSky();
    window.setInterval(updateStationSky,60000);
    function renderStationGap(){
      const node=$("station-temp-compare");
      if(!node)return;
      const stationMap={
        enka:enkaStationObservation,
        eyupsultan:eyupsultanStationObservation,
        sisli:sisliStationObservation,
        balkon:balkonObservation
      };
      // Compare against the adjacent station button: ENKA→Eyüpsultan, Eyüpsultan→Şişli, Şişli→Eyüpsultan.
      const otherKey=balkonMode?"eyupsultan":activeStation==="enka"?"eyupsultan":activeStation==="eyupsultan"?"sisli":"eyupsultan";
      const hereStation=stationMap[balkonMode?"balkon":activeStation];
      const otherStation=stationMap[otherKey];
      const hide=()=>{node.hidden=true;node.textContent="";};
      if(!stationObservationIsFresh(hereStation)||!stationObservationIsFresh(otherStation)){hide();return;}
      const hereAt=Date.parse(hereStation.observed_at_utc||"");
      const otherAt=Date.parse(otherStation.observed_at_utc||"");
      // The Balkon sensor reports roughly every 30 min, so a 31 min gap to the MGM
      // reading is normal there; the other stations report every few minutes.
      const maxGapMs=(balkonMode?90:30)*60000;
      if(!Number.isFinite(hereAt)||!Number.isFinite(otherAt)||Math.abs(hereAt-otherAt)>maxGapMs){hide();return;}
      const here=Number(hereStation.temperature_2m_c);
      const there=Number(otherStation.temperature_2m_c);
      if(!Number.isFinite(here)||!Number.isFinite(there)){hide();return;}
      const other=otherKey==="sisli"?"Şişli":otherKey==="enka"?"ENKA Balmumcu":"Eyüpsultan";
      const otherFrom=otherKey==="sisli"?"Şişli'den":other+"'dan";
      const delta=here-there;
      const gap=Math.abs(delta);
      node.hidden=false;
      node.textContent=gap<0.15?other+" ile aynı":otherFrom+" "+fmt(gap,1)+"° daha "+(delta>0?"sıcak":"soğuk");
    }
    function fitStationStats(){
      const row=document.querySelector(".dashboard-top .station-card>.weather-stats");
      if(!row)return;
      row.style.transform="none";
      row.style.width="";
      row.style.marginBottom="";
    }
    window.addEventListener("resize",fitStationStats);
    function buildBriefing(state){
      const num=value=>Number(value).toFixed(1).replace(".",",");
      const when=date=>new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date)+" UTC";
      const nearest=(points,timeMs,maxGap)=>{
        let best=null,gap=maxGap;
        for(const point of points||[]){
          const stamp=new Date(point.valid_time_utc||point.valid_time_istanbul).getTime();
          if(!Number.isFinite(stamp))continue;
          const delta=Math.abs(stamp-timeMs);
          if(delta<=gap){gap=delta;best=point;}
        }
        return best;
      };
      const now=state.now;
      const horizon=now+72*3600000;
      const gfs=(state.gfsPoints||[]).filter(point=>{
        const stamp=new Date(point.valid_time_utc).getTime();
        return stamp>=now-30*60000&&stamp<=horizon&&point.temperature_2m_c!=null;
      });
      const ec=(state.ecPoints||[]).filter(point=>{
        const stamp=new Date(point.valid_time_utc).getTime();
        return stamp>=now-90*60000&&stamp<=horizon&&point.temperature_2m_c!=null;
      });
      const lines={station:"İstasyon ölçümü bekleniyor.",rain:"Yağış saati hesaplanıyor.",t850:"850 hPa hesaplanıyor.",runs:"Dört çıktı bekleniyor.",split:"ECMWF karşılaştırması bekleniyor."};
      const anchor=state.observedAt||now;
      const gfsNow=nearest(state.gfsPoints,anchor,3*3600000);
      const ecNow=nearest(state.ecPoints,anchor,3*3600000);
      if(state.stationTemp!=null){
        let line=state.stationName+" "+num(state.stationTemp)+"°.";
        if(gfsNow){
          const delta=gfsNow.temperature_2m_c-state.stationTemp;
          const way=delta>0.15?"sıcak":delta<-0.15?"soğuk":"denk";
          line+=" GFS "+num(gfsNow.temperature_2m_c)+"° ("+(delta>0?"+":"")+num(delta)+"° "+way+").";
        }
        if(ecNow){
          const delta=ecNow.temperature_2m_c-state.stationTemp;
          const way=delta>0.15?"sıcak":delta<-0.15?"soğuk":"denk";
          line+=" ECMWF "+num(ecNow.temperature_2m_c)+"° ("+(delta>0?"+":"")+num(delta)+"° "+way+").";
        }else line+=" ECMWF bu saat için henüz yok.";
        lines.station=line;
      }else if(gfsNow){
        lines.station="İstasyon ölçümü yok. GFS bu saatte "+num(gfsNow.temperature_2m_c)+"°.";
      }
      const wet=gfs.filter(point=>(point.precipitation_6h_mm||0)>=0.2);
      const istHour=ms=>Number(new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(new Date(ms)));
      const istClock=ms=>forecastClockUTC(ms);
      const istDay=ms=>{
        const name=new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",weekday:"long"}).format(new Date(ms));
        return name.charAt(0).toLocaleUpperCase("tr-TR")+name.slice(1);
      };
      const istKey=ms=>new Intl.DateTimeFormat("en-CA",{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ms));
      const packHours=items=>{
        const spells=[];
        let current=null;
        for(const item of items){
          if(!current||item.stamp-current.end>2*3600000){
            current={start:item.stamp,end:item.stamp,sum:0};
            spells.push(current);
          }
          current.end=item.stamp;
          current.sum+=item.mm;
        }
        return spells;
      };
      const coverLabel=spell=>{
        const start=istHour(spell.start),end=istHour(spell.end);
        if(start>=0&&end<=5)return "gece";
        if(start>=6&&end<=11)return "sabah";
        if(start>=12&&end<=17)return "öğleden sonra";
        if(start>=18&&end<=23)return "akşam";
        if(end<12)return "öğleden önce";
        if(start>=12)return "öğleden sonra";
        return "";
      };
      const spellText=spell=>{
        const start=istClock(spell.start),end=istClock(spell.end);
        const label=coverLabel(spell);
        return (label?label+" ":"")+(start===end?start:start+"–"+end)+", "+num(spell.sum)+" mm";
      };
      if(!gfs.length)lines.rain="GFS yağış zamanı yok.";
      else if(!wet.length)lines.rain="Önümüzdeki 72 saatte 0,2 mm üstü yağış yok.";
      else{
        const groups=new Map();
        for(const point of wet){
          const stamp=new Date(point.valid_time_utc).getTime();
          const key=istKey(stamp);
          if(!groups.has(key))groups.set(key,[]);
          groups.get(key).push({stamp,mm:point.precipitation_6h_mm||0});
        }
        const parts=[];
        for(const items of groups.values()){
          items.sort((a,b)=>a.stamp-b.stamp);
          const day=istDay(items[0].stamp);
          const before=items.filter(item=>istHour(item.stamp)<12);
          const after=items.filter(item=>istHour(item.stamp)>=12);
          const beforeSum=before.reduce((sum,item)=>sum+item.mm,0);
          const afterSum=after.reduce((sum,item)=>sum+item.mm,0);
          const daySum=beforeSum+afterSum;
          const describe=list=>packHours(list).filter(spell=>spell.sum>=0.5||daySum<2).map(spellText);
          const beforeText=describe(before);
          const afterText=describe(after);
          if(!beforeText.length&&!afterText.length)continue;
          if(beforeText.length&&afterText.length){
            const afterHeavier=afterSum>=beforeSum;
            const lead=afterHeavier?"öğleden sonra":"öğleden önce";
            const more=afterHeavier?afterText:beforeText;
            const less=afterHeavier?beforeText:afterText;
            const bare=text=>text.replace(/^(öğleden sonra|öğleden önce) /,"");
            const capital=text=>text.charAt(0).toLocaleUpperCase("tr-TR")+text.slice(1);
            parts.push(day+" "+lead+" daha fazla: "+more.map(bare).join(" ve ")+". "+less.map(capital).join(". ")+".");
          }else{
            parts.push(day+" "+(afterText.length?afterText:beforeText).join(" ve ")+".");
          }
        }
        const peak=wet.reduce((best,point)=>(point.precipitation_6h_mm||0)>(best.precipitation_6h_mm||0)?point:best,wet[0]);
        const peakAt=new Date(peak.valid_time_utc).getTime();
        lines.rain=parts.join(" ")+" En yoğun "+istDay(peakAt)+" "+istClock(peakAt)+", "+num(peak.precipitation_6h_mm)+" mm.";
      }
      if(gfsNow&&gfsNow.temperature_850hpa_c!=null){
        const later=nearest(gfs,new Date(gfsNow.valid_time_utc).getTime()+24*3600000,3*3600000);
        let line="Şimdi "+num(gfsNow.temperature_850hpa_c)+"°.";
        if(later&&later.temperature_850hpa_c!=null){
          const delta=later.temperature_850hpa_c-gfsNow.temperature_850hpa_c;
          const way=delta<=-0.3?"soğuma":delta>=0.3?"ısınma":"";
          line+=way?(" Yarın aynı saatte "+num(later.temperature_850hpa_c)+"°, "+num(Math.abs(delta))+"° "+way+"."):(" Yarın aynı saatte "+num(later.temperature_850hpa_c)+"°, belirgin değişim yok.");
        }
        const ecLater=ecNow?nearest(ec,new Date(ecNow.valid_time_utc).getTime()+24*3600000,3*3600000):null;
        const ec850=ecLater&&(ecLater.temperature_850hpa_c!=null?ecLater.temperature_850hpa_c:(ecLater.temperature_850hpa&&ecLater.temperature_850hpa.mean_c));
        if(ec850!=null)line+=" ECMWF yarın "+num(ec850)+"°.";
        lines.t850=line;
      }else lines.t850="850 hPa sıcaklığı bu çıktıda yok.";
      const runs=(state.runs||[]).filter(run=>Array.isArray(run.forecast_6_hourly)&&run.forecast_6_hourly.length);
      if(runs.length<2)lines.runs="Karşılaştırılacak ikinci çıktı yok.";
      else{
        const useSurface=runs.some(run=>(run.forecast_6_hourly||[]).some(point=>typeof point.temperature_2m_c==="number"));
        const readTemp=point=>useSurface?point.temperature_2m_c:point.temperature_850hpa_c;
        const subject=useSurface?"2 m sıcaklıkta":"850 hPa sıcaklıkta";
        const buckets=new Map();
        for(const run of runs){
          for(const point of run.forecast_6_hourly){
            const stamp=new Date(point.valid_time_utc).getTime();
            const temp=readTemp(point);
            if(stamp<now-30*60000||stamp>horizon||typeof temp!=="number")continue;
            if(!buckets.has(stamp))buckets.set(stamp,[]);
            buckets.get(stamp).push({run:run.run_id_utc,temp});
          }
        }
        const full=Array.from(buckets.entries()).filter(([,values])=>values.length===runs.length);
        if(!full.length)lines.runs="Dört çıktının ortak saati yok.";
        else{
          const spreads=full.map(([,values])=>{
            const temps=values.map(item=>item.temp);
            return Math.max(...temps)-Math.min(...temps);
          });
          const sorted=spreads.slice().sort((a,b)=>a-b);
          const mid=Math.floor(sorted.length/2);
          const typical=sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
          let worst=full[0],worstSpread=spreads[0];
          spreads.forEach((spread,index)=>{if(spread>worstSpread){worstSpread=spread;worst=full[index];}});
          const latest=runs.slice().sort((a,b)=>new Date(a.run_id_utc)-new Date(b.run_id_utc)).at(-1).run_id_utc;
          const jumps=full.map(([,values])=>{
            const last=values.find(item=>item.run===latest);
            const older=values.filter(item=>item.run!==latest).map(item=>item.temp);
            const mean=older.reduce((sum,value)=>sum+value,0)/older.length;
            return last.temp-mean;
          });
          const jump=jumps.reduce((sum,value)=>sum+value,0)/jumps.length;
          const where=when(new Date(worst[0]));
          if(Math.abs(jump)>=1.2){
            lines.runs="Son çıktı, "+subject+", öncekilerden ortalama "+num(Math.abs(jump))+"° daha "+(jump<0?"soğuk":"sıcak")+". En büyük ayrılık "+where+", "+num(worstSpread)+"°. Oynak.";
          }else{
            lines.runs="Dört çıktı 72 saatte "+subject+" birbirine yakın. Ortanca fark "+num(typical)+"°. En büyük ayrılık "+where+", "+num(worstSpread)+"°.";
          }
        }
      }
      if(!gfs.length){lines.split="GFS saati yok.";return lines;}
      if(!ec.length){lines.split=ecmwfForecast?"ECMWF ile ortak saat yok.":"ECMWF paketi yükleniyor.";return lines;}
      let peak={abs:0},rain=null;
      for(const point of ec){
        const stamp=new Date(point.valid_time_utc).getTime();
        const model=nearest(gfs,stamp,90*60000);
        if(!model)continue;
        const delta=model.temperature_2m_c-point.temperature_2m_c;
        if(Math.abs(delta)>peak.abs)peak={abs:Math.abs(delta),delta,at:stamp,gfs:model.temperature_2m_c,ec:point.temperature_2m_c};
        const gfsRain=gfs.filter(item=>{
          const itemStamp=new Date(item.valid_time_utc).getTime();
          return itemStamp>stamp-3*3600000&&itemStamp<=stamp;
        }).reduce((sum,item)=>sum+(item.precipitation_6h_mm||0),0);
        const ecRain=point.precipitation_interval_mm||0;
        if((gfsRain>=0.5&&ecRain<0.15)||(ecRain>=0.5&&gfsRain<0.15)){
          if(!rain||Math.abs(gfsRain-ecRain)>Math.abs(rain.gfs-rain.ec))rain={at:stamp,gfs:gfsRain,ec:ecRain};
        }
      }
      if(!peak.at)lines.split="Ortak saat bulunamadı.";
      else{
        const fromEcmwf=typeof activeModel!=="undefined"&&activeModel==="ecmwf";
        const lead=fromEcmwf?"ECMWF":"GFS";
        const other=fromEcmwf?"GFS":"ECMWF";
        const otherFrom=fromEcmwf?"GFS'ten":"ECMWF'den";
        const leadDelta=fromEcmwf?-peak.delta:peak.delta;
        const way=leadDelta>0?"sıcak":"soğuk";
        const leadTemp=fromEcmwf?peak.ec:peak.gfs;
        const otherTemp=fromEcmwf?peak.gfs:peak.ec;
        if(peak.abs<1.5&&!rain){
          lines.split="Önümüzdeki 72 saatte "+lead+", "+otherFrom+" sıcaklıkta en fazla "+num(peak.abs)+"° daha "+way+". Yağış saati uyumlu.";
        }else{
          let line=when(new Date(peak.at))+" "+lead+" "+num(leadTemp)+"°, "+other+" "+num(otherTemp)+"° ("+num(peak.abs)+"° "+otherFrom+" daha "+way+").";
          if(rain){
            const leadRain=fromEcmwf?rain.ec:rain.gfs;
            const otherRain=fromEcmwf?rain.gfs:rain.ec;
            line+=" Yağış da ayrışıyor: "+when(new Date(rain.at))+" "+lead+" "+num(leadRain)+" mm, "+other+" "+num(otherRain)+" mm.";
          }
          lines.split=line;
        }
      }
      return lines;
    }
    function renderTemperatureTrend(){
      const holder=$("brief-temperature-trend");
      if(!holder)return;

      // Derive the sentence from the same five-day forecast series used by the
      // temperature chart. Do not reuse a cached/server sentence that may
      // describe an older run.
      const station=eyupsultanStationObservation;
      if(!stationObservationIsFresh(station)){
        holder.textContent="Eyüpsultan istasyonunun güncel ölçümü bekleniyor; eski ölçümle sıcaklık eğilimi üretilmiyor.";
        appendTemperatureSwings(holder);
        return;
      }

      const now=Date.now();
      const windows=briefingDayMeans(briefingForecastPoints(),now).map(item=>({
        day:item.day,
        key:item.key,
        stamp:Date.parse(item.key+"T12:00:00Z"),
        mean:item.mean
      }));
      const current=Number(station.temperature_2m_c);

      if(windows.length<3){
        const horizon=forecastSeriesHorizon(window.__METEOPT_F180_DOCUMENT);
        holder.textContent=horizon>0&&horizon<120
          ? "Yeni çıktı yükleniyor, şu an "+horizon+". saate kadar. Eyüpsultan şu an "+fmt(current,1)+"°C."
          : "Önümüzdeki 5 gün için yeterli sıcaklık tahmini henüz yayımlanmadı. Eyüpsultan şu an "+fmt(current,1)+"°C.";
        appendTemperatureSwings(holder);
        return;
      }

      const dayLabel=stamp=>{
        const name=new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",weekday:"long"}).format(new Date(stamp));
        return name.charAt(0).toLocaleUpperCase("tr-TR")+name.slice(1);
      };
      const magnitude=value=>fmt(Math.abs(value),1)+"°C";
      const shownDelta=value=>Math.round(value*10)/10;
      const points=briefingWindowPoints(briefingForecastPoints(),now);
      const istanbulHour=stamp=>Number(new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(new Date(stamp)));
      const istanbulDay=stamp=>new Intl.DateTimeFormat("en-CA",{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(stamp));
      const holdingClimb=key=>{
        const rows=points.filter(point=>istanbulDay(point.stamp)===key&&Number.isFinite(point.temp));
        const morning=rows.filter(point=>istanbulHour(point.stamp)<=9).map(point=>point.temp);
        const afternoon=rows.filter(point=>{const hour=istanbulHour(point.stamp);return hour>=12&&hour<=18;}).map(point=>point.temp);
        const evening=rows.filter(point=>istanbulHour(point.stamp)>=18).map(point=>point.temp);
        if(!morning.length||!afternoon.length)return false;
        const low=Math.min(...morning);
        const high=Math.max(...afternoon);
        const eve=evening.length?evening[evening.length-1]:high;
        return high-low>=2.5&&eve-low>=2;
      };
      const series=windows.map((item,index)=>({
        ...item,
        delta:index===0?null:item.mean-windows[index-1].mean,
        trend:"stable"
      }));
      series.forEach(item=>{
        if(item.delta!==null){
          const delta=shownDelta(item.delta);
          if(delta<=-1)item.trend="fall";
          else if(delta>=1)item.trend="rise";
        }
      });
      const changeInto=items=>{
        const start=series.findIndex(item=>item.stamp===items[0].stamp);
        const baseline=start>0?series[start-1].mean:items[0].mean;
        return items[items.length-1].mean-baseline;
      };
      const riseLead=(items,amount)=>{
        const shown=shownDelta(amount);
        if(!(shown>=1))return null;
        const start=series.findIndex(item=>item.stamp===items[0].stamp);
        const before=start>0?series[start-1]:null;
        if(before&&before.trend!=="rise"&&holdingClimb(before.key)){
          const when=before.day===0?"bugün "+dayLabel(before.stamp):dayLabel(before.stamp)+" günü";
          return {day:before.day,text:"Sıcaklık "+when+" yükselmeye başlıyor. "+dayLabel(items[0].stamp)+" günü daha ılık; günlük ortalama yaklaşık "+magnitude(shown)+" artıyor."};
        }
        return {day:items[0].day,text:"Sıcaklık "+dayPhrase(items)+" yükseliyor; günlük ortalama yaklaşık "+magnitude(shown)+" artıyor."};
      };

      const dayPhrase=items=>{
        const names=items.map(item=>dayLabel(item.stamp));
        return names.length===1?names[0]+" günü":names[0]+"–"+names[names.length-1]+" günleri";
      };
      const windSectorName=deg=>{
        const d=((deg%360)+360)%360;
        if(d>=157.5&&d<247.5)return "lodos";
        if(d>=281.25&&d<337.5)return "karayel"; // WNW + NW
        if(d>=22.5&&d<78.75)return "poyraz"; // NE + ENE
        if(d>=337.5||d<22.5)return "kuzey";
        return null;
      };
      const WIND_LABEL={lodos:"Lodos",karayel:"Karayel",poyraz:"Poyraz",kuzey:"Kuzey rüzgârı"};
      // Per day: the named wind (lodos/karayel/poyraz/kuzey) with the most samples above 12 km/h.
      const windDays=series=>{
        const days=new Map();
        for(const item of series){
          if(!Number.isFinite(item.wind)||!Number.isFinite(item.windDir)||item.wind<=12)continue;
          const sector=windSectorName(item.windDir);
          if(!sector)continue;
          const key=istanbulCivilDayKeys(now,BRIEFING_DAY_COUNT).find(dayKey=>tableForecastDayKey(item.stamp)===dayKey);
          if(!key)continue;
          const day=days.get(key)||{key,stamp:item.stamp,bySector:{}};
          const entry=day.bySector[sector]||(day.bySector[sector]={count:0,wind:0,stamp:item.stamp});
          entry.count++;
          if(item.wind>entry.wind){entry.wind=item.wind;entry.stamp=item.stamp;}
          days.set(key,day);
        }
        return Array.from(days.values()).map(day=>{
          const [sector,entry]=Object.entries(day.bySector).sort((x,y)=>y[1].count-x[1].count||y[1].wind-x[1].wind)[0];
          return {key:day.key,stamp:day.stamp,sector,wind:entry.wind,peakStamp:entry.stamp};
        }).sort((x,y)=>x.stamp-y.stamp);
      };
      const groups=[];
      for(const item of series){
        const last=groups[groups.length-1];
        if(last&&last.trend===item.trend)last.items.push(item);
        else groups.push({trend:item.trend,items:[item]});
      }

      const firstRise=groups.findIndex(group=>group.trend==="rise");
      const firstFall=groups.findIndex(group=>group.trend==="fall");
      // Every sentence carries the forecast day it is about (0 = today); the card is
      // read in calendar order, so the sentences are sorted by that day at the end.
      const parts=[{day:-1,text:"Eyüpsultan şu an "+fmt(current,1)+"°C."}];
      const add=(day,text)=>{if(text)parts.push({day,text:text.trim()});};
      const afterFall=fallIndex=>{
        for(const group of groups.slice(fallIndex+1)){
          const day=group.items[0].day;
          if(group.trend==="fall")add(day,dayPhrase(group.items)+" düşüş devam ediyor.");
          else if(group.trend==="rise")add(day,dayPhrase(group.items)+" yeniden ısınma görülüyor.");
          else add(day,dayPhrase(group.items)+" sıcaklık daha stabil seyrediyor.");
        }
      };

      if(firstRise>=0 && firstFall>=0 && firstRise<firstFall){
        const riseItems=groups[firstRise].items;
        const fallStart=groups[firstFall].items[0];
        const lead=riseLead(riseItems,changeInto(riseItems));
        if(lead)add(lead.day,lead.text);
        for(const group of groups.slice(firstRise+1,firstFall)){
          if(group.trend!=="stable")continue;
          add(group.items[0].day,dayPhrase(group.items)+" ortalama neredeyse aynı.");
        }
        if(shownDelta(fallStart.delta)<=-1){
          add(fallStart.day,dayLabel(fallStart.stamp)+" günü soğuma başlıyor; günlük ortalama yaklaşık "+magnitude(fallStart.delta)+" düşüyor.");
        }
        afterFall(firstFall);
      }else if(firstRise>=0){
        const riseItems=groups[firstRise].items;
        const lead=riseLead(riseItems,changeInto(riseItems));
        if(lead)add(lead.day,lead.text);
        else add(riseItems[0].day,"Sıcaklık belirgin yükselmiyor.");
        for(const group of groups.slice(firstRise+1)){
          const day=group.items[0].day;
          if(group.trend==="rise")add(day,dayPhrase(group.items)+" ısınma sürüyor.");
          else if(group.trend==="fall")add(day,dayPhrase(group.items)+" sıcaklık yeniden düşüyor.");
          else add(day,dayPhrase(group.items)+" sıcaklık daha stabil seyrediyor.");
        }
      }else if(firstFall>=0){
        const fallStart=groups[firstFall].items[0];
        add(fallStart.day,dayLabel(fallStart.stamp)+" günü soğumaya başlıyor; günlük ortalama yaklaşık "+magnitude(fallStart.delta)+" düşüyor.");
        afterFall(firstFall);
      }else{
        add(0,"Önümüzdeki beş gün boyunca sıcaklık belirgin değişim göstermeden stabil seyrediyor.");
      }
      const dayIndex=stamp=>Math.round((Date.parse(istanbulDay(stamp)+"T00:00:00Z")-Date.parse(istanbulCivilDayKeys(now,1)[0]+"T00:00:00Z"))/86400000);
      const winds=windDays(briefingWindowPoints(briefingForecastPoints(),now));
      const periods=[];
      for(const item of winds){
        const previous=periods[periods.length-1];
        if(previous&&previous.sector===item.sector&&
          Date.parse(item.key+"T00:00:00Z")-Date.parse(previous.lastKey+"T00:00:00Z")===86400000){
          previous.lastKey=item.key;
          previous.days.push(item);
        }else{
          periods.push({sector:item.sector,first:item,lastKey:item.key,days:[item]});
        }
      }
      for(const period of periods){
        add(dayIndex(period.first.stamp),dayLabel(period.first.stamp)+" günü "+WIND_LABEL[period.sector]+" geliyor"+(period.days.length>1?" ve "+period.days.length+" gün sürecek":"")+".");
        const strongDays=period.days.filter(item=>item.wind>20);
        if(strongDays.length){
          const peak=strongDays.reduce((best,item)=>item.wind>best.wind?item:best,strongDays[0]);
          add(dayIndex(peak.peakStamp),dayLabel(peak.peakStamp)+" günü rüzgâr "+Math.round(peak.wind)+" km/sa hıza çıkacak; sıcaklık üzerinde etkili olacak.");
        }
      }
      const summary=parts.map((part,index)=>({...part,index})).sort((x,y)=>x.day-y.day||x.index-y.index).map(part=>part.text).join(" ");
      holder.replaceChildren();
      const textNode=document.createElement("span");
      textNode.textContent=summary;
      holder.appendChild(textNode);
      appendTemperatureSwings(holder);
    }
    function tableForecastDayKey(ms){
      return new Intl.DateTimeFormat("en-CA",{timeZone:"UTC",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(ms));
    }
    function tableForecastClock(ms){
      return forecastClockUTC(ms);
    }
    function tableForecastDayTitle(dayKey){
      const name=new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",weekday:"long"}).format(new Date(dayKey+"T12:00:00Z"));
      return name.charAt(0).toLocaleUpperCase("tr-TR")+name.slice(1);
    }
    function istanbulCivilDayKeys(nowMs,count){
      const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(nowMs));
      const keys=[];
      for(let offset=0;offset<count;offset++){
        const start=Date.parse(today+"T00:00:00+03:00")+offset*86400000;
        keys.push(new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Istanbul",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(start+12*3600000)));
      }
      return keys;
    }
    function forecastSeriesHorizon(doc){
      const points=doc&&Array.isArray(doc.forecast_6_hourly)?doc.forecast_6_hourly:[];
      const max=points.reduce((best,point)=>{
        const step=Number(point&&point.forecast_hour);
        return Number.isFinite(step)?Math.max(best,step):best;
      },0);
      return doc&&doc.f180&&doc.f180.available===true?Math.max(max,180):max;
    }
    function briefingForecastPoints(){
      const latest=window.__METEOPT_F180_DOCUMENT;
      if(latest&&forecastSeriesHorizon(latest)>=120&&Array.isArray(latest.forecast_6_hourly))return latest.forecast_6_hourly;
      const archived=[]
        .concat(forecastData&&forecastData.comparison_runs||[])
        .concat(latest&&latest.comparison_runs||[]);
      const ready=archived.find(run=>run&&Array.isArray(run.forecast_6_hourly)&&forecastSeriesHorizon(run)>=120);
      return ready?ready.forecast_6_hourly:[];
    }
    const BRIEFING_WINDOW_HOURS=120;
    const BRIEFING_DAY_COUNT=5;
    function briefingWindowPoints(points,nowMs){
      const wanted=new Set(istanbulCivilDayKeys(nowMs,BRIEFING_DAY_COUNT));
      return (points||[]).map(point=>{
        const stamp=Date.parse(point&&point.valid_time_utc);
        const step=Number(point&&point.forecast_hour);
        const temp=Number(point&&point.temperature_2m_c);
        const mm=Number(point&&point.precipitation_6h_mm);
        const wind=Number(point&&point.wind_speed_10m_kmh);
        const windDir=Number(point&&point.wind_direction_10m_deg);
        return {stamp,step,temp,mm:Number.isFinite(mm)?mm:0,wind,windDir};
      }).filter(point=>Number.isFinite(point.stamp)&&point.step>0&&point.step<=BRIEFING_WINDOW_HOURS&&point.step%3===0&&point.stamp>=nowMs+3*3600000-30*60000&&wanted.has(tableForecastDayKey(point.stamp)))
        .sort((a,b)=>a.stamp-b.stamp);
    }
    function briefingDayMeans(points,nowMs){
      const dayKeys=istanbulCivilDayKeys(nowMs,BRIEFING_DAY_COUNT);
      const buckets=new Map(dayKeys.map(key=>[key,[]]));
      for(const point of briefingWindowPoints(points,nowMs)){
        if(!Number.isFinite(point.temp))continue;
        buckets.get(tableForecastDayKey(point.stamp)).push(point.temp);
      }
      return dayKeys.map((key,day)=>{
        const temps=buckets.get(key);
        if(temps.length<2)return null;
        return {day,key,count:temps.length,mean:temps.reduce((sum,value)=>sum+value,0)/temps.length};
      }).filter(Boolean);
    }
    function formatSwingAmount(delta){
      const digits=Math.abs(delta).toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:1});
      return (delta<0?"−":"+")+digits+"°C";
    }
    function temperatureSwingLines(points,nowMs){
      const dayKeys=istanbulCivilDayKeys(nowMs,BRIEFING_DAY_COUNT);
      const rows=briefingWindowPoints(points,nowMs).filter(point=>Number.isFinite(point.temp));
      const byDay=new Map();
      for(let index=1;index<rows.length;index++){
        const hours=(rows[index].stamp-rows[index-1].stamp)/3600000;
        if(hours<2.5||hours>3.5)continue;
        const delta=rows[index].temp-rows[index-1].temp;
        if(Math.abs(delta)<4)continue;
        const day=tableForecastDayKey(rows[index-1].stamp);
        if(!byDay.has(day))byDay.set(day,[]);
        byDay.get(day).push({start:rows[index-1].stamp,end:rows[index].stamp,delta});
      }
      return dayKeys.filter(day=>byDay.has(day)).map(day=>{
        const swings=byDay.get(day).sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta)).slice(0,3)
          .sort((a,b)=>a.start-b.start);
        const parts=swings.map(swing=>tableForecastClock(swing.start)+"–"+tableForecastClock(swing.end)+" "+formatSwingAmount(swing.delta));
        return tableForecastDayTitle(day)+" · "+parts.join(" · ");
      });
    }
    function appendTemperatureSwings(holder){
      const lines=temperatureSwingLines(briefingForecastPoints(),Date.now());
      if(!lines.length)return;
      const list=document.createElement("div");
      list.className="brief-temp-swings";
      for(const text of lines){
        const line=document.createElement("div");
        line.className="brief-temp-swing";
        line.textContent=text;
        list.appendChild(line);
      }
      holder.appendChild(list);
    }
    function rainDayLines(points,nowMs){
      const rows=briefingWindowPoints(points,nowMs);
      const steps=rows.map(point=>point.step).filter(Number.isFinite).sort((a,b)=>a-b);
      const gaps=steps.slice(1).map((step,index)=>step-steps[index]).filter(gap=>gap>0&&gap<=6).sort((a,b)=>a-b);
      const stepH=gaps.length?gaps[Math.floor(gaps.length/2)]:3;
      const cover=(startHour,endHour)=>{
        if(startHour>=18&&endHour>=18)return "akşam";
        if(startHour>=18&&endHour<=5)return "";
        if(endHour>=18&&startHour<=6)return "gün boyu";
        if(endHour>=18&&startHour<12)return "";
        if(endHour>=18&&startHour<18)return "öğleden sonra–akşam";
        if(endHour<=5)return "";
        if(startHour>=6&&endHour<=11)return "sabah";
        if(startHour>=12&&endHour<=17)return "öğleden sonra";
        if(startHour>=18)return "akşam";
        if(endHour<12)return "öğleden önce";
        if(startHour>=12)return "öğleden sonra";
        return "";
      };
      const lines=[];
      for(const key of istanbulCivilDayKeys(nowMs,BRIEFING_DAY_COUNT)){
        const dayPoints=rows.filter(point=>tableForecastDayKey(point.stamp)===key);
        if(!dayPoints.length)continue;
        const wet=dayPoints.filter(point=>point.mm>=0.2);
        const spells=[];
        let current=null;
        for(const item of wet){
          if(!current||item.stamp-current.end>stepH*3600000+60000){
            current={start:item.stamp,end:item.stamp,sum:0};
            spells.push(current);
          }
          current.end=item.stamp;
          current.sum+=item.mm;
        }
        const daySum=spells.reduce((sum,spell)=>sum+spell.sum,0);
        const visible=spells.filter(spell=>spell.sum>=0.5||daySum<2);
        const titled=tableForecastDayTitle(key);
        if(!visible.length){
          lines.push(titled+" · yağış yok");
          continue;
        }
        for(const spell of visible){
          // Each table Prec. row is the 3-hour block that starts at that TSİ
          // hour. 21:00 therefore runs until 00:00; the 00:00 row stays on the
          // next calendar day and is not counted twice.
          const intervalEnd=spell.end+stepH*3600000;
          const whenText=tableForecastClock(spell.start)+"–"+tableForecastClock(intervalEnd);
          const startHour=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(new Date(spell.start)));
          const endHour=Number(new Intl.DateTimeFormat("en-GB",{timeZone:"UTC",hour:"2-digit",hourCycle:"h23"}).format(new Date(spell.end)));
          const period=cover(startHour,endHour);
          lines.push(titled+" · "+whenText+(period?" · "+period:"")+" · "+spell.sum.toLocaleString("tr-TR",{minimumFractionDigits:1,maximumFractionDigits:1})+" mm");
        }
      }
      return lines;
    }

    function briefingShareTextLines(node){
      if(!node)return [];
      const lines=[];
      node.querySelectorAll(".brief-spell").forEach(el=>{
        const text=(el.textContent||"").trim();
        if(text)lines.push(text);
      });
      if(!lines.length){
        const text=(node.textContent||"").replace(/\\s+/g," ").trim();
        if(text)lines.push(text);
      }
      return lines;
    }
    function briefingSvgTextLines(text,maxChars){
      const words=String(text||"").split(/\s+/).filter(Boolean);
      const lines=[];
      let line="";
      for(const word of words){
        const next=line?line+" "+word:word;
        if(next.length>maxChars&&line){
          lines.push(line);
          line=word;
        }else line=next;
      }
      if(line)lines.push(line);
      return lines;
    }
    async function buildBriefingShareImageFallback(){
      const rain=$("brief-rain-lines"),temp=$("brief-temperature-trend");
      if(!rain||!temp)return null;

      // Mobile share card: 9:16 so it fills a phone screen instead of sitting
      // as a short strip in a black story canvas. Labels stack above the body.
      const rainLines=briefingShareTextLines(rain);
      const tempText=(temp.textContent||"").replace(/\s+/g," ").trim();
      const tempLines=briefingSvgTextLines(tempText,28);

      const width=1080, height=1920;
      const outerX=56, outerW=968;
      const headerY=180;
      const titleFont=64, subtitleFont=28;
      const cardPadX=40, cardPadY=36;
      const bodyFont=40, bodyLineH=58;
      const labelFont=26, labelLetterSpacing=2.2;
      const rowGap=28;
      const rowH=lines=>cardPadY*2+42+Math.max(1,lines.length)*bodyLineH;
      const rainH=rowH(rainLines.length?rainLines:["Önümüzdeki günler için çıktı yok."]);
      const tempH=rowH(tempLines.length?tempLines:["Sıcaklık analizi bekleniyor."]);
      const firstCardY=300;
      const secondCardY=firstCardY+rainH+rowGap;
      const footerY=secondCardY+tempH+64;

      const escSvg=value=>String(value==null?"":value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));

      const drawRow=(y,label,lines,rowHeight)=>{
        const textX=outerX+cardPadX;
        const labelY=y+cardPadY+28;
        const bodyY=labelY+52;
        const body=lines.map((line,index)=>
          '<text x="'+textX+'" y="'+(bodyY+index*bodyLineH)+'" fill="#E7F2F6" font-family="DM Sans, Arial, sans-serif" font-size="'+bodyFont+'" font-weight="500">'+escSvg(line)+'</text>'
        ).join("");
        return '<rect x="'+outerX+'" y="'+y+'" width="'+outerW+'" height="'+rowHeight+'" rx="28" fill="#0D2433" stroke="#294654" stroke-width="2"/>'+
          '<text x="'+textX+'" y="'+labelY+'" fill="#8FD0C8" font-family="DM Sans, Arial, sans-serif" font-size="'+labelFont+'" font-weight="700" letter-spacing="'+labelLetterSpacing+'">'+escSvg(label.toUpperCase())+'</text>'+
          body;
      };

      const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'">'+
        '<rect width="'+width+'" height="'+height+'" fill="#081827"/>'+
        '<text x="'+outerX+'" y="'+headerY+'" fill="#EDF5F8" font-family="Manrope, Arial, sans-serif" font-size="'+titleFont+'" font-weight="800" letter-spacing="-1.2">İstanbul Havası</text>'+
        '<text x="'+outerX+'" y="'+(headerY+72)+'" fill="#EDF5F8" font-family="Manrope, Arial, sans-serif" font-size="'+titleFont+'" font-weight="800" letter-spacing="-1.2">5 günlük özet</text>'+
        '<text x="'+outerX+'" y="'+(headerY+118)+'" fill="#9BB1BF" font-family="DM Sans, Arial, sans-serif" font-size="'+subtitleFont+'" font-weight="500">Yağış saatleri ve sıcaklık eğilimi · Eyüpsultan</text>'+
        drawRow(firstCardY,"Yağış saatleri",rainLines.length?rainLines:["Önümüzdeki günler için çıktı yok."],rainH)+
        drawRow(secondCardY,"5 günlük sıcaklık",tempLines.length?tempLines:["Sıcaklık analizi bekleniyor."],tempH)+
        '<text x="'+outerX+'" y="'+footerY+'" fill="#6F8997" font-family="DM Sans, Arial, sans-serif" font-size="26">istanbulunhavasi.com</text>'+
        '</svg>';

      try{
        const blob=new Blob([svg],{type:"image/svg+xml;charset=utf-8"});
        const url=URL.createObjectURL(blob);
        try{
          const image=new Image();
          image.decoding="async";
          image.src=url;
          await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;});
          const canvas=document.createElement("canvas");
          canvas.width=width;
          canvas.height=height;
          const ctx=canvas.getContext("2d");
          if(!ctx)return null;
          ctx.fillStyle="#081827";
          ctx.fillRect(0,0,canvas.width,canvas.height);
          ctx.drawImage(image,0,0,canvas.width,canvas.height);
          const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png",.95));
          if(!png)return null;
          return new File([png],"istanbul-havasi-5-gunluk-ozet.png",{type:"image/png"});
        }finally{URL.revokeObjectURL(url);}
      }catch(error){
        console.warn("[BRIEFING SHARE IMAGE]",error);
        return null;
      }
    }
    // The shared picture is a capture of the real on-page summary (#briefing), so it
    // matches the site exactly. The drawn SVG above is only the fallback if capture fails.
    async function buildBriefingShareImage(){
      const node=$("briefing");
      if(!node)return buildBriefingShareImageFallback();
      const button=$("briefing-share-button");
      const previousDisplay=button?button.style.display:"";
      if(button)button.style.display="none";
      try{
        await ensureStationCardCapture();
        const scale=Math.min(3,Math.max(2,window.devicePixelRatio||2));
        const canvas=await window.html2canvas(node,{
          backgroundColor:"#081827",
          scale:scale,
          useCORS:true,
          logging:false,
          scrollX:0,
          scrollY:-window.scrollY,
          width:node.offsetWidth,
          height:node.offsetHeight,
          onclone:doc=>{
            const cloneButton=doc.getElementById("briefing-share-button");
            if(cloneButton)cloneButton.style.display="none";
          }
        });
        const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png",0.95));
        if(!png)return await buildBriefingShareImageFallback();
        return new File([png],"istanbul-havasi-5-gunluk-ozet.png",{type:"image/png"});
      }catch(error){
        console.warn("[BRIEFING SHARE IMAGE]",error);
        try{return await buildBriefingShareImageFallback();}catch(_){return null;}
      }finally{
        if(button)button.style.display=previousDisplay;
      }
    }
    async function shareBriefingSummary(){
      const imageFile=await buildBriefingShareImage();
      const shareTitle="İstanbul Havası · 5 günlük hava özeti";
      const shareUrl=sectionShareUrl("briefing");
      // Put the one canonical URL in text only. Some Android share targets
      // append the dedicated url field a second time, so do not send that field.
      const shareText="İstanbul Havası · 5 günlük özet\n"+shareUrl;
      try{
        if(navigator.share){
          const data={title:shareTitle,text:shareText};
          if(imageFile&&navigator.canShare&&navigator.canShare({files:[imageFile]}))data.files=[imageFile];
          await navigator.share(data);
          return;
        }
      }catch(error){
        if(error&&error.name==="AbortError")return;
      }
      try{
        await navigator.clipboard.writeText(shareText);
        const button=$("briefing-share-button");
        if(button){
          const old=button.textContent;
          button.textContent="✓";
          setTimeout(()=>{button.textContent=old;},1800);
        }
      }catch(_){
        window.prompt("Paylaşım bağlantısı",shareText);
      }
    }
    function renderBriefing(){
      const selectedStation=activeStation==="eyupsultan"?eyupsultanStationObservation:enkaStationObservation;
      const station=stationObservationIsFresh(selectedStation)?selectedStation:null;
      const lines=buildBriefing({
        now:Date.now(),
        gfsPoints:forecastData&&forecastData.forecast_6_hourly,
        ecPoints:ecmwfForecast&&ecmwfForecast.forecasts,
        runs:forecastData&&forecastData.comparison_runs,
        stationTemp:station&&station.temperature_2m_c,
        stationName:activeStation==="eyupsultan"?"Eyüpsultan":"Balmumcu",
        observedAt:station&&station.observed_at_utc?new Date(station.observed_at_utc).getTime():null
      });
      const write=(id,text)=>{const node=$(id);if(node)node.textContent=text;};
      renderRainDays();
      renderTemperatureTrend();
      renderStationGap();
    }
    function stationShareLines(text,maxChars){
      const words=String(text||"").replace(/\s+/g," ").trim().split(" ").filter(Boolean);
      const lines=[];
      let line="";
      words.forEach(word=>{
        const next=line?line+" "+word:word;
        if(next.length>maxChars&&line){lines.push(line);line=word;}
        else line=next;
      });
      if(line)lines.push(line);
      return lines;
    }
    function stationShareText(id){
      const node=$(id);
      if(!node||node.hidden)return "";
      return (node.textContent||"").replace(/\s+/g," ").trim();
    }
    async function svgMarkupToPngFile(svg,width,height,filename){
      const blob=new Blob([svg],{type:"image/svg+xml;charset=utf-8"});
      const url=URL.createObjectURL(blob);
      try{
        const image=new Image();
        image.decoding="async";
        image.src=url;
        await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=reject;});
        const canvas=document.createElement("canvas");
        canvas.width=width;
        canvas.height=height;
        const ctx=canvas.getContext("2d");
        if(!ctx)return null;
        ctx.fillStyle="#081827";
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png",.95));
        if(!png)return null;
        return new File([png],filename,{type:"image/png"});
      }finally{URL.revokeObjectURL(url);}
    }
    async function buildStationCardShareImageFallback(){
      const card=document.querySelector(".weather-card.station-card");
      if(!card)return null;
      const escSvg=value=>String(value==null?"":value).replace(/[&<>"']/g,char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
      const place=stationShareText("station-card-title")||"İstanbul";
      const freshness=stationShareText("freshness");
      const temperature=stationShareText("temperature")||"—°";
      const symbol=stationShareText("weather-symbol");
      const chips=[stationShareText("station-temp-compare"),stationShareText("station-24h-diff")].filter(Boolean);
      const notes=[stationShareText("station-observation-meta"),stationShareText("station-sun-times")].filter(Boolean);
      const rainNotes=["rain-brief-current","rain-brief-forecast","rain-brief-heavy"].map(stationShareText).filter(Boolean);
      const stats=[...card.querySelectorAll(".weather-stats .stat")].map(stat=>{
        const name=(stat.querySelector(".name")&&stat.querySelector(".name").textContent||"").replace(/\s+/g," ").trim();
        const value=(stat.querySelector(".value")&&stat.querySelector(".value").textContent||"").replace(/\s+/g," ").trim();
        let detail=(stat.querySelector(".detail")&&stat.querySelector(".detail").textContent||"").replace(/\s+/g," ").trim();
        const extra=stat.querySelector(".feels-like-24h-badge");
        if(extra&&!extra.hidden){
          const extraText=(extra.textContent||"").replace(/\s+/g," ").trim();
          if(extraText)detail=detail?detail+" · "+extraText:extraText;
        }
        return name||value?{name,value,detail}:null;
      }).filter(Boolean);
      const tempBadge=stationShareText("station-temp-range-badge");
      const rainBadge=stationShareText("station-rain-range-badge");
      const sourceNote=stationShareText("history-source-note");
      const embedChart=(svg,x,y,w,h)=>{
        if(!svg)return "";
        const viewBox=svg.getAttribute("viewBox")||"0 0 560 200";
        let inner=svg.innerHTML||"";
        inner=inner.replace(/<\/?script\b[^>]*>/gi,"").replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi,"");
        inner=inner.replace(/id="station-trend-area"/g,'id="share-station-trend-area"').replace(/url\(#station-trend-area\)/g,"url(#share-station-trend-area)");
        return '<svg x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" viewBox="'+escSvg(viewBox)+'" overflow="hidden">'+inner+"</svg>";
      };

      const width=1080;
      const pad=64;
      const innerW=width-pad*2;
      const parts=[];
      let y=92;
      const text=(x,yy,value,size,weight,fill,anchor)=>{
        if(!value)return;
        parts.push('<text x="'+x+'" y="'+yy+'" fill="'+fill+'" font-family="DM Sans, Arial, sans-serif" font-size="'+size+'" font-weight="'+weight+'"'+(anchor?' text-anchor="'+anchor+'"':"")+'>'+escSvg(value)+"</text>");
      };
      text(pad,y,"CANLI ÖLÇÜM",28,700,"#8FD0C8");
      if(freshness)text(width-pad,y,freshness,26,700,"#BFE5D8","end");
      y+=78;
      text(pad,y,place,64,800,"#EDF5F8");
      y+=92;
      text(pad,y+28,temperature,120,800,"#F4FBFC");
      if(symbol)text(pad+520,y+12,symbol,72,500,"#F4FBFC");
      y+=150;
      chips.forEach(line=>{
        stationShareLines(line,42).forEach(row=>{text(pad,y,row,32,600,"#D5E7EE");y+=46;});
        y+=8;
      });
      notes.forEach(line=>{
        stationShareLines(line,48).forEach(row=>{text(pad,y,row,28,500,"#9BB1BF");y+=40;});
      });
      y+=12;
      rainNotes.forEach(line=>{
        const rows=stationShareLines(line,46);
        const boxH=36+rows.length*42;
        parts.push('<rect x="'+pad+'" y="'+(y-28)+'" width="'+innerW+'" height="'+boxH+'" rx="22" fill="#0D2433" stroke="#294654" stroke-width="2"/>');
        rows.forEach((row,index)=>text(pad+28,y+index*42,row,30,600,"#E7F2F6"));
        y+=boxH+18;
      });
      if(stats.length){
        y+=10;
        const colW=innerW/2;
        const rowH=168;
        const rows=Math.ceil(stats.length/2);
        parts.push('<rect x="'+pad+'" y="'+y+'" width="'+innerW+'" height="'+(rows*rowH)+'" rx="28" fill="#0D2433" stroke="#294654" stroke-width="2"/>');
        stats.forEach((stat,index)=>{
          const col=index%2;
          const row=Math.floor(index/2);
          const x=pad+36+col*colW;
          const sy=y+54+row*rowH;
          text(x,sy,stat.name,24,700,"#8FD0C8");
          text(x,sy+52,stat.value,42,800,"#F4FBFC");
          if(stat.detail)text(x,sy+88,stat.detail,24,500,"#9BB1BF");
        });
        y+=rows*rowH+36;
      }
      const tempSvg=document.querySelector("#station-temperature-trend svg");
      const rainSvg=document.querySelector("#station-rain-trend svg");
      if(tempSvg||rainSvg){
        text(pad,y,"SON 24 SAAT",28,700,"#8FD0C8");
        y+=28;
        const charts=[{svg:tempSvg,label:"Sıcaklık",badge:tempBadge},{svg:rainSvg,label:"Yağış",badge:rainBadge}];
        charts.forEach(chart=>{
          if(!chart.svg&&!chart.badge)return;
          const chartH=chart.svg?300:0;
          const badgeH=chart.badge?56:0;
          const boxH=70+chartH+badgeH+24;
          parts.push('<rect x="'+pad+'" y="'+y+'" width="'+innerW+'" height="'+boxH+'" rx="28" fill="#0D2433" stroke="#294654" stroke-width="2"/>');
          text(pad+32,y+48,chart.label,30,700,"#EDF5F8");
          if(chart.svg)parts.push(embedChart(chart.svg,pad+24,y+68,innerW-48,chartH-10));
          if(chart.badge)text(pad+32,y+68+chartH+8,chart.badge,26,600,"#D5E7EE");
          y+=boxH+22;
        });
      }
      if(sourceNote){
        stationShareLines(sourceNote,52).forEach(row=>{text(pad,y,row,24,500,"#6F8997");y+=34;});
        y+=12;
      }
      text(pad,y+10,"istanbulunhavasi.com",26,500,"#6F8997");
      const height=Math.max(y+72,1400);
      const svg='<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'">'+
        '<rect width="'+width+'" height="'+height+'" fill="#081827"/>'+
        parts.join("")+
        "</svg>";
      try{
        return await svgMarkupToPngFile(svg,width,height,"istanbul-havasi-canli-olcum.png");
      }catch(error){
        console.warn("[STATION CARD SHARE IMAGE]",error);
        return null;
      }
    }
    async function ensureStationCardCapture(){
      if(window.html2canvas)return;
      await new Promise((resolve,reject)=>{
        const script=document.createElement("script");
        script.src="./html2canvas.min.js?v=1.4.1";
        script.onload=()=>window.html2canvas?resolve():reject(new Error("html2canvas"));
        script.onerror=()=>reject(new Error("html2canvas"));
        document.head.appendChild(script);
      });
    }
    async function buildStationCardShareImage(){
      const card=document.querySelector(".weather-card.station-card");
      if(!card)return null;
      const button=$("station-card-share-button");
      const previousDisplay=button?button.style.display:"";
      if(button)button.style.display="none";
      try{
        await ensureStationCardCapture();
        const scale=Math.min(2,Math.max(1,window.devicePixelRatio||1));
        const canvas=await window.html2canvas(card,{
          backgroundColor:null,
          scale:scale,
          useCORS:true,
          logging:false,
          scrollX:0,
          scrollY:-window.scrollY,
          width:card.offsetWidth,
          height:card.offsetHeight,
          onclone:doc=>{
            const cloneButton=doc.getElementById("station-card-share-button");
            if(cloneButton)cloneButton.style.display="none";
          }
        });
        const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png",0.95));
        if(!png)return await buildStationCardShareImageFallback();
        return new File([png],"istanbul-havasi-canli-olcum.png",{type:"image/png"});
      }catch(error){
        console.warn("[STATION CARD SHARE IMAGE]",error);
        try{return await buildStationCardShareImageFallback();}catch(_){return null;}
      }finally{
        if(button)button.style.display=previousDisplay;
      }
    }
    async function shareStationCard(){
      const imageFile=await buildStationCardShareImage();
      const stationLabels={enka:"ENKA Balmumcu",eyupsultan:"Eyüpsultan",sisli:"Şişli"};
      const stationLabel=balkonMode?"Balkon":(stationLabels[activeStation]||"Eyüpsultan");
      const shareTitle="İstanbul Havası · "+stationLabel+" canlı ölçüm";
      const shareUrl=new URL(balkonMode?"/":"/"+activeStation,window.location.origin).href;
      // The clean station URL appears once in text; omit the separate url field
      // because Android share targets may append it again.
      const shareText=stationLabel+" · canlı istasyon ölçümü\n"+shareUrl;
      try{
        if(navigator.share){
          const data={title:shareTitle,text:shareText};
          if(imageFile&&navigator.canShare&&navigator.canShare({files:[imageFile]}))data.files=[imageFile];
          await navigator.share(data);
          return;
        }
      }catch(error){
        if(error&&error.name==="AbortError")return;
      }
      try{
        await navigator.clipboard.writeText(shareText);
        const button=$("station-card-share-button");
        if(button){
          const old=button.textContent;
          button.textContent="✓";
          setTimeout(()=>{button.textContent=old;},1800);
        }
      }catch(_){
        window.prompt("Paylaşım linki",shareText);
      }
    }
    const stationCardShareButton=$("station-card-share-button");
    if(stationCardShareButton)stationCardShareButton.addEventListener("click",()=>{void shareStationCard();});

    async function buildClimateShareImage(){
      const section=document.getElementById("istanbul-climate");
      if(!section)return null;
      // Both columns: this month and long term sit in separate panels.
      const panel=section.querySelector(".koy-climate-layout")||section;
      const button=$("climate-share-button");
      const previousDisplay=button?button.style.display:"";
      if(button)button.style.display="none";
      try{
        await ensureStationCardCapture();
        const scale=Math.min(2,Math.max(1,window.devicePixelRatio||1));
        const canvas=await window.html2canvas(panel,{
          backgroundColor:"#081827",
          scale:scale,
          useCORS:true,
          logging:false,
          scrollX:0,
          scrollY:-window.scrollY,
          width:panel.offsetWidth,
          height:panel.offsetHeight,
          onclone:doc=>{
            const cloneButton=doc.getElementById("climate-share-button");
            if(cloneButton)cloneButton.style.display="none";
          }
        });
        const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png",0.95));
        if(!png)return null;
        return new File([png],"istanbul-havasi-bu-ay-uzun-donem.png",{type:"image/png"});
      }catch(error){
        console.warn("[CLIMATE SHARE IMAGE]",error);
        return null;
      }finally{
        if(button)button.style.display=previousDisplay;
      }
    }
    async function shareClimate(){
      const imageFile=await buildClimateShareImage();
      const shareTitle="İstanbul Havası · Bu Ay & Uzun Dönem";
      const shareUrl=sectionShareUrl("istanbul-climate");
      // Send one literal URL in the message text, never in both text and url.
      const shareText="İstanbul · Klimatoloji\n"+shareUrl;
      try{
        if(navigator.share){
          const data={title:shareTitle,text:shareText};
          if(imageFile&&navigator.canShare&&navigator.canShare({files:[imageFile]}))data.files=[imageFile];
          await navigator.share(data);
          return;
        }
      }catch(error){
        if(error&&error.name==="AbortError")return;
      }
      try{
        await navigator.clipboard.writeText(shareText);
        const button=$("climate-share-button");
        if(button){
          const old=button.textContent;
          button.textContent="✓";
          setTimeout(()=>{button.textContent=old;},1800);
        }
      }catch(_){
        window.prompt("Paylaşım linki",shareText);
      }
    }
    const climateShareButton=$("climate-share-button");
    if(climateShareButton)climateShareButton.addEventListener("click",()=>{void shareClimate();});

    const briefingShareButton=$("briefing-share-button");
    if(briefingShareButton)briefingShareButton.addEventListener("click",()=>{void shareBriefingSummary();});

    window.addEventListener("meteopt-gfs-f72-updated",()=>{
      // The F180 table is the canonical rain timing source; refresh the
      // briefing immediately when that payload arrives or is refreshed.
      try{renderRainDays();}catch(error){console.warn("Rain briefing refresh skipped:",error);}
      try{renderTemperatureTrend();}catch(error){console.warn("Temperature swing refresh skipped:",error);}
    });
    window.addEventListener("sea-effect-data-updated",()=>{
      if(latestRainForecastPoints.length)renderRainWindow(latestRainForecastPoints);
    });
    function renderRainDays(){
      const holder=$("brief-rain-lines");
      if(!holder)return;
      // Canonical briefing generated by the same publication pipeline as Telegram.
      // Do not recalculate this block in the browser when the canonical payload exists.
      const canonical=forecastData&&forecastData.briefing;
      if(canonical&&Array.isArray(canonical.rain_lines)){
        holder.innerHTML=canonical.rain_lines.map(line=>'<div class="brief-spell">' + esc(line) + '</div>').join("");
        return;
      }
      // Same 180-hour MeteoPT series and TSİ clock as the GFS table.
      // The boxes analyze the first 120 hours, five Istanbul days.
      const lines=rainDayLines(briefingForecastPoints(),Date.now());
      holder.replaceChildren();
      if(!lines.length){
        const latest=window.__METEOPT_F180_DOCUMENT;
        const horizon=forecastSeriesHorizon(latest);
        holder.textContent=latest&&horizon>0&&horizon<120
          ? "Yeni çıktı yükleniyor, şu an "+horizon+". saate kadar."
          : (forecastLoadFailed&&!forecastData&&!latest
            ? "Tahmin verisi alınamadı; otomatik yeniden denenecek."
            : "Önümüzdeki günler için çıktı yok.");
        return;
      }
      for(const text of lines){
        const line=document.createElement("div");
        line.className="brief-spell";
        line.textContent=text;
        holder.appendChild(line);
      }
    }
    
    // Never let an empty/null station state kill the rest of the homepage.
    // The station API loads asynchronously; the UI controls must bind even when
    // the first paint has no observation yet.
    function safeRenderStationCard(station){
      try{renderStationCard(station||null);}
      catch(error){console.warn("Station card render skipped:",error);}
    }
    function forceHomepageDefaultStation(){
      const pagePath=typeof location!=="undefined"&&location?location.pathname.replace(/\/+$/,""):"";
      const isHomeRoute=pagePath==="/" || pagePath.endsWith("/index.html") ||
        ["/enka","/eyupsultan","/sisli"].includes(pagePath);
      if(isHomeRoute){
        const e=$("station-enka-button"), y=$("station-eyupsultan-button"), s=$("station-sisli-button");
        if(e)e.classList.toggle("active",activeStation==="enka"),e.setAttribute("aria-pressed",String(activeStation==="enka"));
        if(y)y.classList.toggle("active",activeStation==="eyupsultan"),y.setAttribute("aria-pressed",String(activeStation==="eyupsultan"));
        if(s)s.classList.toggle("active",activeStation==="sisli"),s.setAttribute("aria-pressed",String(activeStation==="sisli"));
        safeRenderStationCard(activeStation==="enka"?enkaStationObservation:activeStation==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation);
        if(["/enka","/eyupsultan","/sisli"].includes(pagePath)){
          const card=$("balmumcu");
          if(card)requestAnimationFrame(()=>card.scrollIntoView({block:"start",behavior:"instant"}));
        }
      }
    }
    function syncStationButtons(){
      const states={
        "station-enka-button":activeStation==="enka",
        "station-eyupsultan-button":activeStation==="eyupsultan"&&!balkonMode,
        "station-sisli-button":activeStation==="sisli",
        "station-balkon-button":balkonMode
      };
      Object.keys(states).forEach(id=>{
        const button=$(id);
        if(button){button.classList.toggle("active",states[id]);button.setAttribute("aria-pressed",String(states[id]));}
      });
    }
    function selectStation(stationKey){
      if(!["enka","eyupsultan","sisli","balkon"].includes(stationKey))return;
      if(stationKey==="balkon"&&!balkonObservation)return;
      balkonMode=stationKey==="balkon";
      const dataKey=balkonMode?"eyupsultan":stationKey;
      activeStation=dataKey;
      try{localStorage.setItem("istanbul-hava-station",dataKey);}catch(_){}
      syncStationButtons();
      safeRenderStationCard(dataKey==="enka"?enkaStationObservation:dataKey==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation);
      try{renderStationHistory();}catch(error){console.warn("Station history render skipped:",error);}
      if(typeof renderBriefing==="function")renderBriefing();
      if(typeof refreshSelectedStation==="function")refreshSelectedStation();
    }
    forceHomepageDefaultStation();
    $("station-enka-button") && $("station-enka-button").addEventListener("click",()=>selectStation("enka"));
    $("station-eyupsultan-button") && $("station-eyupsultan-button").addEventListener("click",()=>selectStation("eyupsultan"));
    $("station-sisli-button") && $("station-sisli-button").addEventListener("click",()=>selectStation("sisli"));
    $("station-balkon-button") && $("station-balkon-button").addEventListener("click",()=>selectStation("balkon"));
    document.querySelector(".topbar .brand") && document.querySelector(".topbar .brand").addEventListener("click",()=>selectStation("eyupsultan"));
    // Balkon verisi (sensör + MGM Eyüpsultan). Veri yoksa ya da sensör bağlı değilse buton hiç görünmez.
    async function refreshBalkon(){
      const cacheKey=Date.now();
      const button=$("station-balkon-button");
      try{
        const response=await fetchStationsApi("/stations/balkon?t="+cacheKey);
        const document_=await response.json();
        const station=document_&&document_.ok===true?workerStationToPageStation(document_.station):null;
        if(!station)throw new Error("Balkon verisi yok");
        balkonObservation=station;
        if(!refreshBalkon.historyAt||cacheKey-refreshBalkon.historyAt>=5*60000-5000){
          const historyResponse=await fetchStationsApi("/history/balkon?hours=72&t="+cacheKey);
          const historyDocument=await historyResponse.json();
          const samples=workerHistoryToPageSamples(historyDocument.samples==null?historyDocument.history:historyDocument.samples);
          if(samples.length){balkonHistorySamples=samples;refreshBalkon.historyAt=cacheKey;}
        }
        if(button)button.hidden=false;
        if(!refreshBalkon.initialised){
          refreshBalkon.initialised=true;
          if(new URLSearchParams(window.location.search).get("station")==="balkon")selectStation("balkon");
        }else if(balkonMode){
          safeRenderStationCard(eyupsultanStationObservation);
          try{renderStationHistory();}catch(error){console.warn("Balkon history render skipped:",error);}
        }
      }catch(error){
        if(!balkonObservation&&button)button.hidden=true;
      }
    }
    refreshBalkon();
    window.setInterval(()=>{if(!document.hidden)refreshBalkon();},60000);


    // Empty readings are "no data", never zero (Number(null) would be 0).
    function reading(value){return value===null||value===undefined||value===""?NaN:Number(value);}

    function render(data){
      forecastData=data;
      forecastLoadFailed=false;
      renderBriefing();
      // The chart frame is owned by loadNotifications() only.
      renderStationCard(activeStation==="enka"?enkaStationObservation:activeStation==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation);
      if(data.published_at_utc){
        const age=(Date.now()-new Date(data.published_at_utc).getTime())/3600000;
      }
      if(data.forecast_valid_until_utc&&$("valid-until"))$("valid-until").textContent="Son geçerlilik: "+new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit"}).format(new Date(data.forecast_valid_until_utc));
      // GFS bölgesel basınç merkezleri ayrı GitHub Actions verisinden render ediliyor; eski noktasal yorum katmanı bunu ezmemeli.
    }
    function workerStationToPageStation(row){
      if(!row)return null;
      const toNumber=value=>(value===null||value===undefined||value==="")?null:Number(value);
      const pressure=toNumber(row.pressure_hpa == null ? (row.actual_station_pressure_hpa == null ? row.station_pressure_hpa : row.actual_station_pressure_hpa) : row.pressure_hpa);
      const wind=toNumber(row.wind_speed_kmh == null ? row.wind_speed_10m_kmh : row.wind_speed_kmh);
      const temp=toNumber(row.temperature_c == null ? row.temperature_2m_c : row.temperature_2m_c);
      const humidity=toNumber(row.humidity_percent);
      const rain1=toNumber(row.rain_1h_mm == null ? row.precipitation_1h_mm : row.precipitation_1h_mm);
      const rain10=toNumber(row.rain_10m_mm == null ? row.precipitation_10m_mm : row.precipitation_10m_mm);
      const rain6=toNumber(row.rain_6h_mm == null ? row.precipitation_6h_mm : row.rain_6h_mm);
      const rain12=toNumber(row.rain_12h_mm == null ? row.precipitation_12h_mm : row.rain_12h_mm);
      const rain24=toNumber(row.rain_24h_mm == null ? row.precipitation_24h_mm : row.rain_24h_mm);
      const rain00=toNumber(row.rain_00_now_mm == null ? row.precipitation_daily_mm : row.rain_00_now_mm);
      const degree=toNumber(row.wind_direction == null ? row.wind_direction_degrees : row.wind_direction);
      let directionCardinal=row.wind_direction_cardinal||null;
      if(!directionCardinal&&degree!==null){
        const dirs=["N","NE","E","SE","S","SW","W","NW"];
        directionCardinal=dirs[Math.round(((degree%360)+360)%360/45)%8];
      }
      return {
        station_id:String(row.station_id||""),
        station_name:row.station_name||row.station||"İstasyon",
        source:row.source||"Cloudflare Worker",
        observed_at_utc:row.observed_at_utc||row.fetched_at_utc||null,
        fetched_at_utc:row.fetched_at_utc||null,
        temperature_2m_c:temp,
        humidity_percent:humidity,
        actual_station_pressure_hpa:pressure!==null&&pressure>-9000?pressure:null,
        station_pressure_hpa:pressure!==null&&pressure>-9000?pressure:null,
        wind_speed_10m_kmh:wind,
        wind_direction_cardinal:directionCardinal,
        wind_direction_tr:row.wind_direction_tr||directionCardinal,
        precipitation_1h_mm:rain1,
        precipitation_10m_mm:rain10,
        precipitation_6h_mm:rain6,
        precipitation_12h_mm:rain12,
        precipitation_24h_mm:rain24,
        precipitation_daily_mm:rain00,
        wet_bulb_c:toNumber(row.wet_bulb_c),
        feels_like_c:toNumber(row.feels_like_c),
        feels_like_24h_min_c:toNumber(row.feels_like_24h_min_c),
        feels_like_24h_max_c:toNumber(row.feels_like_24h_max_c),
        status:row.status||((row.is_stale===true)?"stale":"live"),
        is_stale:row.status==="stale"||row.is_stale===true,
        age_minutes:toNumber(row.age_minutes),
        stale_after_minutes:20,
        sensor_battery_state:row.sensor_battery_state||null
      };
    }
    function workerHistoryToPageSamples(rows){
      if(!Array.isArray(rows))return [];
      const toNumber=value=>(value===null||value===undefined||value==="")?null:Number(value);
      return rows.map(row=>{
        // Station D1 stores canonical history fields as temperature_c/rain_1h_mm.
        // Keep both canonical and legacy aliases because the temperature and
        // rainfall charts consume the same sample array.
        const temp=toNumber(row.temperature_c == null ? row.temperature_2m_c : row.temperature_c);
        const rain1=toNumber(row.rain_1h_mm == null ? row.precipitation_1h_mm : row.rain_1h_mm);
        const rain10=toNumber(row.rain_10m_mm == null ? row.precipitation_10m_mm : row.rain_10m_mm);
        return {
          station_id:String(row.station_id||""),
          observed_at_utc:row.observed_at_utc||row.fetched_at_utc||null,
          logged_at_utc:row.fetched_at_utc||row.observed_at_utc||null,
          temperature_2m_c:temp,
          precipitation_1h_mm:rain1,
          precipitation_10m_mm:rain10,
          precipitation_6h_mm:toNumber(row.rain_6h_mm == null ? row.precipitation_6h_mm : row.rain_6h_mm),
          precipitation_12h_mm:toNumber(row.rain_12h_mm == null ? row.precipitation_12h_mm : row.rain_12h_mm),
          precipitation_24h_mm:toNumber(row.rain_24h_mm == null ? row.precipitation_24h_mm : row.rain_24h_mm),
          station_pressure_hpa:toNumber(row.pressure_hpa),
          humidity_percent:toNumber(row.humidity_percent),
          wind_speed_10m_kmh:toNumber(row.wind_speed_kmh),
          feels_like_c:toNumber(row.feels_like_c)
        };
      }).filter(row=>row.observed_at_utc);
    }
    // Station observations refresh independently from forecast/model data.

    async function refreshStationObservations(){
      const cacheKey=Date.now();
      try{
        const response=await fetchStationsApi("/stations?t="+cacheKey);
        if(!response.ok)throw new Error("Worker stations HTTP "+response.status);
        const document=await response.json();
        const raw=document.stations;
        const rows=Array.isArray(raw)?raw:(raw&&typeof raw==="object"?Object.values(raw).filter(Boolean):[]);
        if(document.ok!==true||rows.length<3)throw new Error("Station gateway returned an incomplete station list");
        for(const row of rows){
          const station=workerStationToPageStation(row);
          if(!station)continue;
          if(station.station_id==="ENKA-BALMUMCU-WEATHERLINK")enkaStationObservation=station;
          if(station.station_id==="18101")eyupsultanStationObservation=station;
          if(station.station_id==="18401")sisliStationObservation=station;
        }
        renderStationCard(activeStation==="enka"?enkaStationObservation:activeStation==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation);
        if(latestRainForecastPoints.length)renderRainWindow(latestRainForecastPoints);
if(typeof renderBriefing==="function")renderBriefing();
      }catch(error){
        console.warn("Worker istasyon verisi alınamadı:",error);
        if(!enkaStationObservation&&!eyupsultanStationObservation&&!sisliStationObservation){
          $("freshness").textContent="İSTASYON BAĞLANTISI YOK";
          $("freshness").classList.add("stale");
          $("station-observation-meta").textContent="İstasyon servisine bağlanılamadı; otomatik yeniden denenecek.";
          $("station-alert").hidden=false;
          $("station-alert").textContent="⚠ Canlı istasyon API bağlantısı kurulamadı. GFS tahminleri bundan bağımsız çalışır.";
        }
      }
    }
    async function refreshSelectedStation(){
      const stationKey=activeStation;
      const cacheKey=Date.now();
      try{
        const historyKeys=stationKey==="enka"?["enka","sisli"]:[stationKey];
        // 72 saatlik geçmiş büyük: istasyon başına 5 dakikada bir indir.
        const historyLoadedAt=refreshSelectedStation.historyLoadedAt||(refreshSelectedStation.historyLoadedAt={});
        const dueKeys=historyKeys.filter(key=>!historyLoadedAt[key]||cacheKey-historyLoadedAt[key]>=5*60000-5000);
        const [currentResponse,...historyResponses]=await Promise.all([
          fetchStationsApi("/stations/"+encodeURIComponent(stationKey)+"?t="+cacheKey),
          ...dueKeys.map(key=>fetchStationsApi("/history/"+encodeURIComponent(key)+"?hours=72&t="+cacheKey))
        ]);

        if(!currentResponse.ok)throw new Error("Selected station API HTTP "+currentResponse.status);
        const currentDocument=await currentResponse.json();
        if(currentDocument.ok!==true||!currentDocument.station)throw new Error("Selected station API returned no station payload");
        let currentLoaded=false;
        {
          const candidate=workerStationToPageStation(currentDocument.station);
          if(candidate){
            const candidateAge=Date.parse(candidate.observed_at_utc||"");
            const candidateFresh=Number.isFinite(candidateAge)&&((Date.now()-candidateAge)/60000)<20&&!candidate.is_stale;
            currentLoaded=candidateFresh;
            if(stationKey==="enka")enkaStationObservation=candidate;
            if(stationKey==="eyupsultan")eyupsultanStationObservation=candidate;
            if(stationKey==="sisli")sisliStationObservation=candidate;
          }
        }

        for(let i=0;i<historyResponses.length;i++){
          const response=historyResponses[i];
          if(!response.ok)continue;
          const document=await response.json();
          const samples=workerHistoryToPageSamples(document.samples == null ? document.history : document.samples);
          const historyKey=dueKeys[i];
          if(historyKey==="enka")enkaStationHistorySamples=samples;
          if(historyKey==="eyupsultan"){
            eyupsultanStationHistorySamples=samples;
            eyupsultanStationRainHistorySamples=samples;
          }
          if(historyKey==="sisli"){
            sisliStationHistorySamples=samples;
            sisliStationRainHistorySamples=samples;
          }
          if(samples.length)historyLoadedAt[historyKey]=cacheKey;
        }



        if(activeStation!==stationKey)return;
        const currentStation=activeStation==="enka"?enkaStationObservation:activeStation==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation;
        renderStationCard(currentStation);
        updateStationLiveRanges(currentStation);
        renderStationHistory();
if(typeof renderBriefing==="function")renderBriefing();
      }catch(error){
        console.warn("Cloudflare istasyon API verisi alınamadı:",error);
        if(activeStation===stationKey&&!stationObservationIsFresh(stationKey==="enka"?enkaStationObservation:stationKey==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation)){
          $("freshness").textContent="İSTASYON BAĞLANTISI YOK";
          $("freshness").classList.add("stale");
          $("station-alert").hidden=false;
          $("station-alert").textContent="⚠ "+(stationKey==="eyupsultan"?"Eyüpsultan":stationKey==="sisli"?"Şişli":"ENKA Balmumcu")+" ölçümü alınamadı; tekrar denenecek.";
        }
      }
    }
    async function loadForecast(){
      try{
        const cacheKey=Date.now();
        // The homepage must not depend on the completed F180 milestone.
        // F72 is the continuously refreshed public forecast and is enough
        // for the live homepage. F180 remains the source for long-range
        // comparison/report publication.
        const candidates=["/gfs/f72?t="+cacheKey,"/gfs/latest?t="+cacheKey];
        let response=null;
        let lastError=null;
        for(const path of candidates){
          try{
            const candidate=await fetchForecastData(path);
            if(candidate.ok){
              response=candidate;
              break;
            }
            lastError=new Error("Tahmin endpointi HTTP "+candidate.status);
          }catch(error){
            lastError=error;
          }
        }
        if(!response)throw (lastError||new Error("Tahmin verisi şu anda alınamıyor."));
        const data=await response.json();
        if(!data||!["gfs-watch.forecast.v1","gfs-watch.forecast.v2"].includes(data.schema)){
          throw new Error("Tahmin verisinin biçimi beklenenden farklı.");
        }
        $("station-enka-button").classList.toggle("active",activeStation==="enka");
        $("station-eyupsultan-button").classList.toggle("active",activeStation==="eyupsultan");
        $("station-sisli-button").classList.toggle("active",activeStation==="sisli");
        $("station-enka-button").setAttribute("aria-pressed",String(activeStation==="enka"));
        $("station-eyupsultan-button").setAttribute("aria-pressed",String(activeStation==="eyupsultan"));
        $("station-sisli-button").setAttribute("aria-pressed",String(activeStation==="sisli"));
        render(data);
      }catch(error){
        // Forecast/model data is independent from live station data.
        console.warn("Tahmin verisi alınamadı:",error);
        forecastLoadFailed=true;
        renderBriefing();
        renderStationCard(activeStation==="enka"?enkaStationObservation:activeStation==="eyupsultan"?eyupsultanStationObservation:sisliStationObservation);
        renderStationHistory();
      }
    }
    let latestNotificationItems=[];
    window.addEventListener("message",event=>{
      if(event.origin!==window.location.origin)return;
      const data=event.data||{};
      if(data.type!=="aifs-gfs-iframe-height")return;
      const frame=document.querySelector(".aifs-gfs-comparison-iframe");
      if(!frame||event.source!==frame.contentWindow)return;
      const height=Number(data.height)>0?Math.max(120,Math.min(5000,Number(data.height))):0;
      if(height>0){
        frame.style.aspectRatio="auto";
        frame.style.height=Math.round(height)+"px";
      }
    });
    
    function notificationAsset(path,cacheVersion){
      if(!path)return null;
      const url=/^https?:\/\//i.test(String(path))?new URL(String(path)):new URL("./data/notifications/"+path,window.location.href);
      if(cacheVersion)url.searchParams.set("v",String(cacheVersion));
      return url.href;
    }
    function renderNotifications(items,cacheVersion){
      const list=$("notifications-list");
      if(!Array.isArray(items)||!items.length){
        list.innerHTML='<div class="chart-empty">Henüz yayınlanmış bir grafik bulunmuyor.</div>';
        return;
      }
      const item=items[0]||{};
      const current=list.querySelector(".aifs-gfs-comparison-iframe");
      if(current&&current.dataset.version===String(cacheVersion))return;
      let model="gfs";
      try{
        const pressed=current&&current.contentDocument.querySelector('.model-toggle button[aria-pressed="true"]');
        if(pressed)model=pressed.dataset.model;
      }catch(_){}
      const iframe=document.createElement("iframe");
      iframe.dataset.version=String(cacheVersion);
      iframe.className="aifs-gfs-comparison-iframe";
      iframe.title="İstanbul GFS ve AIFS dört döngü karşılaştırması";
      iframe.src="./aifs-gfs-comparison.html?v="+encodeURIComponent(cacheVersion||item.run_id_utc||Date.now())+"&ui=20261208-inceleme-1&model="+model;
      iframe.loading="eager";
      iframe.referrerPolicy="same-origin";
      iframe.setAttribute("allowtransparency","true");
      iframe.style.cssText="display:block;width:100%;height:auto;aspect-ratio:1152/838;border:0;background:#0A1B29;";
      const media=document.createElement("div");
      media.className="notification-images koy-fullframe-images koy-gfs-svg-images";
      media.style.cssText="background:#0A1B29!important;width:100%;";
      const imageItem=document.createElement("div");
      imageItem.className="notification-image-item";
      imageItem.style.cssText="width:100%;";
      imageItem.appendChild(iframe);
      media.appendChild(imageItem);
      const article=document.createElement("article");
      article.className="notification-card notification-chart-only koy-gfs-report-card";
      article.appendChild(media);
      list.replaceChildren(article);
    }
    
    async function registerAppWorker(){
      if(!("serviceWorker" in navigator))return;
      try{notificationRegistration=await navigator.serviceWorker.register("./service-worker.js");}
      catch(_){notificationRegistration=null;}
    }
    
    
    async function loadNotifications(){
      try{
        // The homepage chart defaults to the native GFS four-cycle SVG.
        // AIFS availability must not gate or select the homepage graph.
        const comparisonUrls=[
          ((window.ISTANBUL_GFS_API_BASE||window.location.origin).replace(/\/$/,"")+"/gfs/comparison"),
          "https://gfs-watch-istanbul-gfs.muhsin-ulusoy.workers.dev/gfs/comparison"
        ].filter((url,index,list)=>url&&list.indexOf(url)===index);
        let comparison=null;
        let comparisonError=null;
        for(const url of comparisonUrls){
          try{
            const response=await fetch(url+"?v="+Date.now(),{
              cache:"no-store",
              mode:url.startsWith(window.location.origin)?"same-origin":"cors"
            });
            if(response.ok){
              const doc=await response.json();
              if(doc&&doc.schema==="istanbul-gfs.comparison.v1"&&Array.isArray(doc.runs)){
                comparison=doc;
                break;
              }
            }
            comparisonError=new Error("GFS karşılaştırma API HTTP "+response.status);
          }catch(error){
            comparisonError=error;
          }
        }
        if(!comparison)throw comparisonError||new Error("GFS karşılaştırma verisi alınamadı.");

        const runs=(comparison.runs||[])
          .filter(run=>run&&run.run_id_utc)
          .slice(0,4);
        if(runs.length!==4)throw new Error("Dört GFS döngüsü henüz hazır değil ("+runs.length+"/4).");
        const latestRun=runs[0];
        const publishedAt=comparison.updated_at_utc||latestRun.published_at_utc||latestRun.run_id_utc;
        // Changes when a GFS cycle gains steps; the hour bucket also picks up new AIFS cycles.
        const version="homepage-gfs-four-cycle-svg-v1|"+runs.map(run=>run.run_id_utc+":"+((run.forecast_6_hourly||[]).length)+":"+(run.published_at_utc||"")).join("|")
          +"|"+Math.floor(Date.now()/3600000);

        latestNotificationItems=runs;
        renderNotifications([{
          run_id_utc:latestRun.run_id_utc,
          published_at_utc:publishedAt,
          title:"İstanbul GFS · dört döngülü karşılaştırma",
          cycle_label:"GFS",
          images:[{label:"GFS dört döngü · aynı geçerlilik saatleri (TSİ)",path:"GFS publication asset"}]
        }],version);
      }catch(error){
        console.error("İstanbul GFS comparison load failed:",error);
        const list=$("notifications-list");
        if(list&&!list.querySelector(".aifs-gfs-comparison-iframe"))list.innerHTML='<div class="chart-empty">GFS dört döngü karşılaştırması şu anda yüklenemiyor. Dört GFS döngüsü hazır olduğunda yeniden denenecek.</div>';
      }
    }
    async function loadVerification(){
      if(VERIFY_URL){
        try{
          const response=await fetch(VERIFY_URL+"?t="+Date.now(),{cache:"no-store"});
          if(!response.ok)throw new Error("missing");
          verificationDoc=await response.json();
        }catch(_){
          verificationDoc=null;
        }
      }else{
        verificationDoc=null;
      }
      if(forecastData&&typeof renderBriefing==="function")renderBriefing();
    }

    async function startPage(){
      // Start weather data lanes immediately and independently. PWA/push setup
      // must never delay or block live station observations.
      void Promise.allSettled([
        loadForecast(),
        loadNotifications(),
        refreshStationObservations(),
        refreshSelectedStation(),
        loadVerification()
      ]);
      void registerAppWorker().catch(error=>console.warn("PWA kurulumu istasyon verisini engellemedi:",error));
      // Gizli sekmede veri çekme; sayfaya dönülünce hemen tazele.
      let slowLoadedAt=Date.now();
      const refreshSlow=()=>{slowLoadedAt=Date.now();loadForecast();loadNotifications();loadVerification();};
      const refreshStations=()=>{refreshStationObservations();refreshSelectedStation();};
      window.setInterval(()=>{if(!document.hidden)refreshSlow();},300000);
      window.setInterval(()=>{if(!document.hidden)refreshStations();},60000);
      document.addEventListener("visibilitychange",()=>{
        if(document.hidden)return;
        refreshStations();
        if(Date.now()-slowLoadedAt>=300000)refreshSlow();
      });
    }

    let ecmwfForecast=null,ecmwfLoading=false,ecmwfLastFetch=0;
    let activeModel="gfs";
    
    function renderEcmwfReportImages(document){
      const holder=$("ecmwf-report-images");
      if(!holder)return;
      const images=Array.isArray(document.report_images)?document.report_images:[];
      if(images.length<4){
        holder.innerHTML='<article class="chart-card"><div class="chart-empty">Dört çıktının PNG raporu henüz yok.</div></article>';
        return;
      }
      const version=encodeURIComponent(document.updated_at_utc||"");
      holder.innerHTML=images.slice(0,4).map(image=>{
        const url="./data/ecmwf/"+image.path+"?v="+version;
        return '<article class="chart-card"><div class="chart-card-head"><div class="chart-title">'+esc(image.label)+'</div></div><a class="notification-image-link" href="'+url+'" target="_blank" rel="noopener"><img class="notification-image" src="'+url+'" alt="'+esc(image.label)+' · son dört ECMWF çıktısı"></a></article>';
      }).join("");
    }
    function renderEcmwfForecast(document){
      const forecasts=document.forecasts||[];
      const first=forecasts[0],last=forecasts[forecasts.length-1];
      if(!first||!last)throw new Error("ECMWF tahmin zaman serisi boş.");
      const viewData={schema:"gfs-watch.ecmwf-eps.v1",model:document.model,forecast_horizon_hours:document.forecast_horizon_hours,forecast_6_hourly:document.forecast_6_hourly,daily_summary:document.daily_summary,regional_pressure_analysis:document.regional_pressure_analysis};
      if(!Array.isArray(viewData.forecast_6_hourly)||viewData.forecast_6_hourly.length!==forecasts.length)throw new Error("ECMWF ortak tahmin zaman çizelgesi eksik.");
      if(!Array.isArray(viewData.daily_summary)||!viewData.daily_summary.length)throw new Error("ECMWF günlük özet verisi eksik.");
      $("ecmwf-run-meta").textContent="Döngü: "+timeUTC(document.run_id_utc)+" UTC · Geçerlilik: +"+last.forecast_hour+" saat";
      if($("ecmwf-daily-cycle-chip"))$("ecmwf-daily-cycle-chip").textContent="Döngü: "+timeUTC(document.run_id_utc)+" UTC";
      if($("ecmwf-daily-updated-chip"))$("ecmwf-daily-updated-chip").textContent="Yayınlandı: "+timeTR(document.updated_at_utc)+" TSİ";
      $("ecmwf-updated-chip").textContent="Yayınlandı · "+timeTR(document.updated_at_utc);
      $("ecmwf-valid-until").textContent="Son geçerlilik: "+new Intl.DateTimeFormat("tr-TR",{timeZone:"UTC",day:"2-digit",month:"2-digit"}).format(new Date(document.forecast_valid_until_utc));
      renderDaily(viewData.daily_summary,"ecmwf-daily-grid");
      if(window.GFSDaySummary)window.GFSDaySummary.setDaily(viewData.daily_summary);
      renderEcmwfReportImages(document);
      renderFindings(viewData.regional_pressure_analysis&&viewData.regional_pressure_analysis.findings,first.mslp&&first.mslp.mean_hpa,"ecmwf-pressure-findings");
    }
    async function loadEcmwf(force=false){
      if(ecmwfLoading)return;
      if(!force&&ecmwfForecast&&Date.now()-ecmwfLastFetch<240000)return;
      ecmwfLoading=true;
      try{
        const ecmwfFetch=typeof window.istanbulSharedFetch==="function"?(u,i)=>window.istanbulSharedFetch(ECMWF_DATA_URL,u,i):fetch;
        const response=await ecmwfFetch(ECMWF_DATA_URL+"?t="+Date.now(),{cache:"no-store"});
        if(!response.ok)throw new Error("ECMWF veri paketi henüz yayımlanmamış (HTTP "+response.status+").");
        const document=await response.json();
        if(!document||document.schema!=="gfs-watch.ecmwf-eps.v1"||document.status!=="ready"||!Array.isArray(document.forecasts)||document.forecasts.length<8){
          throw new Error("ECMWF IFS veri paketi eksik veya beklenen biçimde değil.");
        }
        renderEcmwfForecast(document);
        ecmwfForecast=document;
        ecmwfLastFetch=Date.now();
        ecmwfRainLoaded=true;
        renderRainWindow(ecmwfRainPoints(document));
        if(typeof renderBriefing==="function")renderBriefing();
      }catch(error){
      }finally{
        ecmwfLoading=false;
      }
    }
    function setModelView(mode,persist=true){
      activeModel=mode==="ecmwf"?"ecmwf":"gfs";
      const ecmwf=activeModel==="ecmwf";
      const gfsButton=$("model-gfs-button");
      const gfsView=$("gfs-model-view");
      const ecmwfView=$("ecmwf-model-view");
      if(gfsView)gfsView.hidden=ecmwf;
      if(ecmwfView)ecmwfView.hidden=!ecmwf;
      if(gfsButton){
        gfsButton.classList.toggle("active",!ecmwf);
        gfsButton.setAttribute("aria-pressed",String(!ecmwf));
      }
      // The homepage GFS control owns both the report view and the forecast table.
      // Keep the table on GFS whenever the top-level GFS button is selected.
      if(!ecmwf){
        const tableGfsButton=document.querySelector('#meteopt-table-model-buttons button[data-model="gfs"]');
        if(tableGfsButton&&tableGfsButton.getAttribute("aria-pressed")!=="true"){
          tableGfsButton.click();
        }
      }
      const nav=document.querySelector(".topbar nav");
      if(nav)nav.hidden=ecmwf;
      if(persist){try{localStorage.setItem("istanbul-hava-model-view",activeModel);}catch(_){}}
      if(typeof renderBriefing==="function")renderBriefing();
      loadEcmwf();
    }
    const modelGfsButton=$("model-gfs-button");
    if(modelGfsButton)modelGfsButton.addEventListener("click",()=>setModelView("gfs"));
    // HARD DEFAULT: homepage always opens on GFS.
    // Do not restore ECMWF from localStorage; GFS is the locked homepage default.
    activeModel="gfs";
    try{localStorage.removeItem("istanbul-hava-model-view");}catch(_){}
    setModelView("gfs",false);

    // Pressure-center panel: fetch the live GFS 0–120 h analysis on page load.
    loadGithubPressureCenters();

    startPage();
  