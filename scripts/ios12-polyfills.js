(function () {
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, "at", { configurable: true, writable: true, value: function (i) {
      i = Math.trunc(i) || 0;
      return this[i < 0 ? this.length + i : i];
    } });
  }
  if (!Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = function () {
      while (this.firstChild) this.removeChild(this.firstChild);
      this.append.apply(this, arguments);
    };
  }
  if (typeof window.globalThis === "undefined") window.globalThis = window;
  // Safari 12 has no Pointer Events: translate touches so chart tooltips work.
  if (!window.PointerEvent) {
    var types = { touchstart: "pointerdown", touchmove: "pointermove", touchend: "pointerup", touchcancel: "pointercancel" };
    Object.keys(types).forEach(function (type) {
      document.addEventListener(type, function (e) {
        var t = e.changedTouches[0];
        var p = new MouseEvent(types[type], { bubbles: true, cancelable: true, clientX: t.clientX, clientY: t.clientY, screenX: t.screenX, screenY: t.screenY });
        Object.defineProperty(p, "pointerType", { value: "touch" });
        Object.defineProperty(p, "pointerId", { value: t.identifier });
        Object.defineProperty(p, "isPrimary", { value: true });
        if (!e.target.dispatchEvent(p) && e.cancelable) e.preventDefault();
      }, { capture: true, passive: false });
    });
  }
})();
