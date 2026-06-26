// VidDrop Background Service Worker v3
// Acts as proxy for manager.html → server calls (bypasses Chrome private network block)

const SERVER = "http://127.0.0.1:7755";

// ── Context menu ──────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "viddrop-link",
    title: "Download with VidDrop",
    contexts: ["link", "video"]
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "viddrop-link") {
    const url = info.linkUrl || info.srcUrl || tab.url;
    chrome.storage.session.set({ pendingUrl: url });
    chrome.action.openPopup();
  }
});

// ── Captured URLs per tab ─────────────────────────────────
const tabUrls = new Map();

chrome.runtime.onMessage.addListener((msg, sender, reply) => {

  // Content script sends captured video URLs
  if (msg.type === "VIDEO_URL_CAPTURED" && sender.tab?.id) {
    const tabId = sender.tab.id;
    if (!tabUrls.has(tabId)) tabUrls.set(tabId, new Map());
    const existing = tabUrls.get(tabId).get(msg.url) || { count:0, ts:0, source:msg.source };
    existing.count++;
    existing.ts = msg.ts;
    tabUrls.get(tabId).set(msg.url, existing);
    const count = tabUrls.get(tabId).size;
    chrome.action.setBadgeText({ text: count > 0 ? String(count) : "", tabId });
    chrome.action.setBadgeBackgroundColor({ color: "#a855f7", tabId });
  }

  // Popup asks for captured URLs for a tab
  if (msg.type === "GET_TAB_URLS") {
    const map = tabUrls.get(msg.tabId);
    const list = map
      ? Array.from(map.entries()).map(([url, meta]) => ({ url, ...meta }))
          .sort((a,b) => (b.count||1)-(a.count||1) || (b.ts||0)-(a.ts||0))
      : [];
    reply({ urls: list });
    return true;
  }

  // ── PROXY: manager.html routes all server calls through here ──
  if (msg.type === "PROXY_REQUEST") {
    const url = SERVER + (msg.path || "/jobs");
    const opts = msg.method === "POST"
      ? { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify(msg.body||{}) }
      : { method:"GET" };

    fetch(url, opts)
      .then(async r => {
        const data = await r.json();
        reply({ ok: r.ok, status: r.status, data });
      })
      .catch(err => reply({ ok: false, error: err.message }));
    return true; // async
  }

  // Popup pings server
  if (msg.type === "CHECK_SERVER") {
    fetch(`${SERVER}/ping`, { signal: AbortSignal.timeout(2000) })
      .then(r => reply({ ok: r.ok, server: SERVER }))
      .catch(() => reply({ ok: false }));
    return true;
  }

});

// Clean up on tab close/navigate
chrome.tabs.onRemoved.addListener(tabId => tabUrls.delete(tabId));
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" && info.url) tabUrls.delete(tabId);
});
