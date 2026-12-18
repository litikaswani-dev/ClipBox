"""ClipBox local server: serves dist/ and handles yt-dlp info, queue, and files."""

from __future__ import annotations

import argparse
import json
import mimetypes
import os
import queue
import re
import subprocess
import threading
import uuid
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import yt_dlp

ROOT_DIR = Path(__file__).resolve().parent
DIST_DIR = ROOT_DIR / "dist"
DOWNLOADS_DIR = ROOT_DIR / "downloads"
DATA_DIR = ROOT_DIR / "data"
HISTORY_FILE = DATA_DIR / "history.json"
DOWNLOADS_DIR.mkdir(exist_ok=True)

VIDEO_FORMATS = {"mp4", "mkv", "webm"}
AUDIO_FORMATS = {"mp3", "m4a", "wav", "flac"}
AUDIO_BITRATES = {"320", "256", "192", "128"}
ANSI_RE = re.compile(r"\x1b\[[0-9;]*m")
INVALID_NAME_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')

# shortcut: queue state lives in memory and resets when app.py restarts.
jobs: list[dict] = []
jobs_lock = threading.Lock()
work_queue: queue.Queue[str] = queue.Queue()

history_entries: list[dict] = []
history_lock = threading.Lock()


def is_http_url(url: str) -> bool:
    parsed = urlparse(url.strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def safe_filename(name: str) -> str:
    cleaned = INVALID_NAME_RE.sub("", name or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned[:160] or "download"


def unique_stem(title: str, ext: str) -> str:
    base = safe_filename(title)
    candidate = base
    n = 1
    while (DOWNLOADS_DIR / f"{candidate}.{ext}").exists():
        candidate = f"{base} ({n})"
        n += 1
    return candidate


def resolve_download_file(name: str) -> Path | None:
    if not name or name != Path(name).name:
        return None
    target = (DOWNLOADS_DIR / name).resolve()
    if target.parent != DOWNLOADS_DIR.resolve() or not target.is_file():
        return None
    return target


def strip_ansi(value: str | None) -> str:
    return ANSI_RE.sub("", value or "").strip()


def format_bytes(num: float | None) -> str:
    if not num:
        return ""
    for unit in ("B", "KB", "MB", "GB"):
        if num < 1024:
            return f"{num:.1f} {unit}" if unit != "B" else f"{int(num)} B"
        num /= 1024
    return f"{num:.1f} TB"


def format_eta(seconds: float | None) -> str:
    if seconds is None or seconds < 0:
        return ""
    m, s = divmod(int(seconds), 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def fetch_info(url: str) -> dict:
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "extract_flat": "in_playlist",
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=False)

    if not info:
        raise ValueError("Could not read media info from that link.")

    if info.get("_type") == "playlist" and "entries" in info:
        entries = []
        for entry in info["entries"] or []:
            if not entry:
                continue
            entry_url = entry.get("url") or entry.get("webpage_url") or ""
            if entry_url and not entry_url.startswith("http") and entry.get("id"):
                entry_url = f"https://www.youtube.com/watch?v={entry['id']}"
            if not entry_url:
                continue
            entries.append(
                {
                    "id": entry.get("id") or str(len(entries) + 1),
                    "title": entry.get("title") or "Untitled",
                    "duration": entry.get("duration"),
                    "url": entry_url,
                }
            )
        return {
            "is_playlist": True,
            "title": info.get("title") or "Playlist",
            "entry_count": len(entries),
            "entries": entries,
        }

    heights = sorted(
        {
            int(f["height"])
            for f in (info.get("formats") or [])
            if f.get("height") and f.get("vcodec") not in (None, "none")
        },
        reverse=True,
    )
    return {
        "is_playlist": False,
        "title": info.get("title") or "Untitled",
        "thumbnail": info.get("thumbnail") or "",
        "duration": info.get("duration"),
        "uploader": info.get("uploader") or info.get("channel") or "",
        "url": info.get("webpage_url") or url,
        "resolutions": heights,
    }


def update_job(job_id: str, **changes) -> None:
    with jobs_lock:
        for job in jobs:
            if job["id"] == job_id:
                job.update(changes)
                return


def get_job(job_id: str) -> dict | None:
    with jobs_lock:
        for job in jobs:
            if job["id"] == job_id:
                return dict(job)
    return None


def remove_job(job_id: str) -> None:
    with jobs_lock:
        jobs[:] = [j for j in jobs if j["id"] != job_id]


def _save_history_unlocked() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = HISTORY_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(history_entries, indent=2), encoding="utf-8")
    os.replace(tmp, HISTORY_FILE)


def load_history() -> None:
    with history_lock:
        history_entries.clear()
        if not HISTORY_FILE.exists():
            return
        try:
            data = json.loads(HISTORY_FILE.read_text(encoding="utf-8"))
            if not isinstance(data, list):
                raise ValueError("History root must be a list.")
            history_entries.extend(data)
        except Exception:
            ts = datetime.now().strftime("%Y%m%d-%H%M%S")
            quarantine = DATA_DIR / f"history.corrupt-{ts}.json"
            os.replace(HISTORY_FILE, quarantine)


def append_history(entry: dict) -> None:
    with history_lock:
        history_entries.append(entry)
        _save_history_unlocked()


def get_history_with_status() -> list[dict]:
    with history_lock:
        snapshot = [dict(e) for e in reversed(history_entries)]
    for entry in snapshot:
        fname = entry.get("filename") or ""
        entry["file_exists"] = bool(fname and resolve_download_file(fname))
    return snapshot


def clear_history(section: str) -> list[dict]:
    with history_lock:
        history_entries[:] = [e for e in history_entries if e.get("status") != section]
        _save_history_unlocked()
    return get_history_with_status()


def run_download(job_id: str) -> None:
    job = get_job(job_id)
    if not job:
        return

    update_job(job_id, status="downloading", percent=0, speed="", eta="", error="")
    url = job["url"]
    mode = job["mode"]
    quality = str(job["quality"])
    fmt = job["format"]
    title = job["title"]

    stem = unique_stem(title, fmt)
    final_path: list[str] = []

    def progress_hook(d: dict) -> None:
        status = d.get("status")
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            percent = round(downloaded / total * 100, 1) if total else 0.0
            speed_raw = d.get("speed")
            speed = f"{format_bytes(speed_raw)}/s" if speed_raw else strip_ansi(d.get("_speed_str"))
            eta = format_eta(d.get("eta")) or strip_ansi(d.get("_eta_str"))
            update_job(job_id, status="downloading", percent=percent, speed=speed, eta=eta)
        elif status == "finished":
            if d.get("filename"):
                final_path.append(d["filename"])
            update_job(job_id, status="merging", percent=100, speed="", eta="")

    def postprocessor_hook(d: dict) -> None:
        if d.get("status") in {"started", "processing"}:
            update_job(job_id, status="merging", percent=100, speed="", eta="")
        elif d.get("status") == "finished":
            fp = (d.get("info_dict") or {}).get("filepath")
            if fp:
                final_path.append(fp)

    opts: dict = {
        "outtmpl": str(DOWNLOADS_DIR / f"{stem}.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "progress_hooks": [progress_hook],
        "postprocessor_hooks": [postprocessor_hook],
    }

    if mode == "audio":
        opts["format"] = "bestaudio/best"
        opts["postprocessors"] = [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": fmt,
                "preferredquality": quality if quality in AUDIO_BITRATES else "192",
            }
        ]
    else:
        if quality.isdigit():
            h = int(quality)
            opts["format"] = f"bestvideo[height<={h}]+bestaudio/best[height<={h}]/best"
        else:
            opts["format"] = "bestvideo+bestaudio/best"
        opts["merge_output_format"] = fmt

    def record_completion(status: str, filename: str = "", error: str = "") -> None:
        append_history(
            {
                "id": job_id,
                "url": url,
                "title": title,
                "mode": mode,
                "quality": quality,
                "format": fmt,
                "status": status,
                "filename": filename,
                "error": error,
                "completed_at": datetime.now().isoformat(timespec="seconds"),
            }
        )
        remove_job(job_id)

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
            if not final_path and info:
                fp = (info.get("requested_downloads") or [{}])[0].get("filepath")
                if fp:
                    final_path.append(fp)
        expected = DOWNLOADS_DIR / f"{stem}.{fmt}"
        saved_name = Path(final_path[-1]).name if final_path else expected.name
        if expected.exists():
            saved_name = expected.name
        record_completion("done", filename=saved_name)
    except Exception as exc:
        record_completion("error", error=strip_ansi(str(exc)))


def worker_loop() -> None:
    while True:
        job_id = work_queue.get()
        try:
            run_download(job_id)
        finally:
            work_queue.task_done()


def list_downloads() -> list[dict]:
    files = []
    for entry in DOWNLOADS_DIR.iterdir():
        if not entry.is_file() or entry.name.startswith("."):
            continue
        if entry.suffix.lower() in {".part", ".ytdl", ".tmp"}:
            continue
        stat = entry.stat()
        files.append({"name": entry.name, "size": stat.st_size, "mtime": stat.st_mtime})
    files.sort(key=lambda f: f["mtime"], reverse=True)
    return files


class ClipBoxHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return

    def send_json(self, payload: dict | list, status: int = 200) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return {}
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def serve_static(self, path: str) -> None:
        if not DIST_DIR.exists():
            self.send_json({"error": "Frontend build not found. Run: npm run build"}, 500)
            return
        rel = path.lstrip("/") or "index.html"
        target = (DIST_DIR / rel).resolve()
        if not str(target).startswith(str(DIST_DIR.resolve())) or not target.is_file():
            target = DIST_DIR / "index.html"
        data = target.read_bytes()
        mime, _ = mimetypes.guess_type(target.name)
        self.send_response(200)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/queue":
            with jobs_lock:
                self.send_json({"jobs": list(jobs)})
        elif parsed.path == "/api/files":
            self.send_json({"files": list_downloads()})
        elif parsed.path == "/api/history":
            self.send_json({"entries": get_history_with_status()})
        elif parsed.path.startswith("/api/"):
            self.send_json({"error": "Not found"}, 404)
        else:
            self.serve_static(parsed.path)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        try:
            body = self.read_json()
        except json.JSONDecodeError:
            self.send_json({"error": "Invalid JSON body."}, 400)
            return

        if parsed.path == "/api/info":
            url = str(body.get("url") or "").strip()
            if not is_http_url(url):
                self.send_json({"error": "Please paste a valid http(s) link."}, 400)
                return
            try:
                self.send_json(fetch_info(url))
            except Exception as exc:
                self.send_json({"error": strip_ansi(str(exc)) or "Failed to fetch link."}, 400)

        elif parsed.path == "/api/download":
            items = body.get("items") or []
            if not isinstance(items, list) or not items:
                self.send_json({"error": "No items provided."}, 400)
                return
            added = []
            for item in items:
                url = str(item.get("url") or "").strip()
                mode = str(item.get("mode") or "video").lower()
                fmt = str(item.get("format") or ("mp3" if mode == "audio" else "mp4")).lower()
                quality = str(item.get("quality") or ("192" if mode == "audio" else "best"))
                title = str(item.get("title") or "Untitled").strip() or "Untitled"

                if not is_http_url(url):
                    continue
                if mode == "video" and fmt not in VIDEO_FORMATS:
                    self.send_json({"error": f"Unsupported video format: {fmt}"}, 400)
                    return
                if mode == "audio" and fmt not in AUDIO_FORMATS:
                    self.send_json({"error": f"Unsupported audio format: {fmt}"}, 400)
                    return

                job = {
                    "id": uuid.uuid4().hex[:8],
                    "url": url,
                    "title": title,
                    "mode": mode,
                    "quality": quality,
                    "format": fmt,
                    "status": "queued",
                    "percent": 0,
                    "speed": "",
                    "eta": "",
                    "filename": "",
                    "error": "",
                }
                with jobs_lock:
                    jobs.append(job)
                work_queue.put(job["id"])
                added.append(job)
            if not added:
                self.send_json({"error": "No valid URLs to queue."}, 400)
                return
            self.send_json({"added": added}, 201)

        elif parsed.path == "/api/history/clear":
            section = str(body.get("section") or "")
            if section not in {"done", "error"}:
                self.send_json({"error": "Invalid history section."}, 400)
                return
            self.send_json({"entries": clear_history(section)})

        elif parsed.path == "/api/locate":
            name = str(body.get("name") or "")
            target = resolve_download_file(name)
            if not target:
                self.send_json({"error": "File not found."}, 404)
                return
            try:
                if os.name == "nt":
                    subprocess.Popen(["explorer", f"/select,{target}"])
                elif os.name == "posix":
                    subprocess.Popen(["xdg-open", str(DOWNLOADS_DIR)])
                self.send_json({"ok": True})
            except Exception as exc:
                self.send_json({"error": str(exc)}, 500)

        elif parsed.path == "/api/open-folder":
            try:
                if os.name == "nt":
                    os.startfile(DOWNLOADS_DIR)
                self.send_json({"ok": True})
            except Exception as exc:
                self.send_json({"error": str(exc)}, 500)

        else:
            self.send_json({"error": "Not found"}, 404)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path != "/api/files":
            self.send_json({"error": "Not found"}, 404)
            return
        name = parse_qs(parsed.query).get("name", [""])[0]
        target = resolve_download_file(name)
        if not target:
            self.send_json({"error": "File not found."}, 404)
            return
        target.unlink()
        self.send_json({"ok": True, "files": list_downloads()})


def main() -> None:
    parser = argparse.ArgumentParser(description="Run ClipBox locally.")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()

    load_history()
    threading.Thread(target=worker_loop, daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), ClipBoxHandler)
    url = f"http://127.0.0.1:{args.port}"
    print(f"ClipBox running at {url}  (Press Ctrl+C to stop)")
    if not args.no_browser:
        threading.Timer(0.4, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down ClipBox.")
        server.server_close()


if __name__ == "__main__":
    main()
