// Live API gateway shared by the Cloudflare site and GitHub Pages.
// Keep API traffic on the dedicated Istanbul GFS Worker. The public
// istanbulunhavasi.com site is served by a separate static-assets Worker,
// so using window.location.origin for /api/* can produce HTTP 404s.
(() => {
  const cloudflareWeb = "https://gfs-watch-web.muhsin-ulusoy.workers.dev";
  window.GFS_WATCH_API_BASE = cloudflareWeb;
  window.ISTANBUL_GFS_API_BASE = cloudflareWeb;
})();
