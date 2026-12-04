(function () {
  "use strict";
  let captureLibraryPromise = null;
  let shareInProgress = false;
  const $ = id => document.getElementById(id);
  function ensureCaptureLibrary() {
    if (typeof window.html2canvas === "function") return Promise.resolve();
    if (captureLibraryPromise) return captureLibraryPromise;
    captureLibraryPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "./html2canvas.min.js?v=1.4.1";
      script.onload = () => typeof window.html2canvas === "function" ? resolve() : reject(new Error("html2canvas did not initialise"));
      script.onerror = () => reject(new Error("html2canvas could not be loaded"));
      document.head.appendChild(script);
    }).catch(error => { captureLibraryPromise = null; throw error; });
    return captureLibraryPromise;
  }
  async function buildShareImage(container, button, buttonId) {
    const previousDisplay = button.style.display;
    button.style.display = "none";
    try {
      await ensureCaptureLibrary();
      const canvas = await window.html2canvas(container, {
        backgroundColor: "#081827",
        scale: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
        useCORS: true, logging: false, scrollX: 0, scrollY: -window.scrollY,
        width: container.offsetWidth, height: container.offsetHeight,
        onclone: doc => {
          const cloneContainer = doc.getElementById(container.id);
          if (cloneContainer) {
            cloneContainer.style.backgroundColor = "#081827";
            cloneContainer.style.backgroundImage = "none";
            cloneContainer.style.color = "#e8f1f6";
          }
          const cloneButton = doc.getElementById(buttonId);
          if (cloneButton) cloneButton.style.display = "none";
        }
      });
      return await new Promise(resolve => canvas.toBlob(resolve, "image/png", 0.95));
    } catch (error) {
      console.warn("[WEATHER ALERTS SHARE IMAGE]", error);
      return null;
    } finally {
      button.style.display = previousDisplay;
    }
  }
  async function uploadShareImage(blob) {
    const endpoint = new URL("/api/weather-share-images", window.location.origin);
    if (/^\/koy(?:\.html)?\/?$/i.test(window.location.pathname || "")) endpoint.searchParams.set("page", "koy");
    const response = await window.fetch(endpoint.href, {
      method: "POST", headers: { "Content-Type": "image/png" },
      body: blob, cache: "no-store", credentials: "same-origin"
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok || !result.share_url) throw new Error(result?.error || "Share image upload failed");
    return result.share_url;
  }
  async function copyFallback(button, text) {
    try {
      await navigator.clipboard.writeText(text);
      const old = button.textContent;
      button.textContent = "✓";
      setTimeout(() => { button.textContent = old; }, 1800);
    } catch (_) { window.prompt("Paylaşım bağlantısı", text); }
  }
  function alertPageUrlFallback() {
    const url = new URL(window.location.pathname || "/", window.location.origin);
    url.hash = "weather-alerts";
    return url.href;
  }
  async function share(options) {
    const button = $(options.buttonId), container = $(options.containerId);
    if (!button || !container || shareInProgress) return;
    shareInProgress = true;
    const wasDisabled = !!button.disabled;
    button.disabled = true;
    try {
      let shareUrl = alertPageUrlFallback();
      try {
        const imageBlob = await buildShareImage(container, button, options.buttonId);
        if (!imageBlob) throw new Error("Share image could not be created");
        shareUrl = await uploadShareImage(imageBlob);
      } catch (error) {
        console.error("[WEATHER ALERTS SHARE IMAGE]", error);
        await copyFallback(button, shareUrl);
        return;
      }
      // Share one URL item only. Its unique token makes the direct alerts page
      // expose this PNG as its OG preview. No File goes to macOS Chrome.
      try {
        if (navigator.share) {
          await navigator.share({ title: options.shareTitle, url: shareUrl });
          return;
        }
      } catch (error) {
        if (error && error.name === "AbortError") return;
      }
      await copyFallback(button, shareUrl);
    } finally {
      button.disabled = wasDisabled;
      shareInProgress = false;
    }
  }
  function init(options) {
    const button = $(options.buttonId);
    if (!button || button.dataset.weatherAlertsShareBound === "true") return;
    button.dataset.weatherAlertsShareBound = "true";
    button.addEventListener("click", () => share(options));
  }
  window.initWeatherAlertsShare = init;
})();
