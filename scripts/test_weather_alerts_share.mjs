import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const source = fs.readFileSync("site/weather-alerts-share.js", "utf8");

function createHarness({ nativeShare = true, clipboardFails = false, pathname = "/" } = {}) {
  const button = { id:"weather-alerts-share-button", style:{display:"inline-flex"}, dataset:{}, disabled:false, textContent:"↗ Paylaş", listeners:{}, addEventListener(n,fn){this.listeners[n]=fn;} };
  const container = { id:"weather-alerts", offsetWidth:720, offsetHeight:1650, style:{backgroundColor:"",backgroundImage:"",color:""} };
  let shareData=null, shareCalls=0, copiedText=null, promptData=null, captureArgs=null, uploadCall=null;
  const blob={type:"image/png",size:1024};
  const hostedUrl="https://istanbulunhavasi.com/share/0123456789abcdef0123456789abcdef";
  const window={
    location:{pathname,origin:"https://istanbulunhavasi.com"},devicePixelRatio:2,scrollY:120,
    prompt(title,value){promptData={title,value};},
    fetch:async(url,options)=>{uploadCall={url,options};return {ok:true,status:201,json:async()=>({ok:true,share_url:hostedUrl})};},
    html2canvas:async(node,options)=>{captureArgs={node,options};return {toBlob(cb){cb(blob);}};}
  };
  const navigator={
    clipboard:{async writeText(value){if(clipboardFails)throw Error("clipboard unavailable");copiedText=value;}}
  };
  if(nativeShare)navigator.share=async data=>{shareCalls++;shareData=data;};
  const document={
    getElementById(id){return id===button.id?button:id===container.id?container:null;},
    createElement(tag){assert.equal(tag,"script");return {};},
    head:{appendChild(){throw Error("unexpected capture library download");}}
  };
  vm.runInNewContext(source,{window,navigator,document,URL,console,setTimeout(){}});
  window.initWeatherAlertsShare({buttonId:button.id,containerId:container.id,shareTitle:"İstanbul Havası · 7 günlük kar uyarısı"});
  return {button,container,click:()=>button.listeners.click(),get shareData(){return shareData;},get shareCalls(){return shareCalls;},get copiedText(){return copiedText;},get promptData(){return promptData;},get captureArgs(){return captureArgs;},get uploadCall(){return uploadCall;},hostedUrl,blob};
}

{
  const h=createHarness(); await h.click();
  assert.equal(h.shareData.title,"İstanbul Havası · 7 günlük kar uyarısı");
  assert.equal(h.shareData.text,h.hostedUrl);
  assert.equal("files" in h.shareData,false,"native share receives no File");
  assert.equal("url" in h.shareData,false);
  assert.equal(h.shareData.text.includes("/Users/"),false);
  assert.equal(h.shareCalls,1);
  assert.equal(h.uploadCall.url,"https://istanbulunhavasi.com/api/weather-share-images");
  assert.equal(h.uploadCall.options.method,"POST");
  assert.equal(h.uploadCall.options.headers["Content-Type"],"image/png");
  assert.equal(h.uploadCall.options.body,h.blob);
  assert.equal(h.captureArgs.node,h.container);
  assert.equal(h.captureArgs.options.backgroundColor,"#081827");
  const cloned={style:{backgroundColor:"",backgroundImage:"",color:""}};
  const clonedButton={style:{display:"inline-flex"}};
  h.captureArgs.options.onclone({getElementById:id=>id===h.button.id?clonedButton:id===h.container.id?cloned:null});
  assert.equal(cloned.style.backgroundColor,"#081827");
  assert.equal(cloned.style.backgroundImage,"none");
  assert.equal(clonedButton.style.display,"none");
  assert.equal(h.button.disabled,false);
}
{
  const h=createHarness(); const a=h.click(),b=h.click(); await Promise.all([a,b]);
  assert.equal(h.shareCalls,1); assert.equal(h.uploadCall.options.body,h.blob);
}
{
  const h=createHarness({nativeShare:false}); await h.click();
  assert.equal(h.copiedText,h.hostedUrl); assert.equal(h.button.textContent,"✓");
}
{
  const h=createHarness({nativeShare:false,clipboardFails:true,pathname:"/koy"});
  await h.click();
  assert.equal(h.uploadCall.url,"https://istanbulunhavasi.com/api/weather-share-images?page=koy");
  assert.equal(h.promptData.title,"Paylaşım bağlantısı"); assert.equal(h.promptData.value,h.hostedUrl);
}
console.log("Weather alerts sharing: single hosted OG preview URL; no native WebShare File/path.");
