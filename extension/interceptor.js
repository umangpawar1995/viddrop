// interceptor.js — runs in PAGE context
// Captures master stream URLs AND direct video CDN links

(function () {
  if (window.__viddropHooked) return;
  window.__viddropHooked = true;

  const KEEP_PATTERNS = [
    /master\.m3u8/i,
    /index\.m3u8/i,
    /playlist\.m3u8/i,
    /manifest\.m3u8/i,
    /\.m3u8(\?|$)/i,
    /\.mp4(\?[^/]*)?$/i,
    /\.mkv(\?[^/]*)?$/i,
    /\.webm(\?[^/]*)?$/i,
    // Common video CDN patterns
    /bcdn\./i,
    /hakunaymatata\.com/i,
    /\/resource\//i,
    /\/video\//i,
    /\/stream\//i,
    /\/cdn\//i,
    /filemoon/i,
    /vidlink/i,
    /streamtape/i,
    /mixdrop/i,
  ];

  const SKIP_PATTERNS = [
    /\/seg-\d/i,
    /\/chunk-\d/i,
    /\d+\.ts(\?|$)/i,
    /\/\d+\/\d+\//,
    /analytics/i,
    /tracking/i,
    /pixel/i,
    /beacon/i,
    /\.gif(\?|$)/i,
    /favicon/i,
    /thumbnail/i,
    /poster/i,
    /preview\.mp4/i,
    /\/ads\//i,
    /googlevideo.*&sq=\d/i,
    // Skip tiny files
    /\.css(\?|$)/i,
    /\.js(\?|$)/i,
    /\.woff/i,
    /\.png(\?|$)/i,
    /\.jpg(\?|$)/i,
    /\.svg(\?|$)/i,
  ];

  // Priority scoring — higher = show first in popup
  function scorUrl(url) {
    if (/bcdn\.|hakunaymatata\.com/i.test(url)) return 100; // direct CDN mp4
    if (/\.mp4(\?|$)/i.test(url)) return 90;
    if (/master\.m3u8/i.test(url)) return 80;
    if (/\.m3u8/i.test(url)) return 70;
    if (/\.mkv|\.webm/i.test(url)) return 60;
    return 50;
  }

  function isWantedUrl(url) {
    if (!url || typeof url !== "string" || url.length < 10) return false;
    if (!url.startsWith("http")) return false;
    for (const skip of SKIP_PATTERNS) {
      if (skip.test(url)) return false;
    }
    for (const keep of KEEP_PATTERNS) {
      if (keep.test(url)) return true;
    }
    return false;
  }

  function sendToExtension(url, source) {
    window.dispatchEvent(new CustomEvent("__viddrop_url__", {
      detail: { url, source, ts: Date.now(), score: scorUrl(url) }
    }));
  }

  // Hook fetch
  const _fetch = window.fetch;
  window.fetch = function (...args) {
    const url = typeof args[0] === "string" ? args[0] : (args[0]?.url || "");
    if (isWantedUrl(url)) sendToExtension(url, "fetch");
    return _fetch.apply(this, args);
  };

  // Hook XHR
  const _open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (isWantedUrl(url)) sendToExtension(String(url), "xhr");
    return _open.call(this, method, url, ...rest);
  };

  // Hook video src setter
  const _srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "src");
  if (_srcDesc) {
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      set(val) {
        if (isWantedUrl(val)) sendToExtension(val, "video_src");
        _srcDesc.set.call(this, val);
      },
      get() { return _srcDesc.get.call(this); }
    });
  }

  // Also watch for video elements being added to DOM
  const observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.tagName === "VIDEO" || node.tagName === "SOURCE") {
          const src = node.src || node.currentSrc || "";
          if (isWantedUrl(src)) sendToExtension(src, "dom_video");
        }
        node.querySelectorAll?.("video, source").forEach(el => {
          const src = el.src || el.currentSrc || "";
          if (isWantedUrl(src)) sendToExtension(src, "dom_child");
        });
      }
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

})();
