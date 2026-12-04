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

  function alertPageUrl() {
    const url = new URL(window.location.pathname || "/", window.location.origin);
    url.hash = "weather-alerts";
    return url.href;
  }

  async function uploadShareImage(blob) {
    const endpoint = new URL("/api/weather-share-images", window.location.origin);
    if (/^\/koy(?:\.html)?\/?$/i.test(window.location.pathname || "")) endpoint.searchParams.set("page", "koy");
    const response = await window.fetch(endpoint.href, {
      method: "POST", headers: { "Content-Type": "image/png" },
      body: blob, cache: "no-store", credentials: "same-origin"
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok || !result.share_url)
      throw new Error(result?.error || "Paylaşım görseli yüklenemedi (HTTP " + response.status + ")");
    return result.share_url;
  }

  async function copyFallback(button, text, label) {
    try {
      await navigator.clipboard.writeText(text);
      const old = button.textContent;
      button.textContent = label || "✓";
      setTimeout(() => { button.textContent = old; }, 2200);
    } catch (_) {
      window.prompt("Paylaşım bağlantısı", text);
    }
  }

  async function share(options) {
    const button = $(options.buttonId);
    const container = $(options.containerId);
    if (!button || !container || shareInProgress) return;
    shareInProgress = true;
    const wasDisabled = !!button.disabled;
    button.disabled = true;
    try {
      let text = alertPageUrl();
      try {
        const blob = await buildShareImage(container, button, options.buttonId);
        if (!blob) throw new Error("Paylaşım görseli oluşturulamadı");
        text = await uploadShareImage(blob);
      } catch (error) {
        console.error("[WEATHER ALERTS SHARE UPLOAD]", error);
        await copyFallback(button, text, "Görsel yüklenemedi · link kopyalandı");
        return;
      }
      // Share one HTTPS URL only. Its page produces a single social preview
      // image via Open Graph; no File is passed to Web Share.
      try {
        if (navigator.share) {
          await navigator.share({ title: options.shareTitle, text });
          return;
        }
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
      await copyFallback(button, text);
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
