import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = fs.readFileSync("site/weather-alerts-share.js", "utf8");

function createHarness({ nativeShare = true, clipboardFails = false, pathname = "/" } = {}) {
  const button = {
    id: "weather-alerts-share-button",
    style: { display: "inline-flex" },
    dataset: {},
    disabled: false,
    textContent: "↗ Paylaş",
    listeners: {},
    addEventListener(name, callback) { this.listeners[name] = callback; }
  };
  const container = {
    id: "weather-alerts", offsetWidth: 720, offsetHeight: 1650,
    style: { backgroundColor: "", backgroundImage: "", color: "" }
  };
  let shareData = null;
  let shareCalls = 0;
  let copiedText = null;
  let promptData = null;
  let captureArgs = null;
  let fileUploads = 0;
  class MockFile {
    constructor(parts, name, options) {
      this.parts = parts;
      this.name = name;
      this.type = options.type;
    }
  }
  const pngBlob = { type: "image/png", size: 1024 };
  const window = {
    location: { pathname, origin: "https://istanbulunhavasi.com" },
    devicePixelRatio: 2,
    scrollY: 120,
    prompt(title, value) { promptData = { title, value }; },
    html2canvas: async (node, options) => {
      captureArgs = { node, options };
      return { toBlob(callback) { callback(pngBlob); } };
    },
    fetch: async () => { fileUploads += 1; throw new Error("No upload endpoint should be used"); }
  };
  const navigator = {
    canShare(data) { return Boolean(data.files && data.files.length === 1); },
    clipboard: {
      async writeText(value) {
        if (clipboardFails) throw new Error("clipboard unavailable");
        copiedText = value;
      }
    }
  };
  if (nativeShare) navigator.share = async data => {
    shareCalls += 1;
    shareData = data;
  };
  const document = {
    getElementById(id) {
      if (id === button.id) return button;
      if (id === container.id) return container;
      return null;
    },
    createElement(tag) { assert.equal(tag, "script"); return {}; },
    head: { appendChild() { throw new Error("unexpected capture library download"); } }
  };
  vm.runInNewContext(source, { window, navigator, document, URL, File: MockFile, console, setTimeout() {} });
  window.initWeatherAlertsShare({
    buttonId: button.id,
    containerId: container.id,
    shareTitle: "İstanbul Havası · 7 günlük kar uyarısı",
    shareLabel: "İstanbul Havası · 7 günlük kar / sulu kar uyarısı",
    filename: "istanbul-havasi-7-gunluk-kar-uyarisi.png"
  });
  return {
    button, container, click: () => button.listeners.click(),
    get shareData() { return shareData; },
    get shareCalls() { return shareCalls; },
    get copiedText() { return copiedText; },
    get promptData() { return promptData; },
    get captureArgs() { return captureArgs; },
    get fileUploads() { return fileUploads; }
  };
}

{
  const h = createHarness();
  await h.click();
  assert.equal(h.shareData.title, "İstanbul Havası · 7 günlük kar uyarısı");
  assert.equal(h.shareData.text,
    "İstanbul Havası · 7 günlük kar / sulu kar uyarısı\nhttps://istanbulunhavasi.com/#weather-alerts");
  assert.equal(h.shareData.files.length, 1, "exactly one PNG image is attached");
  assert.equal(h.shareData.files[0].name, "istanbul-havasi-7-gunluk-kar-uyarisi.png");
  assert.equal(h.shareData.files[0].type, "image/png");
  assert.equal(h.shareData.files[0].parts[0].type, "image/png");
  assert.equal(h.shareCalls, 1);
  assert.equal(h.fileUploads, 0, "the image is not sent to the hosted /share route");
  assert.equal(h.button.disabled, false);
  assert.equal(h.captureArgs.node, h.container);
  assert.equal(h.captureArgs.options.backgroundColor, "#081827");
  const cloneContainer = { style: { backgroundColor: "", backgroundImage: "", color: "" } };
  const cloneButton = { style: { display: "inline-flex" } };
  h.captureArgs.options.onclone({
    getElementById: id => id === h.button.id ? cloneButton
      : id === h.container.id ? cloneContainer : null
  });
  assert.equal(cloneContainer.style.backgroundColor, "#081827");
  assert.equal(cloneContainer.style.backgroundImage, "none");
  assert.equal(cloneButton.style.display, "none");
}

{
  const h = createHarness();
  const first = h.click();
  const second = h.click();
  await Promise.all([first, second]);
  assert.equal(h.shareCalls, 1, "rapid clicks open one share menu");
  assert.equal(h.shareData.files.length, 1, "rapid clicks attach one PNG");
}

{
  const h = createHarness({ nativeShare: false });
  await h.click();
  assert.equal(h.copiedText,
    "İstanbul Havası · 7 günlük kar / sulu kar uyarısı\nhttps://istanbulunhavasi.com/#weather-alerts");
  assert.equal(h.button.textContent, "✓");
}

{
  const h = createHarness({ nativeShare: false, clipboardFails: true, pathname: "/koy" });
  await h.click();
  assert.equal(h.promptData.title, "Paylaşım bağlantısı");
  assert.equal(h.promptData.value,
    "İstanbul Havası · 7 günlük kar / sulu kar uyarısı\nhttps://istanbulunhavasi.com/koy#weather-alerts");
}

console.log("Weather alert sharing: exactly one PNG file plus direct #weather-alerts URL; no hosted share URL.");
