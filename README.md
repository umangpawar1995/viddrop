<div align="center">

# 🎬 VidDrop

### Free, open-source alternative to Downie — download videos from any website

![Chrome Extension](https://img.shields.io/badge/Chrome-Extension-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.10+-3776AB?style=for-the-badge&logo=python&logoColor=white)
![yt-dlp](https://img.shields.io/badge/yt--dlp-FF0000?style=for-the-badge&logo=youtube&logoColor=white)

</div>

<div align="center">

**Built by [Umang Pawar](https://github.com/umangpawar1995)** &nbsp;·&nbsp; Senior Data Engineer @ LTIMindtree &nbsp;·&nbsp; [LinkedIn](https://linkedin.com/in/umangpawar)

</div>

---

## What is VidDrop?

VidDrop is a **local-first video downloader** built as a Chrome extension + Python backend. It replicates the core functionality of paid apps like Downie — detecting and downloading video streams from any webpage — completely free and open source.

It works by **intercepting network requests** made by your browser when a video plays, capturing the real stream URLs, and downloading them via a local FastAPI server using yt-dlp and ffmpeg.

---

## Architecture

```
┌─────────────────────────────────────────────────────────┐
│                     Chrome Browser                       │
│                                                          │
│  ┌──────────────┐    ┌──────────────┐    ┌───────────┐  │
│  │ interceptor  │    │   popup.js   │    │ manager   │  │
│  │ (page ctx)   │───▶│  (extension) │───▶│  .html    │  │
│  │              │    │              │    │ (live UI) │  │
│  │ Hooks fetch/ │    │ Shows stream │    │           │  │
│  │ XHR/video    │    │ URLs to user │    │ Progress  │  │
│  └──────────────┘    └──────┬───────┘    │ tracking  │  │
│                             │            └───────────┘  │
└─────────────────────────────┼───────────────────────────┘
                              │ HTTP (localhost:7755)
                              ▼
┌─────────────────────────────────────────────────────────┐
│                  FastAPI Server (Python)                  │
│                                                          │
│  POST /start-download-stream                             │
│  POST /start-download                                    │
│  GET  /jobs          ← live job status polling           │
│  POST /job/{id}/stop ← cancel download                   │
│                                                          │
│  ┌─────────────┐    ┌──────────────┐                    │
│  │   yt-dlp    │    │    ffmpeg    │                    │
│  │ (primary)   │    │ (HLS backup) │                    │
│  └─────────────┘    └──────────────┘                    │
│                                                          │
│  Downloads → ~/Downloads/VidDrop/                        │
└─────────────────────────────────────────────────────────┘
```

---

## Features

- **Stream Detection** — hooks into `fetch`, `XHR`, and `HTMLMediaElement.src` at the page level to capture video URLs before they're requested
- **Live Download Manager** — separate browser tab with real-time progress (%, speed, ETA, file size), persists across tab switches
- **Background Jobs** — downloads run as server-side threads, unaffected by popup closing
- **Stop & Remove** — cancel active downloads, clean up partial files, remove completed jobs
- **Multi-format Support** — MP4, MKV, WebM, HLS/M3U8 via ffmpeg fallback
- **Browser Impersonation** — uses `curl_cffi` + Chrome-136 fingerprint to bypass bot detection
- **Cookie Passthrough** — reads Chrome's cookie store for authenticated streams
- **1000+ Sites** — any site yt-dlp supports (YouTube, Vimeo, Twitter, etc.) via Direct URL tab

---

## Tech Stack

| Layer | Technology | Purpose |
|-------|-----------|---------|
| Extension | Chrome MV3 | UI, stream interception, background worker |
| Backend | FastAPI + Uvicorn | REST API, job management |
| Downloader | yt-dlp | Video extraction, format selection |
| HLS | ffmpeg | Direct HLS/M3U8 stream downloading |
| Impersonation | curl_cffi | Cloudflare bypass via TLS fingerprinting |
| IPC | HTTP (localhost) | Extension ↔ server communication |

---

## Project Structure

```
viddrop/
├── extension/
│   ├── manifest.json       # Chrome MV3 manifest
│   ├── background.js       # Service worker — proxy + badge updates
│   ├── content.js          # Injected into pages — relays captured URLs
│   ├── interceptor.js      # Runs in page context — hooks fetch/XHR
│   ├── popup.html/js       # Extension popup UI
│   ├── manager.html/js     # Standalone download manager tab
│   └── icons/
└── server/
    ├── server.py           # FastAPI app — jobs, progress, download logic
    ├── start.sh            # One-command setup + launch script
    └── requirements.txt
```

---

## Setup

### Prerequisites
- macOS (tested on Sonoma/Sequoia)
- Python 3.10+
- Chrome browser
- Homebrew

### 1. Install dependencies

```bash
# Install yt-dlp and ffmpeg
brew install yt-dlp ffmpeg

# Install curl_cffi for browser impersonation (Cloudflare bypass)
/opt/homebrew/bin/pip3 install curl-cffi --break-system-packages
```

### 2. Start the server

```bash
cd ~/viddrop/server
sh start.sh
```

Keep this terminal open. Server runs on `http://127.0.0.1:7755`.

### 3. Load the Chrome extension

1. Open Chrome → `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** → select `viddrop/extension/`
4. Pin VidDrop to your toolbar

---

## Usage

1. Go to any page with a video and **press Play**
2. Click the **VidDrop** toolbar icon
3. Click **↻ Refresh** — detected streams appear automatically
4. Select a stream → click **⬇ Download Stream**
5. A **Download Manager tab** opens with live progress

### Tips
- Wait for the video to start buffering before clicking Refresh
- Prefer direct `.mp4` CDN links over `.m3u8` playlist URLs
- If a stream fails with 403, try switching to a different stream source on the page
- Files save to `~/Downloads/VidDrop/`

---

## Auto-start on Login (optional)

```bash
cat > ~/Library/LaunchAgents/net.viddrop.server.plist << 'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>net.viddrop.server</string>
    <key>ProgramArguments</key>
    <array>
        <string>/usr/bin/python3</string>
        <string>/Users/YOUR_USERNAME/viddrop/server/server.py</string>
    </array>
    <key>RunAtLoad</key><true/>
    <key>KeepAlive</key><true/>
</dict>
</plist>
PLIST

# Replace YOUR_USERNAME, then:
launchctl load ~/Library/LaunchAgents/net.viddrop.server.plist
```

---

## Key Technical Decisions

**Why a local server instead of pure extension?**
Chrome extensions cannot access the filesystem or run CLI tools. The local FastAPI server acts as a privileged bridge — it runs yt-dlp/ffmpeg as subprocesses and manages download state.

**Why intercept at the page level?**
Content scripts run in an isolated context and can't hook into `fetch`/`XHR`. `interceptor.js` is injected directly into the page's JavaScript context via a `<script>` tag, giving it access to the real network APIs before the page uses them.

**Why a separate manager tab instead of popup?**
Chrome destroys extension popups when they lose focus. Downloads would appear to stop if the manager lived in the popup. A full browser tab persists indefinitely.

**Why ffmpeg as HLS fallback?**
Some M3U8 streams that yt-dlp can't extract (due to bot detection on the playlist URL itself) can be directly downloaded by ffmpeg, which doesn't announce itself as a scraper.

---

## Limitations

- Requires the local server to be running
- Streams with strict IP-bound session tokens (e.g. some Cloudflare-protected HLS) cannot be downloaded server-side
- DRM-protected content (Netflix, Disney+, etc.) is not supported
- macOS only (Windows/Linux support possible with minor changes)

---

## License

MIT — free to use, modify, and distribute.

---

<div align="center">
Built as a portfolio project · Inspired by Downie
</div>
