// Herkese açık yanıtlardan Köy koordinatını siler. Koordinat yalnızca çerezi olan
// cihazlara giden /koy sayfasına sunucu tarafından yazılır; başka hiçbir çıktıda yer almaz.
// Bu dosya koordinat içermez: eşleştirme değerleri Worker secret'larından türetilir.
import { readKoyCoordinates } from "./koy-config.js";

const TEXT_TYPE = /json|svg|xml|text\/|javascript|html/i;
const COORDINATE_KEYS = new Set([
  "latitude", "longitude", "lat", "lon", "lng", "coordinate", "coordinates",
  "point", "surfacepoint", "upperpoint",
]);
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function decimalPlaces(value) {
  const parts = String(value).split(".");
  return parts.length > 1 ? parts[1].length : 0;
}

function tokensFor(value) {
  const tokens = new Set([String(value)]);
  for (let digits = 4; digits <= 10; digits += 1) tokens.add(value.toFixed(digits));
  const all = [...tokens];
  return [...all, ...all.map(token => token.replace(".", ","))];
}

export function createKoyRedactor(source) {
  const coordinates = readKoyCoordinates(source);
  if (!coordinates) return null;
  const { latitude, longitude } = coordinates;
  const tokens = [...tokensFor(latitude), ...tokensFor(longitude)].sort((a, b) => b.length - a.length);
  const degree = [latitude, longitude].map(value => value.toFixed(3));
  // Önceki sayıdan virgülle ayrılan değerler de (ör. [1,40.95…,39.00…]) eşleşmelidir.
  const body = "(?<![0-9.])(?:" + tokens.map(escapeRegExp).join("|") + ")(?![0-9])";
  const degreeBody = "(?<![0-9.])(?:" + degree.map(escapeRegExp).join("|") + ")(?=\\s?°)";
  const textPattern = new RegExp(body + "|" + degreeBody, "g");
  const testPattern = new RegExp(body + "|" + degreeBody);
  const anyToken = tokens.filter(token => token.length >= 7);
  const keyHint = /"(?:latitude|longitude|lat|lon|lng|coordinates?|point|surfacePoint|upperPoint)"/i;

  const isNear = (value, reference) => Math.abs(value - reference) < 6e-4 && decimalPlaces(value) >= 3;
  const isExact = (value, reference) => Math.abs(value - reference) < 1e-9;

  function redactString(text) {
    return text.replace(textPattern, "—");
  }

  function redactValue(value, parentKey = "") {
    if (typeof value === "number") {
      if (isExact(value, latitude) || isExact(value, longitude)) return null;
      if (COORDINATE_KEYS.has(parentKey) && (isNear(value, latitude) || isNear(value, longitude))) return null;
      return value;
    }
    if (typeof value === "string") return redactString(value);
    if (Array.isArray(value)) return value.map(item => redactValue(item, parentKey));
    if (value && typeof value === "object") {
      const out = {};
      for (const key of Object.keys(value)) out[key] = redactValue(value[key], key.toLowerCase());
      return out;
    }
    return value;
  }

  return {
    mightContain(text) {
      // Sınır kuralı uygulamayan, geniş ön süzgeç: kaçırmaktansa fazladan ayrıştırmak yeğdir.
      return anyToken.some(token => text.includes(token)) || testPattern.test(text) || keyHint.test(text);
    },
    redactText: redactString,
    redactJson(text) {
      try {
        return JSON.stringify(redactValue(JSON.parse(text)));
      } catch (_) {
        return redactString(text);
      }
    },
  };
}

export async function redactKoyResponse(response, source) {
  const redactor = createKoyRedactor(source);
  if (!redactor || !response || response.body === null) return response;
  const contentType = response.headers.get("content-type") || "";
  if (!TEXT_TYPE.test(contentType)) return response;

  const text = await response.text();
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  headers.delete("etag");
  let output = text;
  if (redactor.mightContain(text)) {
    output = /json/i.test(contentType) ? redactor.redactJson(text) : redactor.redactText(text);
  }
  return new Response(output, { status: response.status, statusText: response.statusText, headers });
}
