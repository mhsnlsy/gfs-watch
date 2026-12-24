import { Resvg } from "@cf-wasm/resvg";

const TELEGRAM_IMAGE_WIDTH = 2048;
const TELEGRAM_IMAGE_HEIGHT = 1490;
const TELEGRAM_FONT_KEY = "assets/fonts/Inter-Variable.ttf";
const TELEGRAM_FONT_URL = "https://raw.githubusercontent.com/google/fonts/main/ofl/inter/Inter%5Bopsz%2Cwght%5D.ttf";

let fontBytesPromise = null;

function isTrueTypeFont(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 100000) return false;
  const signature = String.fromCharCode(...bytes.slice(0, 4));
  return signature === "\u0000\u0001\u0000\u0000" || signature === "OTTO";
}

/** Load and persist the OFL-licensed Inter font so Workerd has deterministic glyph coverage. */
export async function loadIstanbulTelegramFont(archive) {
  if (fontBytesPromise) return fontBytesPromise;
  fontBytesPromise = (async () => {
    if (archive?.get) {
      try {
        const object = await archive.get(TELEGRAM_FONT_KEY);
        if (object) {
          const cached = new Uint8Array(await object.arrayBuffer());
          if (isTrueTypeFont(cached)) return cached;
        }
      } catch (_) {
        // Cache miss or temporary R2 failure: fetch the font once and refill cache.
      }
    }

    const response = await fetch(TELEGRAM_FONT_URL, {
      headers: { "User-Agent": "Istanbul-Havasi-Telegram-Renderer/1.0" },
      signal: AbortSignal.timeout(20000),
    });
    if (!response.ok) throw new Error("Telegram Inter font download failed: HTTP " + response.status);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!isTrueTypeFont(bytes)) throw new Error("Telegram Inter font payload is not a valid TTF/OTF file");

    if (archive?.put) {
      try {
        await archive.put(TELEGRAM_FONT_KEY, bytes, {
          httpMetadata: {
            contentType: "font/ttf",
            cacheControl: "public, max-age=31536000, immutable",
          },
        });
      } catch (error) {
        console.warn("Telegram font R2 cache write failed:", String(error?.message || error));
      }
    }
    return bytes;
  })();

  try {
    return await fontBytesPromise;
  } catch (error) {
    fontBytesPromise = null;
    throw error;
  }
}

/**
 * Rasterize the exact same 1152x838 SVG used by the homepage:
 * same viewBox, title band, two-column/two-row chart grid, axes, legends and footer.
 * Only the raster output resolution and font source differ.
 */
export async function renderIstanbulPhotoPng(svg, fontBytes) {
  return renderSvgPhotoPng(svg, fontBytes, TELEGRAM_IMAGE_WIDTH, TELEGRAM_IMAGE_HEIGHT, ["Son GFS raporu","Sıcaklık","850 hPa sıcaklık","Yağış","10 m rüzgâr hızı","MeteoPT GFS"], "0 0 1152 838");
}

export async function renderIstanbulBriefingPhotoPng(svg, fontBytes) {
  return renderSvgPhotoPng(svg, fontBytes, 2160, 3840, ["İstanbul Havası","5 günlük özet","YAĞIŞ SAATLERİ","5 GÜNLÜK SICAKLIK"], "0 0 1080 1920");
}

async function renderSvgPhotoPng(svg, fontBytes, targetWidth, targetHeight, required, expectedViewBox) {
  if (typeof svg !== "string" || !svg.includes("<svg")) {
    throw new Error("Cannot rasterize an invalid Istanbul GFS SVG report");
  }
  if (!isTrueTypeFont(fontBytes)) {
    throw new Error("A valid embedded font is required for Telegram report rendering");
  }

  const opening = svg.match(/<svg\b[^>]*>/i);
  if (!opening || !new RegExp('viewBox="' + expectedViewBox.replace(/ /g, "\\s+") + '"', "i").test(opening[0])) {
    throw new Error("Telegram SVG has an unexpected viewBox; expected " + expectedViewBox);
  }
  const svgTextForValidation = svg.replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ").toLocaleUpperCase("tr-TR");
  for (const requiredText of required) {
    const normalizedRequired = String(requiredText).toLocaleUpperCase("tr-TR");
    if (!svgTextForValidation.includes(normalizedRequired)) {
      throw new Error("Telegram report SVG is missing required content: " + requiredText);
    }
  }

  // Keep the SVG's entire original composition. Explicitly load Inter because
  // Cloudflare Workers do not provide the same system fonts as a desktop browser.
  const photoSvg = svg.replace(/font-family="[^"]*"/gi, 'font-family="Inter, sans-serif"');

  let renderer;
  let rendered;
  try {
    renderer = await Resvg.async(photoSvg, {
      fitTo: { mode: "width", value: targetWidth },
      background: "#0a1b29",
      textRendering: 1,
      languages: ["tr", "en"],
      font: {
        fontBuffers: [fontBytes],
        defaultFontFamily: "Inter",
        sansSerifFamily: "Inter",
        loadSystemFonts: false,
      },
    });
    rendered = renderer.render();

    if (rendered.width !== targetWidth || rendered.height !== targetHeight) {
      throw new Error("Telegram image dimensions differ from the homepage 2x2 layout: " +
        rendered.width + "x" + rendered.height);
    }

    const pixels = rendered.pixels;
    let brightHeaderPixels = 0;
    const left = Math.floor(rendered.width * 0.04);
    const right = Math.floor(rendered.width * 0.96);
    const top = Math.floor(rendered.height * 0.03);
    const bottom = Math.floor(rendered.height * 0.30);
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const offset = (y * rendered.width + x) * 4;
        if (pixels[offset + 3] > 180 &&
            pixels[offset] > 190 &&
            pixels[offset + 1] > 190 &&
            pixels[offset + 2] > 190) {
          brightHeaderPixels += 1;
        }
      }
    }
    if (brightHeaderPixels < 450) {
      throw new Error("Telegram PNG is missing rendered header/legend text; refusing chart-only delivery");
    }

    const png = rendered.asPng();
    if (!(png instanceof Uint8Array) || png.length < 1024 ||
        png[0] !== 0x89 || png[1] !== 0x50 || png[2] !== 0x4e || png[3] !== 0x47) {
      throw new Error("Resvg did not produce a valid PNG image");
    }
    return new Uint8Array(png);
  } finally {
    rendered?.free();
    renderer?.free();
  }
}

const xml = value => String(value).replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

/** 1200x630 link-preview card. `reading` is null when there is no fresh measurement: the card then shows only the site name. */
export function shareCardSvg(reading) {
  const text = (x, y, size, weight, fill, value, anchor = "start") =>
    `<text x="${x}" y="${y}" font-family="Inter" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${xml(value)}</text>`;
  const body = reading
    ? text(76, 400, 230, 700, "#ffffff", reading.temperature) +
      text(84, 502, 38, 500, "#c8f2ec", reading.details) +
      text(84, 564, 30, 400, "#9bb1bf", reading.measured)
    : text(80, 350, 62, 700, "#ffffff", "Canlı ölçüm ve tahmin") +
      text(80, 420, 36, 400, "#9bb1bf", "Yağış saatleri · 5 günlük sıcaklık · model tabloları");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b4f61"/><stop offset="1" stop-color="#0a1b29"/></linearGradient></defs>` +
    `<rect width="1200" height="630" fill="url(#g)"/>` +
    text(80, 112, 46, 700, "#ffffff", "İstanbul Havası") +
    text(1120, 112, 30, 500, "#9bb1bf", "istanbulunhavasi.com", "end") + body + `</svg>`;
}

export function shareCardReading(station, nowMs = Date.now()) {
  const pick = (...values) => values.find(value => typeof value === "number" && Number.isFinite(value));
  const observed = Date.parse(station?.observed_at_utc || "");
  const temperature = pick(station?.temperature_2m_c, station?.temperature_c);
  if (temperature === undefined || !(nowMs - observed <= 90 * 60000)) return null;
  const one = value => value.toFixed(1).replace("-", "−").replace(".", ",");
  const wind = pick(station.wind_speed_10m_kmh, station.wind_speed_kmh);
  const humidity = pick(station.humidity_percent);
  const when = new Intl.DateTimeFormat("tr-TR", {
    timeZone: "Europe/Istanbul", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(observed));
  return {
    temperature: one(temperature) + "°",
    details: [humidity === undefined ? "" : "Nem %" + Math.round(humidity), wind === undefined ? "" : "Rüzgâr " + one(wind) + " km/sa"].filter(Boolean).join(" · "),
    measured: "MGM Eyüpsultan · " + when + " ölçümü",
  };
}

export async function renderShareCardPng(reading, fontBytes) {
  let renderer, rendered;
  try {
    renderer = await Resvg.async(shareCardSvg(reading), {
      fitTo: { mode: "width", value: 1200 },
      font: { fontBuffers: [fontBytes], defaultFontFamily: "Inter", sansSerifFamily: "Inter", loadSystemFonts: false },
    });
    rendered = renderer.render();
    return new Uint8Array(rendered.asPng());
  } finally {
    rendered?.free();
    renderer?.free();
  }
}
