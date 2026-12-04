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

  async function buildShareImage(container, button, buttonId, filename) {
    const previousDisplay = button.style.display;
    button.style.display = "none";
    try {
      await ensureCaptureLibrary();
      const canvas = await window.html2canvas(container, {
        backgroundColor: "#081827",
        scale: Math.min(2, Math.max(1, window.devicePixelRatio || 1)),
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

  function alertPageUrl() {
    const url = new URL(window.location.pathname || "/", window.location.origin);
    url.hash = "weather-alerts";
    return url.href;
  }

  async function copyFallback(button, text) {
    try {
      await navigator.clipboard.writeText(text);
      const old = button.textContent;
      button.textContent = "✓";
      setTimeout(() => { button.textContent = old; }, 1800);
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
      const imageFile = await buildShareImage(
        container, button, options.buttonId, options.filename
      );
      const shareText = options.shareLabel + "\\n" + alertPageUrl();

      try {
        if (navigator.share) {
          // Match the working homepage share buttons: one File attachment and
          // one text body containing the canonical alerts destination.
          const data = { title: options.shareTitle, text: shareText };
          if (imageFile && navigator.canShare && navigator.canShare({ files: [imageFile] })) {
            data.files = [imageFile];
          }
          await navigator.share(data);
          return;
        }
      } catch (error) {
        if (error && error.name === "AbortError") return;
      }

      await copyFallback(button, shareText);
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
