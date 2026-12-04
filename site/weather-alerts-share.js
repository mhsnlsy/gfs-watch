// Shared image + link sharing behavior for the seven-day weather alerts.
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
      script.onload = () => typeof window.html2canvas === "function"
        ? resolve() : reject(new Error("html2canvas did not initialise"));
      script.onerror = () => reject(new Error("html2canvas could not be loaded"));
      document.head.appendChild(script);
    }).catch(error => {
      captureLibraryPromise = null;
      throw error;
    });
    return captureLibraryPromise;
  }

  async function buildShareImage(container, button, buttonId, filename) {
    const previousDisplay = button.style.display;
    button.style.display = "none";
    try {
      await ensureCaptureLibrary();
      const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
      const canvas = await window.html2canvas(container, {
        // The page uses translucent alert surfaces. An alpha PNG becomes pale
        // and unreadable in share previews, so export against an opaque dark base.
        backgroundColor: "#081827",
        scale,
        useCORS: true,
        logging: false,
        scrollX: 0,
        scrollY: -window.scrollY,
        width: container.offsetWidth,
        height: container.offsetHeight,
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
      const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png", 0.95));
      if (!png) return null;
      return new File([png], filename, { type: "image/png" });
    } catch (error) {
      console.warn("[WEATHER ALERTS SHARE IMAGE]", error);
      return null;
    } finally {
      button.style.display = previousDisplay;
    }
  }

  function shareUrl() {
    const path = window.location.pathname || "/";
    const url = new URL(path, window.location.origin);
    url.hash = "weather-alerts";
    return url.href;
  }

  async function share(options) {
    const button = $(options.buttonId);
    const container = $(options.containerId);
    if (!button || !container || shareInProgress) return;

    shareInProgress = true;
    const wasDisabled = !!button.disabled;
    button.disabled = true;
    try {
      const imageFile = await buildShareImage(
        container, button, options.buttonId, options.filename
      );
      const url = shareUrl();
      // Keep the actual destination in the message body. Some native share
      // targets ignore ShareData.url when a file is attached.
      const text = url;

      try {
        if (navigator.share) {
          // Exactly one PNG attachment; the message text contains only the
          // public URL, never a temporary WebShare filesystem path.
          const data = { title: options.shareTitle, text };
          const files = imageFile ? [imageFile] : [];
          const canShareFile = files.length === 1 && navigator.canShare &&
            navigator.canShare({ files });
          if (canShareFile) data.files = files;
          await navigator.share(data);
          return;
        }
      } catch (error) {
        if (error && error.name === "AbortError") return;
      }

      try {
        await navigator.clipboard.writeText(text);
        const old = button.textContent;
        button.textContent = "✓";
        setTimeout(() => { button.textContent = old; }, 1800);
      } catch (_) {
        window.prompt("Paylaşım bağlantısı", text);
      }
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
