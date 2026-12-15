// Only the silent Windows launcher needs a lease. One per top-level tab.
if (window === window.top && location.hostname === "127.0.0.1" && !navigator.userAgent.includes("Electron/")) {
  const ping = () => fetch("/index.html", { method: "HEAD", cache: "no-store" });
  ping().then(response => {
    if (response.headers.has("X-Fairy-Session")) {
      setInterval(() => ping().catch(() => {}), 45000);
    }
  }).catch(() => {});
}
