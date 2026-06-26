// VidDrop Popup JS v3 — jobs + manager tab
const SERVER = "http://127.0.0.1:7755";
const $ = id => document.getElementById(id);

function setShow(id, on) {
  const el = $(id); if (!el) return;
  on ? el.classList.add("show") : el.classList.remove("show");
}
function setError(id, msg) {
  const el = $(id); if (!el) return;
  el.textContent = msg; el.classList.add("show");
}
function clearMsg(...ids) { ids.forEach(id => { const e=$(id); if(e) e.classList.remove("show"); }); }

function streamType(url) {
  if (/\.m3u8/i.test(url)) return "m3u8";
  if (/\.mp4/i.test(url))  return "mp4";
  if (/\.webm/i.test(url)) return "webm";
  if (/\.mkv/i.test(url))  return "mkv";
  return "other";
}
function shortUrl(url) {
  try {
    const u = new URL(url);
    const p = u.pathname.length > 45 ? u.pathname.slice(0,45)+"…" : u.pathname;
    return u.hostname + p;
  } catch { return url.slice(0,55); }
}

// ── Open manager tab ──────────────────────────────────────
async function openManager() {
  const managerUrl = chrome.runtime.getURL("manager.html");
  const tabs = await chrome.tabs.query({ url: managerUrl });
  if (tabs.length > 0) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url: managerUrl });
  }
}

// ── Tab switching ─────────────────────────────────────────
function switchTab(name) {
  document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
  $("tab"   + name[0].toUpperCase() + name.slice(1))?.classList.add("active");
  $("panel" + name[0].toUpperCase() + name.slice(1))?.classList.add("active");
}
$("tabStreams").addEventListener("click", () => switchTab("streams"));
$("tabYtdlp").addEventListener("click",  () => switchTab("ytdlp"));

// ── Server check ──────────────────────────────────────────
async function checkServer() {
  try {
    const r = await fetch(`${SERVER}/ping`, { signal: AbortSignal.timeout(2000) });
    if (r.ok) {
      $("serverBadge").textContent = "Server ✓";
      $("serverBadge").className = "server-badge ok";
      setShow("serverDown", false);
      $("mainUI").style.display = "block";
      return true;
    }
  } catch {}
  $("serverBadge").textContent = "Offline";
  $("serverBadge").className = "server-badge error";
  setShow("serverDown", true);
  $("mainUI").style.display = "none";
  return false;
}

// ── Streams panel ─────────────────────────────────────────
let selectedStreamUrl = null;
let currentTabId      = null;
let currentTabUrl     = null;

async function loadStreams() {
  if (!currentTabId) return;
  clearMsg("streamError", "streamSuccess");
  selectedStreamUrl = null;
  $("streamDownloadBtn").style.display = "none";
  $("selectedStreamUrl").textContent = "";

  let urls = [];
  try {
    const r = await chrome.tabs.sendMessage(currentTabId, { type: "GET_CAPTURED_URLS" });
    urls = r?.urls || [];
  } catch {}
  try {
    const r2 = await chrome.runtime.sendMessage({ type: "GET_TAB_URLS", tabId: currentTabId });
    const extra = r2?.urls || [];
    const seen = new Set(urls.map(u => u.url));
    extra.forEach(u => { if (!seen.has(u.url)) urls.push(u); });
  } catch {}

  urls.sort((a,b) => (b.score||50)-(a.score||50) || (b.count||1)-(a.count||1) || (b.ts||0)-(a.ts||0));
  $("streamCount").textContent = urls.length > 0 ? `(${urls.length})` : "";

  const list = $("streamList");
  if (!urls.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="icon">🎬</div>
        <p>No streams detected yet.<br>
          <strong style="color:#c0c0d0">Play the video first</strong>, then click ↻ Refresh.</p>
        <p class="hint">VidDrop watches network requests automatically.</p>
      </div>`;
    return;
  }

  list.innerHTML = "";
  urls.forEach(item => {
    const type = streamType(item.url);
    const div = document.createElement("div");
    div.className = "stream-item";
    div.dataset.url = item.url;
    div.innerHTML = `
      <span class="stream-type ${type}">${type.toUpperCase()}</span>
      <div class="stream-url">${shortUrl(item.url)}</div>
      <div class="stream-source">via ${item.source||"network"} · seen ${item.count||1}×</div>`;
    div.addEventListener("click", () => {
      document.querySelectorAll(".stream-item").forEach(e => e.classList.remove("selected"));
      div.classList.add("selected");
      selectedStreamUrl = item.url;
      $("selectedStreamUrl").textContent = shortUrl(item.url);
      $("streamDownloadBtn").style.display = "block";
      $("streamDownloadBtn").textContent = "⬇  Download Stream";
      $("streamDownloadBtn").disabled = false;
      clearMsg("streamError", "streamSuccess");
    });
    list.appendChild(div);
  });

  // Auto-select best: direct mp4 first, then m3u8
  const best = urls.find(u => /\.mp4/i.test(u.url) && (u.score||0) >= 90)
    || urls.find(u => /master\.m3u8/i.test(u.url))
    || urls.find(u => /\.m3u8/i.test(u.url))
    || urls[0];
  if (best) {
    list.querySelector(`[data-url="${CSS.escape(best.url)}"]`)?.click();
  }
}

$("refreshBtn").addEventListener("click", loadStreams);

$("streamDownloadBtn").addEventListener("click", async () => {
  if (!selectedStreamUrl) return;
  clearMsg("streamError", "streamSuccess");
  $("streamDownloadBtn").disabled = true;
  $("streamDownloadBtn").textContent = "⏳  Starting…";

  try {
    const res = await fetch(`${SERVER}/start-download-stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: selectedStreamUrl, referer: currentTabUrl || "", label: shortUrl(selectedStreamUrl) }),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json();

    if (!res.ok) {
      setError("streamError", data.detail || "Failed to start download.");
      $("streamDownloadBtn").disabled = false;
      $("streamDownloadBtn").textContent = "⬇  Download Stream";
    } else {
      // Open manager tab
      await openManager();
      $("streamDownloadBtn").textContent = "✅  Started! See manager tab";
    }
  } catch {
    setError("streamError", "Could not reach server.");
    $("streamDownloadBtn").disabled = false;
    $("streamDownloadBtn").textContent = "⬇  Download Stream";
  }
});

// ── yt-dlp panel ─────────────────────────────────────────
let selectedFormatId = null;
let fetchedData      = null;
let isAudioOnly      = false;

$("fetchBtn").addEventListener("click", fetchFormats);
$("urlInput").addEventListener("keydown", e => { if (e.key === "Enter") fetchFormats(); });
$("audioOnly").addEventListener("change", onAudioToggle);
$("dlBtn").addEventListener("click", downloadYtdlp);

async function fetchFormats() {
  const url = $("urlInput").value.trim();
  if (!url) return;
  clearMsg("ytdlpError","ytdlpSuccess");
  $("videoCard").classList.remove("show");
  $("videoFormatsSection").classList.remove("show");
  $("audioFormatsSection").classList.remove("show");
  $("dlBtn").style.display = "none";
  $("audioToggleRow").style.display = "none";
  selectedFormatId = null; fetchedData = null;
  $("ytdlpLoadingMsg").textContent = "Fetching formats… (10–20s)";
  setShow("ytdlpLoading", true);
  $("fetchBtn").disabled = true;

  try {
    const res = await fetch(`${SERVER}/formats`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({url}), signal: AbortSignal.timeout(40000)
    });
    const data = await res.json();
    setShow("ytdlpLoading", false);
    if (!res.ok) return setError("ytdlpError", "Site not supported by yt-dlp. Use Detected Streams tab.");
    fetchedData = data;
    renderYtdlpResults(data);
  } catch {
    setShow("ytdlpLoading", false);
    setError("ytdlpError", "Timed out. Use Detected Streams tab.");
  } finally { $("fetchBtn").disabled = false; }
}

function renderYtdlpResults(data) {
  $("videoThumb").src = data.thumbnail || "";
  $("videoThumb").style.display = data.thumbnail ? "block" : "none";
  $("videoTitle").textContent = data.title || "Untitled";
  $("videoSub").textContent = [data.uploader, data.duration].filter(Boolean).join(" · ");
  $("videoCard").classList.add("show");
  $("audioToggleRow").style.display = "flex";
  if (data.video_formats?.length) {
    renderChips($("videoGrid"), data.video_formats, "video");
    $("videoFormatsSection").classList.add("show");
    selectChip(data.video_formats[0].format_id, "video");
  }
  if (data.audio_formats?.length) {
    renderChips($("audioGrid"), data.audio_formats, "audio");
    $("audioFormatsSection").classList.add("show");
  }
  $("dlBtn").style.display = "block";
}

function renderChips(grid, formats, type) {
  grid.innerHTML = "";
  formats.forEach(f => {
    const c = document.createElement("div");
    c.className = "chip"; c.dataset.id = f.format_id; c.dataset.type = type;
    c.innerHTML = `<span>${f.label}</span>${f.size?`<span class="chip-sub">${f.size}</span>`:""}`;
    c.addEventListener("click", () => selectChip(f.format_id, type));
    grid.appendChild(c);
  });
}
function selectChip(fid, type) {
  document.querySelectorAll(`.chip[data-type="${type}"]`).forEach(c=>c.classList.remove("sel"));
  document.querySelector(`.chip[data-id="${fid}"]`)?.classList.add("sel");
  if (!isAudioOnly) selectedFormatId = fid;
}
function onAudioToggle() {
  isAudioOnly = $("audioOnly").checked;
  if (isAudioOnly) {
    $("videoFormatsSection").classList.remove("show");
    if (fetchedData?.audio_formats?.[0]) selectChip(fetchedData.audio_formats[0].format_id,"audio");
    $("dlBtn").textContent = "⬇  Download MP3";
  } else {
    if (fetchedData?.video_formats?.length) {
      $("videoFormatsSection").classList.add("show");
      selectChip(fetchedData.video_formats[0].format_id,"video");
    }
    $("dlBtn").textContent = "⬇  Download";
  }
}

async function downloadYtdlp() {
  const url = $("urlInput").value.trim();
  clearMsg("ytdlpError","ytdlpSuccess");
  $("dlBtn").disabled = true;
  $("dlBtn").textContent = "⏳  Starting…";

  try {
    const res = await fetch(`${SERVER}/start-download`, {
      method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ url, format_id: selectedFormatId||"best", audio_only: isAudioOnly }),
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json();
    if (!res.ok) {
      setError("ytdlpError", data.detail||"Failed to start download.");
      $("dlBtn").disabled = false; $("dlBtn").textContent = "⬇  Download";
    } else {
      await openManager();
      $("dlBtn").textContent = "✅  Started! See manager tab";
    }
  } catch {
    setError("ytdlpError","Could not reach server.");
    $("dlBtn").disabled = false; $("dlBtn").textContent = "⬇  Download";
  }
}

// ── Init ──────────────────────────────────────────────────
(async () => {
  const ok = await checkServer();
  if (!ok) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) { currentTabId = tab.id; currentTabUrl = tab.url; $("urlInput").value = tab.url||""; }
  await loadStreams();
})();
