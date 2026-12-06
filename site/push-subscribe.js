// Web Push aboneliği: her akşam "yarın hava nasıl?" bildirimi. Push API adresi /push-config.json'dan gelir.
(function (root) {
  "use strict";

  // VAPID genel anahtarı (base64url) → Uint8Array.
  function urlBase64ToBytes(value) {
    const padded = String(value).replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - String(value).length % 4) % 4);
    const raw = atob(padded);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  }

  // Yalnızca https ve kök adres kabul edilir.
  function apiBase(config) {
    const value = config && config.apiBaseUrl;
    if (typeof value !== "string") return null;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && !url.search && !url.hash ? url.origin + url.pathname.replace(/\/$/, "") : null;
    } catch (_) { return null; }
  }

  // Tarayıcı durumu → arayüz durumu.
  function uiState(env) {
    if (!env.hasApi) return "hidden";
    if (!env.supported) return env.ios && !env.standalone ? "ios-install" : "unsupported";
    if (env.permission === "denied") return "denied";
    return env.subscribed ? "on" : "off";
  }

  root.IstanbulHavasiPushSubscribe = { urlBase64ToBytes, apiBase, uiState };

  if (typeof document === "undefined" || !document.getElementById) return;
  const section = document.getElementById("bildirim-ayarlari");
  if (!section) return;
  const $ = id => document.getElementById(id);
  const TEXT = {
    off: ["Her akşam yarının hava özeti telefonuna gelsin.", "Bildirimleri aç"],
    on: ["Bildirimler açık: her akşam yarının hava özeti gelir.", "Bildirimleri kapat"],
    denied: ["Bildirim izni tarayıcıda engellenmiş. Site ayarlarından izin verirsen açabilirsin.", ""],
    "ios-install": ["iPhone'da bildirim için siteyi önce Paylaş → Ana Ekrana Ekle ile ekle, sonra ana ekrandaki simgeden aç.", ""],
    unsupported: ["Bu tarayıcı web bildirimlerini desteklemiyor.", ""],
  };

  let api = null, registration = null, busy = false;

  function paint(state, extra) {
    if (state === "hidden") { section.hidden = true; return; }
    section.hidden = false;
    const text = TEXT[state];
    $("push-text").textContent = extra || text[0];
    const button = $("push-toggle");
    button.hidden = !text[1];
    button.textContent = text[1];
    button.disabled = busy;
    button.dataset.state = state;
  }

  async function currentSubscription() {
    try { return registration ? await registration.pushManager.getSubscription() : null; } catch (_) { return null; }
  }
  function env(subscribed) {
    const supported = "serviceWorker" in navigator && "PushManager" in root && "Notification" in root;
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
    const standalone = (root.matchMedia && root.matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
    return { hasApi: !!api, supported, ios, standalone, permission: supported ? Notification.permission : "default", subscribed };
  }
  async function refresh(extra) {
    paint(uiState(env(!!(await currentSubscription()))), extra);
  }

  async function post(path, body) {
    const response = await fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error("HTTP " + response.status);
  }

  async function enable() {
    if (await Notification.requestPermission() !== "granted") return refresh();
    const keyResponse = await fetch(api + "/vapid-public-key");
    if (!keyResponse.ok) throw new Error("Anahtar alınamadı");
    const key = (await keyResponse.json()).publicKey;
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(key) });
    await post("/subscribe", subscription.toJSON());
    await refresh();
  }
  async function disable() {
    const subscription = await currentSubscription();
    if (subscription) {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe();
      try { await post("/unsubscribe", { endpoint }); } catch (_) { /* sunucu kaydı 410 ile kendiliğinden temizlenir */ }
    }
    await refresh();
  }

  async function onClick() {
    if (busy) return;
    busy = true; $("push-toggle").disabled = true;
    try {
      if ($("push-toggle").dataset.state === "on") await disable(); else await enable();
    } catch (error) {
      busy = false;
      await refresh("Bildirim ayarı şu an tamamlanamadı. Birazdan tekrar dene.");
    }
    busy = false;
    $("push-toggle").disabled = false;
  }

  async function init() {
    try {
      const response = await fetch("/push-config.json", { cache: "no-store" });
      api = response.ok ? apiBase(await response.json()) : null;
    } catch (_) { api = null; }
    if (!api) { paint("hidden"); return; }
    if ("serviceWorker" in navigator) {
      try { registration = await navigator.serviceWorker.register("./service-worker.js"); await Promise.race([navigator.serviceWorker.ready, new Promise(resolve => setTimeout(resolve, 5000))]); }
      catch (_) { registration = null; }
    }
    $("push-toggle").addEventListener("click", onClick);
    await refresh();
  }

  // Bölüm başlangıçta gizlidir (IntersectionObserver gizli öğede tetiklenmez); /push-config.json küçük bir istektir.
  init();
})(typeof window !== "undefined" ? window : globalThis);
