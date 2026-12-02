(function(){
  var ua=String(navigator.userAgent||"");
  var platform=String(navigator.platform||"");
  var touchPoints=Number(navigator.maxTouchPoints||0);
  var isIPad=/iPad/i.test(ua)||(platform==="MacIntel"&&touchPoints>1);
  if(isIPad){
    document.documentElement.classList.add("ipad-mobile-layout");
  }
})();