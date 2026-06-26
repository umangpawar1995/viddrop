"""
VidDrop Server v3.1
Author: Umang Pawar (github.com/umangpawar1995)
Description: Local FastAPI server powering the VidDrop Chrome extension.
             Manages background download jobs via yt-dlp and ffmpeg.
"""

import subprocess, json, os, re, uuid, threading, time, urllib.parse, signal
from pathlib import Path
from typing import Optional
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

app = FastAPI(title="VidDrop Server v3.1")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

DOWNLOAD_DIR = str(Path.home() / "Downloads" / "VidDrop")
os.makedirs(DOWNLOAD_DIR, exist_ok=True)

# ── Job store ─────────────────────────────────────────────
jobs: dict[str, dict] = {}
procs: dict[str, subprocess.Popen] = {}   # jid → running process
jobs_lock = threading.Lock()

def new_job(url: str, label: str) -> str:
    jid = str(uuid.uuid4())[:8]
    with jobs_lock:
        jobs[jid] = {
            "id": jid, "url": url, "label": label,
            "status": "queued",       # queued | downloading | paused | done | error | stopped
            "percent": 0,
            "speed": "", "eta": "",
            "downloaded": "",         # e.g. "234.5 MiB"
            "total_size": "",         # e.g. "1.23 GiB"
            "filename": "", "error": ""
        }
    return jid

def update_job(jid, **kwargs):
    with jobs_lock:
        if jid in jobs: jobs[jid].update(kwargs)

def get_job(jid):
    with jobs_lock: return dict(jobs.get(jid, {}))

def all_jobs():
    with jobs_lock: return list(jobs.values())

def store_proc(jid, proc):
    with jobs_lock: procs[jid] = proc

def remove_proc(jid):
    with jobs_lock: procs.pop(jid, None)

def get_proc(jid):
    with jobs_lock: return procs.get(jid)

# ── Progress parser ───────────────────────────────────────
# Matches: [download]  23.4% of    1.23GiB at    3.50MiB/s ETA 05:12
PROGRESS_RE = re.compile(
    r'\[download\]\s+([\d.]+)%\s+of\s+([\d.]+\S+)\s+at\s+([\d.]+\S+/s)\s+ETA\s+(\S+)'
)
# Also catch lines like: [download]  23.4% of ~  1.23GiB at ...
PROGRESS_RE2 = re.compile(
    r'\[download\]\s+([\d.]+)%\s+of\s+~?\s*([\d.]+\S+)\s+at\s+([\d.]+\S+/s)\s+ETA\s+(\S+)'
)
DONE_RE = re.compile(r'\[download\]\s+100%')
# Matches downloaded bytes: [download]  234.50MiB of ...
DOWNLOADED_RE = re.compile(r'\[download\]\s+([\d.]+\S+)\s+of')

def run_download_job(jid: str, args: list):
    update_job(jid, status="downloading", percent=0)
    try:
        proc = subprocess.Popen(
            ["yt-dlp"] + args,
            stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1
        )
        store_proc(jid, proc)

        for line in proc.stdout:
            line = line.strip()

            # Check if job was stopped externally
            job = get_job(jid)
            if job.get("status") == "stopped":
                proc.terminate()
                break

            m = PROGRESS_RE2.search(line) or PROGRESS_RE.search(line)
            if m:
                pct       = float(m.group(1))
                total     = m.group(2)
                speed     = m.group(3)
                eta       = m.group(4)
                # Calculate downloaded from percent + total
                update_job(jid,
                    percent=pct, total_size=total,
                    speed=speed, eta=eta,
                    status="downloading"
                )
            elif DONE_RE.search(line):
                update_job(jid, percent=100)

        stderr_out = proc.stderr.read()
        proc.wait()
        remove_proc(jid)

        current = get_job(jid)
        if current.get("status") == "stopped":
            # Clean up partial file
            _cleanup_partial(DOWNLOAD_DIR)
            return

        if proc.returncode == 0:
            files = sorted(
                [f for f in Path(DOWNLOAD_DIR).glob("*") if not f.name.endswith('.part')],
                key=os.path.getmtime, reverse=True
            )
            fname = files[0].name if files else "video.mp4"
            update_job(jid, status="done", percent=100, filename=fname, speed="", eta="")
        else:
            lines = [l for l in stderr_out.strip().split('\n') if l.strip()]
            err = lines[-1][:150] if lines else "yt-dlp failed"
            update_job(jid, status="error", error=err)

    except Exception as e:
        remove_proc(jid)
        update_job(jid, status="error", error=str(e))


def _cleanup_partial(download_dir):
    """Remove any .part files left from a stopped download."""
    for f in Path(download_dir).glob("*.part"):
        try: f.unlink()
        except: pass

# ffmpeg progress: frame=  0 fps=0 q=-1.0 size=   10240kB time=00:01:23.45 bitrate= 987.6kbits/s
FFMPEG_SIZE_RE  = re.compile(r'size=\s*([\d]+)kB')
FFMPEG_TIME_RE  = re.compile(r'time=(\d+:\d+:\d+\.\d+)')
FFMPEG_SPEED_RE = re.compile(r'bitrate=\s*([\d.]+\S+/s)')

def run_ffmpeg_job(jid, ffmpeg_args, output_file, fallback_url, fallback_referer, fallback_output):
    """Run ffmpeg for HLS download with progress. Falls back to yt-dlp on failure."""
    update_job(jid, status="downloading", percent=0)
    try:
        proc = subprocess.Popen(
            ["ffmpeg"] + ffmpeg_args,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, bufsize=1
        )
        store_proc(jid, proc)

        downloaded_kb = 0
        for line in proc.stdout:
            line = line.strip()
            job = get_job(jid)
            if job.get("status") == "stopped":
                proc.terminate(); break

            sm = FFMPEG_SIZE_RE.search(line)
            bm = FFMPEG_SPEED_RE.search(line)
            if sm:
                downloaded_kb = int(sm.group(1))
                mb = downloaded_kb / 1024
                speed = bm.group(1) if bm else ""
                # ffmpeg doesn't know total for HLS, show downloaded size
                update_job(jid,
                    status="downloading",
                    downloaded=f"{mb:.1f} MB",
                    speed=speed,
                    total_size="HLS stream",
                    percent=min(99, (downloaded_kb / 1024 / 10))  # rough estimate
                )

        proc.wait()
        remove_proc(jid)

        current = get_job(jid)
        if current.get("status") == "stopped":
            _cleanup_partial(DOWNLOAD_DIR); return

        if proc.returncode == 0 and os.path.exists(output_file):
            fname = os.path.basename(output_file)
            update_job(jid, status="done", percent=100, filename=fname, speed="", eta="")
        else:
            # ffmpeg failed — try yt-dlp as fallback
            update_job(jid, status="downloading", percent=0, speed="", eta="",
                       total_size="Retrying with yt-dlp…")
            args = build_stream_args(fallback_url, fallback_referer, fallback_output)
            run_download_job(jid, args)

    except FileNotFoundError:
        # ffmpeg not found — fall back to yt-dlp
        args = build_stream_args(fallback_url, fallback_referer, fallback_output)
        run_download_job(jid, args)
    except Exception as e:
        remove_proc(jid)
        update_job(jid, status="error", error=str(e))


# ── Models ────────────────────────────────────────────────
class FetchFormatsRequest(BaseModel):
    url: str

class StreamDownloadRequest(BaseModel):
    url: str
    referer: Optional[str] = None
    label: Optional[str] = None

class YtdlpDownloadRequest(BaseModel):
    url: str
    format_id: Optional[str] = "best"
    audio_only: bool = False

def sanitize(name: str) -> str:
    return re.sub(r'[<>:"/\\|?*]', '_', name)[:120]

def shorturl(url):
    try:
        u = urllib.parse.urlparse(url)
        return u.hostname + u.path[:40]
    except: return url[:60]

def build_stream_args(url, referer, output_path):
    args = [
        "--no-playlist", "-o", output_path,
        "--merge-output-format", "mp4", "--newline",
        "--impersonate", "Chrome-136",
        "--cookies-from-browser", "chrome",
    ]
    if referer:
        args += ["--referer", referer, "--add-header", f"Referer:{referer}"]
    args.append(url)
    return args

def build_ffmpeg_args(url, referer, output_path):
    """Direct ffmpeg download for HLS streams — bypasses yt-dlp extraction."""
    # output_path may have %(title)s etc — replace with a plain name
    out = output_path.replace("%(title)s.%(ext)s", "video.mp4")
    args = ["-y"]  # overwrite
    if referer:
        args += ["-headers", f"Referer: {referer}\r\nUser-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36\r\n"]
    args += ["-i", url, "-c", "copy", out]
    return args, out


# ── Routes ────────────────────────────────────────────────
@app.get("/ping")
def ping():
    return {"status": "ok", "message": "VidDrop v3.1 running"}


@app.post("/formats")
def get_formats(req: FetchFormatsRequest):
    result = subprocess.run(
        ["yt-dlp","--dump-json","--no-playlist", req.url],
        capture_output=True, text=True
    )
    if result.returncode != 0:
        raise HTTPException(400, detail=f"yt-dlp could not extract this URL.\n{result.stderr[:300]}")
    try: info = json.loads(result.stdout)
    except: raise HTTPException(500, detail="Failed to parse video info.")

    video_formats, audio_formats, seen_h = [], [], set()
    for f in info.get("formats", []):
        vcodec=f.get("vcodec","none"); acodec=f.get("acodec","none")
        height=f.get("height"); ext=f.get("ext","")
        fs=f.get("filesize") or f.get("filesize_approx")
        size=f"{fs/(1024*1024):.1f} MB" if fs else (f"~{f.get('tbr',0):.0f}kbps" if f.get('tbr') else "")
        if vcodec!="none" and acodec!="none" and height and height not in seen_h:
            seen_h.add(height)
            video_formats.append({"format_id":f["format_id"],"label":f"{height}p ({ext.upper()})","height":height,"size":size,"type":"video"})
        elif vcodec=="none" and acodec!="none":
            abr=f.get("abr",0)
            audio_formats.append({"format_id":f["format_id"],"label":f"Audio {abr:.0f}kbps ({ext.upper()})" if abr else f"Audio ({ext.upper()})","size":size,"type":"audio"})

    video_formats.sort(key=lambda x: x.get("height",0), reverse=True)
    return {
        "title": info.get("title","Unknown"), "thumbnail": info.get("thumbnail",""),
        "duration": info.get("duration_string",""), "uploader": info.get("uploader",""),
        "video_formats": video_formats[:8], "audio_formats": audio_formats[:4]
    }


@app.post("/start-download-stream")
def start_download_stream(req: StreamDownloadRequest):
    url = req.url
    referer = req.referer or ""
    label = req.label or shorturl(url)
    output_path = os.path.join(DOWNLOAD_DIR, "%(title)s.%(ext)s")
    is_m3u8 = ".m3u8" in url.lower()

    jid = new_job(url, label)

    if is_m3u8:
        # For M3U8/HLS: try ffmpeg first (faster, no bot detection issues)
        ffmpeg_args, ffmpeg_out = build_ffmpeg_args(url, referer, output_path)
        threading.Thread(
            target=run_ffmpeg_job,
            args=(jid, ffmpeg_args, ffmpeg_out, url, referer, output_path),
            daemon=True
        ).start()
    else:
        args = build_stream_args(url, referer, output_path)
        threading.Thread(target=run_download_job, args=(jid, args), daemon=True).start()

    return {"job_id": jid}


@app.post("/start-download")
def start_download(req: YtdlpDownloadRequest):
    output_template = os.path.join(DOWNLOAD_DIR, "%(title)s.%(ext)s")
    if req.audio_only:
        args = ["-x","--audio-format","mp3","-o",output_template,"--no-playlist","--newline",req.url]
    else:
        args = ["-f",req.format_id or "best","-o",output_template,"--no-playlist","--merge-output-format","mp4","--newline",req.url]
    jid = new_job(req.url, req.url[:60])
    threading.Thread(target=run_download_job, args=(jid, args), daemon=True).start()
    return {"job_id": jid}


@app.post("/job/{jid}/stop")
def stop_job(jid: str):
    """Stop a running download immediately."""
    job = get_job(jid)
    if not job:
        raise HTTPException(404, detail="Job not found")
    if job["status"] not in ("downloading", "queued"):
        raise HTTPException(400, detail=f"Job is {job['status']}, cannot stop")

    update_job(jid, status="stopped")
    proc = get_proc(jid)
    if proc:
        try:
            proc.terminate()
        except: pass
    _cleanup_partial(DOWNLOAD_DIR)
    return {"ok": True, "message": "Download stopped"}


@app.delete("/job/{jid}")
def delete_job(jid: str):
    """Remove a job from the list (done/error/stopped only)."""
    with jobs_lock:
        if jid in jobs:
            if jobs[jid]["status"] in ("downloading", "queued"):
                raise HTTPException(400, detail="Stop the download first")
            del jobs[jid]
    return {"ok": True}


@app.get("/jobs")
def list_jobs():
    return {"jobs": all_jobs()}


if __name__ == "__main__":
    import uvicorn
    print("🎬 VidDrop Server v3.1 — http://127.0.0.1:7755")
    print(f"📁 Downloads → {DOWNLOAD_DIR}")
    uvicorn.run(app, host="127.0.0.1", port=7755, log_level="warning")
