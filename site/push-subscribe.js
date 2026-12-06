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
  if (!document.getElementById("push-toggle")) return;
  const $ = id => document.getElementById(id);
  // Üst çubuktaki küçük düğme: durum → [düğme metni, ipucu]. Boş metin = düğme gizli.
  const TEXT = {
    off: ["🔔 Bildirimleri aç", "Her akşam yarının hava özeti telefonuna gelsin."],
    on: ["🔔 Bildirimler açık", "Her akşam yarının hava özeti gelir. Kapatmak için dokun."],
    denied: ["", ""],
    "ios-install": ["🔔 Bildirim için", "iPhone'da önce Paylaş → Ana Ekrana Ekle ile ekle, sonra ana ekrandaki simgeden aç."],
    unsupported: ["", ""],
  };

  let api = null, registration = null, busy = false;

  function paint(state, extra) {
    const text = TEXT[state] || ["", ""];
    const button = $("push-toggle");
    button.hidden = !text[0];
    button.textContent = text[0];
    button.title = extra || text[1];
    button.setAttribute("aria-label", extra || text[1] || text[0]);
    button.disabled = busy || state === "ios-install";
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
    await Promise.race([navigator.serviceWorker.ready, new Promise(resolve => setTimeout(resolve, 8000))]);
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
      try { registration = await navigator.serviceWorker.register("./service-worker.js"); }
      catch (_) { registration = null; }
    }
    $("push-toggle").addEventListener("click", onClick);
    await refresh();
  }

  // Bölüm başlangıçta gizlidir (IntersectionObserver gizli öğede tetiklenmez); /push-config.json küçük bir istektir.
  init();
})(typeof window !== "undefined" ? window : globalThis);
