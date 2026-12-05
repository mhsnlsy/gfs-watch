// 2026-12-05 desktop layout: camera in the left column, right column balanced.
(function () {
  "use strict";
  var mq = window.matchMedia("(min-width:1200px) and (pointer:fine)");
  function desktop() {
    return mq.matches && !document.documentElement.classList.contains("ipad-mobile-layout");
  }

  function init() {
    var main = document.querySelector("main.shell");
    var left = document.querySelector(".dashboard-left");
    var right = document.querySelector(".dashboard-right");
    var camera = document.getElementById("enka-kamera");
    if (!main || !left || !right) return;
    var cameraHome = camera ? camera.nextElementSibling : null;

    function placeCamera() {
      if (!camera) return;
      if (desktop()) {
        if (camera.parentElement !== left) left.appendChild(camera);
      } else if (camera.parentElement === left) {
        if (cameraHome && cameraHome.parentElement === main) main.insertBefore(camera, cameraHome);
        else main.appendChild(camera);
        // Mobile keeps the pressure panel right above the camera.
        var pressure = document.getElementById("basinc");
        if (pressure && pressure.parentElement === main) main.insertBefore(pressure, camera);
      }
    }

    function release(scroll) {
      scroll.style.removeProperty("max-height");
      scroll.classList.remove("is-balanced");
    }

    var scheduled = false;
    function balance() {
      scheduled = false;
      var scroll = right.querySelector(".meteopt-table-scroll");
      if (!scroll) return;
      if (!desktop() || !scroll.offsetParent) {
        release(scroll);
        return;
      }
      // Height of everything in the right column except the table rows.
      var others = right.offsetHeight - scroll.offsetHeight;
      var target = Math.max(420, left.offsetHeight - others - 1);
      if (target >= scroll.scrollHeight) {
        release(scroll);
      } else if (scroll.style.getPropertyValue("max-height") !== target + "px") {
        // Older home.css rules set max-height with !important; match their priority.
        scroll.style.setProperty("max-height", target + "px", "important");
        scroll.classList.add("is-balanced");
      }
    }
    function schedule() {
      if (scheduled) return;
      scheduled = true;
      // setTimeout, not requestAnimationFrame: rAF never fires in background tabs,
      // which would leave `scheduled` stuck and the columns unbalanced.
      window.setTimeout(balance, 60);
    }

    function apply() { placeCamera(); schedule(); }
    apply();
    if (mq.addEventListener) mq.addEventListener("change", apply);
    else if (mq.addListener) mq.addListener(apply);
    window.addEventListener("resize", schedule);
    window.addEventListener("load", schedule);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(schedule);
      ro.observe(left);
      ro.observe(right);
    }
    if (window.MutationObserver) {
      new MutationObserver(schedule).observe(right, { childList: true, subtree: true });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
