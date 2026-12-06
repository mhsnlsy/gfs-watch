// İzin verilen site kaynakları (CORS ve abonelik kaydı). ALLOWED_ORIGIN virgülle ayrılmış liste olabilir.
export const DEFAULT_ORIGINS = [
  "https://gfs-watch-web.muhsin-ulusoy.workers.dev",
  "https://istanbulunhavasi.com",
  "https://www.istanbulunhavasi.com",
];

export function allowedOrigins(env) {
  const configured = String((env && env.ALLOWED_ORIGIN) || "")
    .split(",").map(item => item.trim().replace(/\/$/, "")).filter(item => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(item));
  return configured.length ? [...new Set([...configured, ...DEFAULT_ORIGINS])] : DEFAULT_ORIGINS;
}

export function isAllowedOrigin(origin, env) {
  return typeof origin === "string" && allowedOrigins(env).includes(origin);
}
