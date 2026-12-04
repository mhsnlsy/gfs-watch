import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = fs.readFileSync("site/weather-alerts-share.js", "utf8");

function createHarness({ nativeShare = true, clipboardFails = false, pathname = "/" } = {}) {
  const button = {
    id: "weather-alerts-share-button",
    style: { display: "inline-flex" },
    dataset: {},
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
  const clonedButton = { style: { display: "inline-flex" } };
  const blob = { type: "image/png" };
  class MockFile {
    constructor(parts, name, options) {
      this.parts = parts;
      this.name = name;
      this.type = options.type;
    }
  }
  const window = {
    location: { pathname, origin: "https://istanbulunhavasi.com" },
    devicePixelRatio: 2,
    scrollY: 120,
    prompt(title, value) { promptData = { title, value }; },
    html2canvas: async (node, options) => {
      captureArgs = { node, options };
      return { toBlob(callback) { callback(blob); } };
    }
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
  const sandbox = {
    window, navigator, document, URL, File: MockFile, console,
    setTimeout() {}
  };
  vm.runInNewContext(source, sandbox);
  window.initWeatherAlertsShare({
    buttonId: button.id,
    containerId: container.id,
    shareTitle: "İstanbul Havası · 7 günlük kar uyarısı",
    shareLabel: "İstanbul Havası · 7 günlük kar / sulu kar uyarısı",
    filename: "istanbul-havasi-7-gunluk-kar-uyarisi.png"
  });
  return {
    button, container, window, navigator,
    click: () => button.listeners.click(),
    get shareData() { return shareData; },
    get shareCalls() { return shareCalls; },
    get copiedText() { return copiedText; },
    get promptData() { return promptData; },
    get captureArgs() { return captureArgs; },
    clonedButton
  };
}

{
  const h = createHarness();
  await h.click();
  assert.equal(h.shareData.title, "İstanbul Havası · 7 günlük kar uyarısı");
  assert.equal(h.shareData.text, "https://istanbulunhavasi.com/#weather-alerts",
    "the public URL is explicitly placed in the outgoing message body");
  assert.equal(Object.prototype.hasOwnProperty.call(h.shareData, "url"), false,
    "native targets receive the URL in text, not only in ShareData.url");
  assert.equal(h.shareData.text.includes("/Users/"), false,
    "the outgoing message body never contains the local WebShare filesystem path");
  assert.equal(h.shareData.files.length, 1, "exactly one image is attached");
  assert.equal(h.shareData.files[0].name, "istanbul-havasi-7-gunluk-kar-uyarisi.png");
  assert.equal(h.shareCalls, 1, "one click produces one native share call");
  assert.equal(h.button.disabled, false, "button is restored after sharing");
  assert.equal(h.captureArgs.node, h.container, "the whole expanded alerts container is captured");
  assert.equal(h.captureArgs.options.scale, 2);
  assert.equal(h.captureArgs.options.backgroundColor, "#081827");
  assert.equal(h.captureArgs.options.width, 720);
  assert.equal(h.captureArgs.options.height, 1650);
  assert.equal(h.button.style.display, "inline-flex", "the on-page button is restored");
  const cloneContainer = { style: { backgroundColor: "", backgroundImage: "", color: "" } };
  const clone = {
    getElementById: id => id === h.button.id ? h.clonedButton
      : (id === h.container.id ? cloneContainer : null)
  };
  h.captureArgs.options.onclone(clone);
  assert.equal(cloneContainer.style.backgroundColor, "#081827", "the cloned card receives an opaque background");
  assert.equal(cloneContainer.style.backgroundImage, "none", "the captured card does not depend on page background images");
  assert.equal(cloneContainer.style.color, "#e8f1f6", "the cloned card uses a light text base");
  assert.equal(h.clonedButton.style.display, "none", "the captured image excludes the share button");
}

{
  const h = createHarness();
  const first = h.click();
  const second = h.click();
  await Promise.all([first, second]);
  assert.equal(h.shareCalls, 1, "rapid repeated clicks are locked to one share operation");
  assert.equal(h.shareData.files.length, 1, "repeated clicks do not duplicate the image");
}

{
  const h = createHarness({ nativeShare: false });
  await h.click();
  assert.match(h.copiedText, /#weather-alerts$/);
  assert.equal(h.button.textContent, "✓", "clipboard fallback confirms the copy");
}

{
  const h = createHarness({ nativeShare: false, clipboardFails: true, pathname: "/koy.html" });
  await h.click();
  assert.equal(h.promptData.title, "Paylaşım bağlantısı");
  assert.match(h.promptData.value, /https:\/\/istanbulunhavasi\.com\/koy\.html#weather-alerts$/);
}

console.log("Weather alerts sharing: image capture, native share, clipboard and prompt fallback passed.");
