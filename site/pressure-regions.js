// Sea / region names for cyclone centres. A centre over land is never named here (null) and, since the
// pages hide lows over land, every listed cyclone gets the name of the sea it actually sits on.
// sea(lat,lon) -> { key, label, med } | null.   med = part of the Mediterranean (Akdeniz siklonu).
(function(){
  const inPoly=(lat,lon,poly)=>{
    let inside=false;
    for(let i=0,j=poly.length-1;i<poly.length;j=i++){
      const yi=poly[i][0],xi=poly[i][1],yj=poly[j][0],xj=poly[j][1];
      if(((yi>lat)!==(yj>lat))&&(lon<(xj-xi)*(lat-yi)/(yj-yi)+xi))inside=!inside;
    }
    return inside;
  };
  const box=(lat,lon,a,b,c,d)=>lat>=a&&lat<=b&&lon>=c&&lon<=d;
  const BLACK=[[41.3,29.2],[42.0,27.7],[43.4,27.8],[44.5,28.6],[45.4,29.6],[46.7,30.8],[46.7,32.0],[45.5,32.4],[44.4,34.0],[44.4,36.3],[45.2,36.9],[44.9,37.5],[44.4,38.4],[44.1,39.3],[43.5,40.2],[43.0,41.3],[42.1,42.0],[41.5,42.0],[41.0,40.5],[40.9,38.5],[41.1,37.0],[41.5,36.0],[42.3,35.2],[42.3,33.5],[41.8,32.0],[41.4,30.5]];
  // Generous Adriatic outline (coast cells that are land are removed by the land mask).
  const ADRIATIC=[[45.9,12.2],[45.9,14.0],[44.0,15.6],[42.6,18.3],[41.3,19.6],[40.0,19.6],[39.9,18.4],[41.0,16.8],[42.0,15.8],[42.5,14.4],[43.7,13.6],[44.5,12.4]];
  const mk=(key,label,med)=>({key,label,med:!!med});
  // Order matters: specific basins first.
  function name(lat,lon){
    if(inPoly(lat,lon,BLACK))return mk("black-sea",lon<33?"Batı Karadeniz":lon<37?"Orta Karadeniz":"Doğu Karadeniz");
    if(box(lat,lon,40.25,41.05,26.7,29.95))return mk("marmara","Marmara Denizi");
    if(box(lat,lon,45.2,47.4,34.6,39.5))return mk("azov","Azak Denizi");
    if(box(lat,lon,36.4,40.95,22.5,28.0)||box(lat,lon,35.4,36.4,22.9,28.0))return mk("aegean","Ege Denizi",true);
    if(inPoly(lat,lon,ADRIATIC))return mk("adriatic","Adriyatik Denizi",true);
    if(box(lat,lon,43.0,44.6,7.2,10.2))return mk("ligurian","Ligurya Denizi",true);
    if(box(lat,lon,38.0,43.0,9.4,16.1))return mk("tyrrhenian","Tiren Denizi",true);
    if(box(lat,lon,35.4,40.4,15.3,22.0))return mk("ionian","İyon Denizi",true);
    if(box(lat,lon,30.0,37.2,22.0,36.5)){
      if(box(lat,lon,34.3,36.8,31.5,36.3))return mk("east-med","Kıbrıs çevresi · Doğu Akdeniz",true);
      if(lat<35.4&&lon<29.5)return mk("east-med","Girit'in güneyi · Doğu Akdeniz",true);
      if(lat<33.8&&lon>=29.5)return mk("east-med","Mısır ve Levant açıkları · Doğu Akdeniz",true);
      return mk("east-med","Doğu Akdeniz",true);
    }
    if(box(lat,lon,34.8,43.6,-6.0,9.4)){
      if(lat<38.0)return mk("west-med","Cezayir açıkları · Batı Akdeniz",true);
      return mk("west-med",lon<7.2?"Balear Denizi ve Aslan Körfezi · Batı Akdeniz":"Sardinya ve Korsika çevresi · Batı Akdeniz",true);
    }
    if(box(lat,lon,30.0,38.0,9.4,22.0)){
      if(lat<34.0)return mk("central-med","Libya açıkları · Orta Akdeniz",true);
      if(lon<15.3&&lat>=36.0)return mk("central-med","Sicilya Kanalı · Orta Akdeniz",true);
      return mk("central-med","Orta Akdeniz",true);
    }
    if(box(lat,lon,12.0,30.2,32.2,43.8))return mk("red-sea","Kızıldeniz");
    if(box(lat,lon,23.8,30.6,47.8,56.8))return mk("persian-gulf","Basra Körfezi");
    if(box(lat,lon,10.0,26.3,56.2,80.0))return mk("arabian-sea","Umman Körfezi ve Arap Denizi");
    if(box(lat,lon,36.4,47.3,46.4,54.5))return mk("caspian","Hazar Denizi");
    if(box(lat,lon,59.9,65.9,17.0,25.5))return mk("baltic","Botni Körfezi");
    if(box(lat,lon,59.2,60.6,22.0,30.4))return mk("baltic","Finlandiya Körfezi");
    if(box(lat,lon,57.0,59.3,21.5,24.8))return mk("baltic","Riga Körfezi");
    if(box(lat,lon,53.5,60.2,9.0,30.0))return mk("baltic","Baltık Denizi");
    if(box(lat,lon,51.0,61.5,-6.0,9.0))return mk("north-sea","Kuzey Denizi");
    if(box(lat,lon,63.8,67.2,32.0,44.0))return mk("white-sea","Beyaz Deniz");
    if(lat>=66.5&&lon>=15.0)return mk("barents","Barents Denizi");
    if(lon<-6.0)return mk("atlantic","Atlantik Okyanusu");
    return mk("sea","Deniz üzeri");
  }
  function sea(lat,lon){
    lat=Number(lat);lon=Number(lon);
    if(!Number.isFinite(lat)||!Number.isFinite(lon))return null;
    const mask=window.GFSLandMask;
    if(mask&&mask.isLand(lat,lon)===true)return null;
    return name(lat,lon);
  }
  window.GFSPressureRegions={sea};
})();
