/*
 * coi-serviceworker.js: makes the Kill Your Neighbor page "cross-origin isolated"
 * so the game's Web Worker can pause on input() (needs SharedArrayBuffer).
 *
 * The portfolio is served by a plain static file server that can't set
 * Cross-Origin-Opener-Policy / Cross-Origin-Embedder-Policy headers, so this
 * service worker adds them. It only touches the game page and its worker
 * files; every other page on the site passes straight through untouched.
 *
 * Loaded two ways: as a <script> on the page (registers itself, then reloads
 * once so the page is served with the headers) and as the service worker.
 */
if (typeof window === "undefined") {
  // ---- running as the service worker ----
  self.addEventListener("install", () => self.skipWaiting());
  self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

  self.addEventListener("fetch", (e) => {
    const req = e.request;
    if (req.cache === "only-if-cached" && req.mode !== "same-origin") return;

    const url = new URL(req.url);
    const mine = url.origin === self.location.origin &&
      (url.pathname.endsWith("kill-your-neighbor.html") || url.pathname.includes("/kyn/"));
    if (!mine) return; // not ours: let the browser handle it normally

    e.respondWith(
      fetch(req).then((res) => {
        if (res.status === 0) return res; // opaque response, can't modify
        const headers = new Headers(res.headers);
        // "credentialless" lets the page still load CDN scripts/styles without
        // them having to opt in via CORP headers.
        headers.set("Cross-Origin-Embedder-Policy", "credentialless");
        headers.set("Cross-Origin-Opener-Policy", "same-origin");
        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      })
    );
  });
} else {
  // ---- running as a page script ----
  (() => {
    if (window.crossOriginIsolated) return; // already good
    if (!("serviceWorker" in navigator)) return; // page shows a fallback message
    // Guard against a reload loop if isolation doesn't take effect.
    if (sessionStorage.getItem("kyn-coi-reloaded")) return;
    navigator.serviceWorker
      .register(document.currentScript.src)
      .then((reg) => {
        const reload = () => {
          sessionStorage.setItem("kyn-coi-reloaded", "1");
          window.location.reload();
        };
        if (reg.active && !navigator.serviceWorker.controller) {
          reload();
        } else {
          reg.addEventListener("updatefound", () => {
            const w = reg.installing;
            w && w.addEventListener("statechange", () => {
              if (w.state === "activated") reload();
            });
          });
        }
      })
      .catch((err) => console.error("coi service worker failed:", err));
  })();
}
