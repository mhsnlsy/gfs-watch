import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const source=fs.readFileSync("site/weather-alerts-share.js","utf8");
function createHarness({nativeShare=true,clipboardFails=false,pathname="/"}={}) {
 const button={id:"weather-alerts-share-button",style:{display:"inline-flex"},dataset:{},disabled:false,textContent:"↗ Paylaş",listeners:{},addEventListener(n,fn){this.listeners[n]=fn;}};
 const container={id:"weather-alerts",offsetWidth:720,offsetHeight:1650,style:{}};
 let shareData=null,shareCalls=0,copiedText=null,promptData=null,captureArgs=null,uploadCall=null;
 const blob={type:"image/png",size:1024};
 const id="0123456789abcdef0123456789abcdef";
 const directUrl="https://istanbulunhavasi.com"+(pathname==="/koy"?"/koy":"/")+"?share="+id+"#weather-alerts";
 const window={
  location:{pathname,origin:"https://istanbulunhavasi.com"},devicePixelRatio:2,scrollY:120,
  prompt(title,value){promptData={title,value};},
  fetch:async(url,opts)=>{uploadCall={url,opts};return{ok:true,status:201,json:async()=>({ok:true,share_url:directUrl})};},
  html2canvas:async(node,opts)=>{captureArgs={node,opts};return{toBlob(cb){cb(blob);}};}
 };
 const navigator={clipboard:{async writeText(value){if(clipboardFails)throw Error("clipboard unavailable");copiedText=value;}}};
 if(nativeShare)navigator.share=async data=>{shareCalls++;shareData=data;};
 const document={getElementById(id){return id===button.id?button:id===container.id?container:null;},createElement(tag){assert.equal(tag,"script");return{};},head:{appendChild(){throw Error("unexpected capture script load");}}};
 vm.runInNewContext(source,{window,navigator,document,URL,console,setTimeout(){}});
 window.initWeatherAlertsShare({buttonId:button.id,containerId:container.id,shareTitle:"İstanbul Havası · 15 günlük kar uyarısı"});
 return{button,click:()=>button.listeners.click(),get shareData(){return shareData;},get shareCalls(){return shareCalls;},get copiedText(){return copiedText;},get promptData(){return promptData;},get captureArgs(){return captureArgs;},get uploadCall(){return uploadCall;},directUrl,blob};
}
{
 const h=createHarness();await h.click();
 assert.equal(h.shareData.title,"İstanbul Havası · 15 günlük kar uyarısı");
 assert.equal(h.shareData.url,h.directUrl);
 assert.equal("files" in h.shareData,false,"no native file is sent");
 assert.equal("text" in h.shareData,false,"one URL item only");
 assert.equal(h.shareCalls,1);
 assert.equal(h.uploadCall.url,"https://istanbulunhavasi.com/api/weather-share-images");
 assert.equal(h.uploadCall.opts.method,"POST");
 assert.equal(h.uploadCall.opts.headers["Content-Type"],"image/png");
 assert.equal(h.uploadCall.opts.body,h.blob);
 assert.equal(h.captureArgs.node,h.captureArgs.node);
 assert.equal(h.captureArgs.opts.backgroundColor,"#081827");
}
{
 const h=createHarness({pathname:"/koy"});await h.click();
 assert.equal(h.shareData.url,h.directUrl);
 assert.match(h.shareData.url,/^https:\/\/istanbulunhavasi\.com\/koy\?share=[a-f0-9]{32}#weather-alerts$/);
 assert.equal(h.uploadCall.url,"https://istanbulunhavasi.com/api/weather-share-images?page=koy");
}
{
 const h=createHarness();const a=h.click(),b=h.click();await Promise.all([a,b]);
 assert.equal(h.shareCalls,1);
}
{
 const h=createHarness({nativeShare:false});await h.click();
 assert.equal(h.copiedText,h.directUrl);
}
{
 const h=createHarness({nativeShare:false,clipboardFails:true,pathname:"/koy"});await h.click();
 assert.equal(h.promptData.value,h.directUrl);
}
console.log("Weather alerts sharing: one direct alerts URL, one OG image preview, no WebShare File.");
