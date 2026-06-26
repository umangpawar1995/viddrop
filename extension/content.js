// content.js — injects interceptor and relays URLs to background

(function () {
  // Inject interceptor into real page context (not sandboxed extension context)
  const script = document.createElement("script");
  script.src = chrome.runtime.getURL("interceptor.js");
  script.onload = () => script.remove();
  (document.head || document.documentElement).appendChild(script);

  const captured = new Map(); // url → { source, ts, count }

  function toAbsolute(url) {
    if (!url || typeof url !== "string") return null;
    try { return new URL(url, location.href).href; } catch { return null; }
  }

  // Receive from interceptor
  window.addEventListener("__viddrop_url__", (e) => {
    const { url, source, ts, score } = e.detail;
    const abs = toAbsolute(url);
    if (!abs) return;

    if (captured.has(abs)) {
      captured.get(abs).count++;
      captured.get(abs).ts = ts;
    } else {
      captured.set(abs, { source, ts, count: 1, score: score || 50 });
      // Tell background immediately (for badge count)
      chrome.runtime.sendMessage({ type: "VIDEO_URL_CAPTURED", url: abs, source, ts, score: score || 50 });
    }
  });

  // Respond to popup
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.type === "GET_CAPTURED_URLS") {
      const list = Array.from(captured.entries())
        .map(([url, meta]) => ({ url, ...meta }))
        .sort((a, b) => b.count - a.count || b.ts - a.ts); // most-seen first
      reply({ urls: list });
      return true;
    }
    if (msg.type === "CLEAR_CAPTURED_URLS") {
      captured.clear();
      reply({ ok: true });
      return true;
    }
  });

  // Sniff already-present video elements
  function sniffExisting() {
    document.querySelectorAll("video, video source").forEach((el) => {
      const src = el.src || el.currentSrc || "";
      if (src && src.startsWith("http")) {
        const abs = toAbsolute(src);
        if (abs && !captured.has(abs)) {
          captured.set(abs, { source: "video_element", ts: Date.now(), count: 1 });
          chrome.runtime.sendMessage({ type: "VIDEO_URL_CAPTURED", url: abs, source: "video_element", ts: Date.now() });
        }
      }
    });
  }

  sniffExisting();
  setTimeout(sniffExisting, 2000);
  setTimeout(sniffExisting, 5000);
})();
