const SERVER = "http://127.0.0.1:7755";

function pct(p) { return Math.min(100, Math.max(0, Number(p) || 0)); }

async function apiCall(path, method = "GET", body = null) {
  // Try direct fetch first
  try {
    const opts = { method, signal: AbortSignal.timeout(5000) };
    if (body) { opts.headers = {"Content-Type":"application/json"}; opts.body = JSON.stringify(body); }
    const r = await fetch(SERVER + path, opts);
    return { ok: r.ok, data: await r.json() };
  } catch {}

  // Fall back to background proxy
  try {
    const response = await chrome.runtime.sendMessage({
      type: "PROXY_REQUEST", path, method: method, body
    });
    return response || { ok: false };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function stopJob(jid) {
  const r = await apiCall(`/job/${jid}/stop`, "POST");
  if (!r.ok) alert("Could not stop download: " + (r.data?.detail || "unknown error"));
}

async function deleteJob(jid) {
  const r = await apiCall(`/job/${jid}`, "DELETE");
  if (!r.ok) alert("Could not remove: " + (r.data?.detail || "unknown error"));
}

function formatSize(s) {
  if (!s) return "";
  return s.replace("GiB","GB").replace("MiB","MB").replace("KiB","KB");
}

function renderJobs(jobs) {
  const root = document.getElementById("root");
  if (!jobs || !jobs.length) {
    root.innerHTML = `
      <div class="empty">
        <div class="icon">📭</div>
        <h2>No downloads yet</h2>
        <p>Start a download from the VidDrop extension.<br>Progress will appear here in real time.</p>
      </div>`;
    return;
  }

  const order = { downloading:0, queued:1, paused:2, done:3, error:4, stopped:5 };
  jobs.sort((a,b) => (order[a.status]||9) - (order[b.status]||9));

  root.innerHTML = `<div class="jobs">${jobs.map(job => {
    const p = pct(job.percent);
    const barClass = job.status==="done" ? "done" : job.status==="error"||job.status==="stopped" ? "error" : "";
    const total = formatSize(job.total_size);

    let metaHTML = "";
    if (job.status === "downloading") {
      metaHTML = `
        <span class="pct">${p.toFixed(1)}%</span>
        ${total ? `<span class="total-size">of ${total}</span>` : ""}
        ${job.speed ? `<span class="speed">⚡ ${job.speed}</span>` : ""}
        ${job.eta   ? `<span class="eta">⏱ ETA ${job.eta}</span>`  : ""}`;
    } else if (job.status === "done") {
      metaHTML = `<span class="done-text">✅ ${job.filename || "Downloaded"}</span>`;
    } else if (job.status === "stopped") {
      metaHTML = `<span class="stopped-text">⏹ Stopped at ${p.toFixed(1)}%${total ? ` of ${total}` : ""}</span>`;
    } else if (job.status === "error") {
      metaHTML = `<span class="err-text">❌ ${job.error || "Download failed"}</span>`;
    } else {
      metaHTML = `<span class="queued-text">⏳ Queued…</span>`;
    }

    const canStop   = job.status === "downloading" || job.status === "queued";
    const canDelete = job.status === "done" || job.status === "error" || job.status === "stopped";

    const actionBtn = canStop
      ? `<button class="action-btn stop-btn" data-jid="${job.id}">⏹ Stop</button>`
      : canDelete
      ? `<button class="action-btn del-btn" data-jid="${job.id}">✕ Remove</button>`
      : "";

    return `
      <div class="job-card ${job.status}" id="job-${job.id}">
        <div class="job-top">
          <div class="job-info">
            <div class="job-label">${job.label || job.url}</div>
            ${job.filename ? `<div class="job-filename">📄 ${job.filename}</div>` : ""}
          </div>
          <div class="job-right">
            <span class="status-pill ${job.status}">${job.status}</span>
            ${actionBtn}
          </div>
        </div>
        <div class="progress-wrap">
          <div class="progress-bar ${barClass}" style="width:${p}%"></div>
        </div>
        <div class="job-meta">${metaHTML}</div>
      </div>`;
  }).join("")}</div>`;

  // Attach button listeners
  document.querySelectorAll(".stop-btn").forEach(btn => {
    btn.addEventListener("click", () => stopJob(btn.dataset.jid));
  });
  document.querySelectorAll(".del-btn").forEach(btn => {
    btn.addEventListener("click", () => deleteJob(btn.dataset.jid));
  });
}

async function fetchJobs() {
  const r = await apiCall("/jobs");
  if (r.ok) {
    document.getElementById("dot").className = "dot ok";
    document.getElementById("serverLabel").textContent = "Server running";
    renderJobs(r.data?.jobs || []);
  } else {
    document.getElementById("dot").className = "dot error";
    document.getElementById("serverLabel").textContent = "Cannot reach server";
  }
}

fetchJobs();
setInterval(fetchJobs, 1000);
