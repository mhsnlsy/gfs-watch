// Ortak istek önbelleği: aynı sayfada birden çok modül aynı büyük JSON'u
// (/gfs/latest ~2,3 MB, /api/ecmwf/latest, /ai/verification) ayrı ayrı
// istiyordu. Aynı anahtar için tek ağ isteği yapılır; her çağıran yanıtın
// kendi kopyasını (Response.clone) alır, bu yüzden gövdeyi ayrı ayrı okuyabilir.
// iOS 12 uyumu için ?. ve ?? kullanılmaz.
(function (root) {
  "use strict";
  var TTL_MS = 60000;
  var entries = {};

  function normalise(key) {
    // "/gfs/latest" and "https://istanbulunhavasi.com/gfs/latest" are the same resource.
    try { return new URL(String(key), root.location && root.location.href).href; }
    catch (_) { return String(key); }
  }

  function sharedFetch(key, url, init) {
    key = normalise(key);
    var now = Date.now();
    var entry = entries[key];
    if (!entry || now - entry.at > TTL_MS) {
      var options = {};
      if (init) {
        for (var name in init) {
          // Bir çağıranın iptali isteği herkes için kesmesin.
          if (name !== "signal" && Object.prototype.hasOwnProperty.call(init, name)) options[name] = init[name];
        }
      }
      var request = fetch(url, options).then(function (response) {
        // Hatalı yanıtı paylaşma: sonraki çağıran yeniden denesin.
        if (!response.ok && entries[key] && entries[key].request === request) delete entries[key];
        return response;
      }, function (error) {
        if (entries[key] && entries[key].request === request) delete entries[key];
        throw error;
      });
      entry = { at: now, request: request };
      entries[key] = entry;
    }
    var copy = entry.request.then(function (response) { return response.clone(); });
    var signal = init && init.signal;
    if (!signal) return copy;
    return new Promise(function (resolve, reject) {
      var abortError = function () {
        var error = new Error("The operation was aborted.");
        error.name = "AbortError";
        return error;
      };
      if (signal.aborted) { reject(abortError()); return; }
      var onAbort = function () { reject(abortError()); };
      signal.addEventListener("abort", onAbort);
      copy.then(function (value) { signal.removeEventListener("abort", onAbort); resolve(value); },
        function (error) { signal.removeEventListener("abort", onAbort); reject(error); });
    });
  }

  root.istanbulSharedFetch = sharedFetch;
})(typeof window !== "undefined" ? window : globalThis);
