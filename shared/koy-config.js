// Köy konumu depoda tutulmaz. Koordinatlar Worker secret'ları KOY_LATITUDE ve
// KOY_LONGITUDE ile gelir (GitHub Actions'ta aynı adlı ortam değişkenleri).
// Bu dosya yalnızca okur ve doğrular; hiçbir koordinat içermez.

function parseCoordinate(raw, limit) {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const value = Number(text);
  return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}

export function readKoyCoordinates(source) {
  const latitude = parseCoordinate(source?.KOY_LATITUDE, 90);
  const longitude = parseCoordinate(source?.KOY_LONGITUDE, 180);
  return latitude === null || longitude === null ? null : { latitude, longitude };
}

// Verilen konum nesnelerinin latitude/longitude (ve varsa surfacePoint/upperPoint)
// alanlarını yerinde günceller. Secret yoksa false döner ve hiçbir şeyi değiştirmez.
export function applyKoyCoordinates(source, ...targets) {
  const coordinates = readKoyCoordinates(source);
  if (!coordinates) return false;
  for (const target of targets) {
    target.latitude = coordinates.latitude;
    target.longitude = coordinates.longitude;
    if (Array.isArray(target.surfacePoint)) target.surfacePoint = [coordinates.latitude, coordinates.longitude];
    if (Array.isArray(target.upperPoint)) target.upperPoint = [coordinates.latitude, coordinates.longitude];
  }
  return true;
}

export function koyNotConfiguredResponse() {
  return new Response(JSON.stringify({ ok: false, error: "koy_location_not_configured" }), {
    status: 503,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
