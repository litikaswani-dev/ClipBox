"""ClipBox local server: serves dist/ and handles yt-dlp info, queue, and files."""

from __future__ import annotations

import argparse
from collections import deque
import copy
import gc
import json
import mimetypes
import os
import re
import subprocess
import threading
import time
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
cancelled_ids: set[str] = set()
paused_ids: set[str] = set()
auto_resume_ids: set[str] = set()
jobs_lock = threading.Lock()
work_cond = threading.Condition(jobs_lock)
work_queue: deque[str] = deque()
cached_info: dict[str, tuple[float, dict]] = {}
CACHE_TTL_SECONDS = 600.0


def enqueue_job_unlocked(job_id: str, front: bool = False) -> None:
    while job_id in work_queue:
        work_queue.remove(job_id)
    if front:
        work_queue.appendleft(job_id)
    else:
        work_queue.append(job_id)
    work_cond.notify()


class DownloadCancelled(Exception):
    """Raised inside yt-dlp hooks when the user cancels an active download."""


class DownloadPaused(Exception):
    """Raised inside yt-dlp hooks when the user pauses an active download."""

history_entries: list[dict] = []
history_lock = threading.Lock()


def is_http_url(url: str) -> bool:
    parsed = urlparse(url.strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def safe_filename(name: str) -> str:
    cleaned = INVALID_NAME_RE.sub("", name or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .")
    return cleaned[:160] or "download"


def target_subdir(mode: str, playlist_title: str = "") -> Path:
    if playlist_title:
        return Path("playlists") / safe_filename(playlist_title)
    return Path("audio") if mode == "audio" else Path("videos")


def unique_stem(title: str, ext: str, target_dir: Path = DOWNLOADS_DIR) -> str:
    base = safe_filename(title)
    candidate = base
    n = 1
    while (target_dir / f"{candidate}.{ext}").exists():
        candidate = f"{base} ({n})"
        n += 1
    return candidate


def resolve_download_file(name: str) -> Path | None:
    rel = (name or "").strip().lstrip("/\\")
    if not rel:
        return None
    rel_path = Path(rel)
    if rel_path.is_absolute() or ".." in rel_path.parts:
        return None
    root = DOWNLOADS_DIR.resolve()
    target = (root / rel_path).resolve()
    if root not in target.parents or not target.is_file():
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


def schedule_job_removal(job_id: str, delay: float = 1.5) -> None:
    timer = threading.Timer(delay, remove_job, args=[job_id])
    timer.daemon = True
    timer.start()


def is_cancelled(job_id: str) -> bool:
    with jobs_lock:
        return job_id in cancelled_ids


def is_paused(job_id: str) -> bool:
    with jobs_lock:
        return job_id in paused_ids


def cancel_job(job_id: str) -> str:
    """Cancel a queued, paused, or downloading job; returns 'ok', 'merging', or 'missing'."""
    cleanup_target: tuple[Path, str] | None = None
    should_schedule_removal = False
    with jobs_lock:
        for job in jobs:
            if job["id"] == job_id:
                status = job["status"]
                if status in {"merging", "cancelling", "cancelled"}:
                    return "merging" if status == "merging" else "ok"
                paused_ids.discard(job_id)
                auto_resume_ids.discard(job_id)
                cancelled_ids.add(job_id)
                if status in {"queued", "paused"}:
                    if status == "paused" and job.get("stem"):
                        rel_dir = target_subdir(job["mode"], job.get("playlist_title") or "")
                        cleanup_target = (DOWNLOADS_DIR / rel_dir, job["stem"])
                    job["status"] = "cancelled"
                    job["speed"] = ""
                    job["eta"] = ""
                    should_schedule_removal = True
                else:
                    job["status"] = "cancelling"
                    job["speed"] = ""
                    job["eta"] = ""
                break
        else:
            return "missing"

    if should_schedule_removal:
        schedule_job_removal(job_id)
    if cleanup_target:
        cleanup_partial_files(*cleanup_target)
    return "ok"


def pause_job(job_id: str) -> str:
    """Pause a queued or downloading job; returns 'ok', 'invalid', or 'missing'."""
    with jobs_lock:
        for job in jobs:
            if job["id"] == job_id:
                status = job["status"]
                if status in {"merging", "cancelling", "cancelled", "pausing", "paused"}:
                    return "invalid" if status in {"merging", "cancelling", "cancelled"} else "ok"
                paused_ids.add(job_id)
                auto_resume_ids.discard(job_id)
                if status == "queued":
                    while job_id in work_queue:
                        work_queue.remove(job_id)
                    job["status"] = "paused"
                else:
                    job["status"] = "pausing"
                job["speed"] = ""
                job["eta"] = ""
                return "ok"
    return "missing"


def resume_job(job_id: str) -> str:
    """Re-queue a paused job; returns 'ok', 'invalid', or 'missing'."""
    with jobs_lock:
        for job in jobs:
            if job["id"] == job_id:
                if job["status"] != "paused":
                    return "invalid"
                paused_ids.discard(job_id)
                cancelled_ids.discard(job_id)
                auto_resume_ids.discard(job_id)
                job["status"] = "queued"
                job["speed"] = ""
                job["eta"] = ""
                enqueue_job_unlocked(job_id)
                return "ok"
    return "missing"


def pause_all_jobs() -> list[dict]:
    with jobs_lock:
        for job in jobs:
            status = job["status"]
            if status not in {"queued", "downloading"}:
                continue
            auto_resume_ids.discard(job["id"])
            paused_ids.add(job["id"])
            if status == "queued":
                while job["id"] in work_queue:
                    work_queue.remove(job["id"])
                job["status"] = "paused"
            else:
                job["status"] = "pausing"
            job["speed"] = ""
            job["eta"] = ""
        return list(jobs)


def resume_all_jobs() -> list[dict]:
    with jobs_lock:
        for job in jobs:
            if job["status"] != "paused":
                continue
            paused_ids.discard(job["id"])
            cancelled_ids.discard(job["id"])
            auto_resume_ids.discard(job["id"])
            job["status"] = "queued"
            job["speed"] = ""
            job["eta"] = ""
            enqueue_job_unlocked(job["id"])
        return list(jobs)


def prioritize_job(job_id: str) -> str:
    """Promote a queued/paused job to download next, auto-pausing any active download."""
    with jobs_lock:
        target = next((j for j in jobs if j["id"] == job_id), None)
        if not target:
            return "missing"
        if target["status"] in {"downloading", "merging", "cancelling", "cancelled", "pausing"}:
            return "ok" if target["status"] == "downloading" else "invalid"

        paused_ids.discard(job_id)
        cancelled_ids.discard(job_id)
        auto_resume_ids.discard(job_id)
        target["status"] = "queued"
        target["speed"] = ""
        target["eta"] = ""

        # Auto-pause currently downloading job so the promoted job runs immediately.
        for job in jobs:
            if job["id"] != job_id and job["status"] == "downloading":
                paused_ids.add(job["id"])
                auto_resume_ids.add(job["id"])
                job["status"] = "pausing"
                job["speed"] = ""
                job["eta"] = ""

        # Move target right after any active/pausing/merging job in the display list.
        jobs[:] = [j for j in jobs if j["id"] != job_id]
        insert_idx = 0
        for idx, job in enumerate(jobs):
            if job["status"] in {"downloading", "merging", "pausing", "cancelling"}:
                insert_idx = idx + 1
        jobs.insert(insert_idx, target)

        enqueue_job_unlocked(job_id, front=True)
        return "ok"


def cancel_all_jobs() -> list[dict]:
    cleanup_targets: list[tuple[Path, str]] = []
    removal_ids: list[str] = []
    with jobs_lock:
        for job in jobs:
            status = job["status"]
            if status in {"merging", "cancelling", "cancelled"}:
                continue
            paused_ids.discard(job["id"])
            cancelled_ids.add(job["id"])
            if status in {"queued", "paused"}:
                if status == "paused" and job.get("stem"):
                    rel_dir = target_subdir(job["mode"], job.get("playlist_title") or "")
                    cleanup_targets.append((DOWNLOADS_DIR / rel_dir, job["stem"]))
                job["status"] = "cancelled"
                removal_ids.append(job["id"])
            else:
                job["status"] = "cancelling"
            job["speed"] = ""
            job["eta"] = ""
        snapshot = list(jobs)

    for jid in removal_ids:
        schedule_job_removal(jid)
    for dest_dir, stem in cleanup_targets:
        cleanup_partial_files(dest_dir, stem)
    return snapshot


def cleanup_partial_files(dest_dir: Path, stem: str) -> None:
    if not dest_dir.exists() or not stem:
        return
    # Force GC so yt-dlp's unclosed BufferedWriter handles release on Windows before unlink.
    gc.collect()
    targets = [
        entry
        for entry in dest_dir.iterdir()
        if entry.is_file() and (entry.name == stem or entry.name.startswith(f"{stem}."))
    ]
    for entry in targets:
        for attempt in range(5):
            try:
                entry.unlink(missing_ok=True)
                break
            except PermissionError:
                if attempt < 4:
                    gc.collect()
                    time.sleep(0.15)
            except OSError:
                break
    try:
        if dest_dir.exists() and not any(dest_dir.iterdir()):
            dest_dir.rmdir()
    except OSError:
        pass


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
        if section == "all":
            history_entries.clear()
        else:
            history_entries[:] = [e for e in history_entries if e.get("status") != section]
        _save_history_unlocked()
    return get_history_with_status()


def run_download(job_id: str) -> None:
    if is_cancelled(job_id):
        with jobs_lock:
            cancelled_ids.discard(job_id)
        return
    if is_paused(job_id):
        return

    job = get_job(job_id)
    if not job or job["status"] in {"paused", "cancelled"}:
        return

    url = job["url"]
    mode = job["mode"]
    quality = str(job["quality"])
    fmt = job["format"]
    title = job["title"]
    playlist_title = job.get("playlist_title") or ""

    rel_dir = target_subdir(mode, playlist_title)
    dest_dir = DOWNLOADS_DIR / rel_dir
    dest_dir.mkdir(parents=True, exist_ok=True)
    stem = job.get("stem") or unique_stem(title, fmt, dest_dir)
    update_job(job_id, status="downloading", stem=stem, speed="", eta="", error="")
    final_path: list[str] = []

    def progress_hook(d: dict) -> None:
        if is_cancelled(job_id):
            raise DownloadCancelled()
        if is_paused(job_id):
            raise DownloadPaused()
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
        "outtmpl": str(dest_dir / f"{stem}.%(ext)s"),
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "concurrent_fragment_downloads": 4,
        "http_chunk_size": 1048576,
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
                "playlist_title": playlist_title,
                "status": status,
                "filename": filename,
                "error": error,
                "completed_at": datetime.now().isoformat(timespec="seconds"),
            }
        )
        remove_job(job_id)

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            if hasattr(ydl, "process_ie_result"):
                cached = cached_info.get(job_id)
                info = None
                if cached and (time.monotonic() - cached[0]) < CACHE_TTL_SECONDS:
                    try:
                        info = ydl.process_ie_result(copy.deepcopy(cached[1]), download=True)
                    except (DownloadPaused, DownloadCancelled):
                        raise
                    except Exception:
                        cached_info.pop(job_id, None)
                        info = None
                if info is None:
                    raw_info = ydl.extract_info(url, download=False)
                    if raw_info:
                        cached_info[job_id] = (time.monotonic(), copy.deepcopy(raw_info))
                    if is_cancelled(job_id):
                        raise DownloadCancelled()
                    if is_paused(job_id):
                        raise DownloadPaused()
                    info = ydl.process_ie_result(raw_info, download=True)
            else:
                info = ydl.extract_info(url, download=True)
            if not final_path and info:
                fp = (info.get("requested_downloads") or [{}])[0].get("filepath")
                if fp:
                    final_path.append(fp)
        expected = dest_dir / f"{stem}.{fmt}"
        saved_name = Path(final_path[-1]).name if final_path else expected.name
        if expected.exists():
            saved_name = expected.name
        saved_rel = (rel_dir / saved_name).as_posix()
        cached_info.pop(job_id, None)
        record_completion("done", filename=saved_rel)
    except DownloadPaused:
        with jobs_lock:
            if job_id in auto_resume_ids and job_id not in cancelled_ids:
                auto_resume_ids.discard(job_id)
                paused_ids.discard(job_id)
                for j in jobs:
                    if j["id"] == job_id:
                        j["status"] = "queued"
                        j["speed"] = ""
                        j["eta"] = ""
                        break
                # Insert right after the promoted front item so it resumes next.
                while job_id in work_queue:
                    work_queue.remove(job_id)
                if len(work_queue) >= 1:
                    work_queue.insert(1, job_id)
                else:
                    work_queue.append(job_id)
                work_cond.notify()
            else:
                for j in jobs:
                    if j["id"] == job_id:
                        j["status"] = "paused"
                        j["speed"] = ""
                        j["eta"] = ""
                        break
    except DownloadCancelled:
        cached_info.pop(job_id, None)
        update_job(job_id, status="cancelled", speed="", eta="")
        cleanup_partial_files(dest_dir, stem)
        schedule_job_removal(job_id)
    except Exception as exc:
        if is_cancelled(job_id):
            cached_info.pop(job_id, None)
            update_job(job_id, status="cancelled", speed="", eta="")
            cleanup_partial_files(dest_dir, stem)
            schedule_job_removal(job_id)
        elif is_paused(job_id):
            update_job(job_id, status="paused", speed="", eta="")
        else:
            cached_info.pop(job_id, None)
            record_completion("error", error=strip_ansi(str(exc)))
    finally:
        with jobs_lock:
            cancelled_ids.discard(job_id)
            paused_ids.discard(job_id)
            auto_resume_ids.discard(job_id)


def worker_loop() -> None:
    while True:
        with work_cond:
            while not work_queue:
                work_cond.wait()
            job_id = work_queue.popleft()
        try:
            run_download(job_id)
        except Exception:
            pass


def list_downloads() -> list[dict]:
    files = []
    for entry in DOWNLOADS_DIR.rglob("*"):
        if not entry.is_file() or entry.name.startswith("."):
            continue
        if entry.suffix.lower() in {".part", ".ytdl", ".tmp"}:
            continue
        stat = entry.stat()
        files.append(
            {
                "name": entry.relative_to(DOWNLOADS_DIR).as_posix(),
                "size": stat.st_size,
                "mtime": stat.st_mtime,
            }
        )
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
                playlist_title = str(item.get("playlist_title") or "").strip()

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
                    "playlist_title": playlist_title,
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
                    enqueue_job_unlocked(job["id"])
                added.append(job)
            if not added:
                self.send_json({"error": "No valid URLs to queue."}, 400)
                return
            self.send_json({"added": added}, 201)

        elif parsed.path == "/api/queue/cancel":
            job_id = str(body.get("id") or "").strip()
            result = cancel_job(job_id)
            if result == "missing":
                self.send_json({"error": "Job not found."}, 404)
                return
            if result == "merging":
                self.send_json({"error": "Cannot cancel while merging."}, 409)
                return
            with jobs_lock:
                self.send_json({"ok": True, "jobs": list(jobs)})

        elif parsed.path == "/api/queue/cancel-all":
            self.send_json({"jobs": cancel_all_jobs()})

        elif parsed.path == "/api/queue/pause":
            job_id = str(body.get("id") or "").strip()
            result = pause_job(job_id)
            if result == "missing":
                self.send_json({"error": "Job not found."}, 404)
                return
            if result == "invalid":
                self.send_json({"error": "Cannot pause job in its current state."}, 409)
                return
            with jobs_lock:
                self.send_json({"ok": True, "jobs": list(jobs)})

        elif parsed.path == "/api/queue/resume":
            job_id = str(body.get("id") or "").strip()
            result = resume_job(job_id)
            if result == "missing":
                self.send_json({"error": "Job not found."}, 404)
                return
            if result == "invalid":
                self.send_json({"error": "Job is not paused."}, 409)
                return
            with jobs_lock:
                self.send_json({"ok": True, "jobs": list(jobs)})

        elif parsed.path == "/api/queue/pause-all":
            self.send_json({"jobs": pause_all_jobs()})

        elif parsed.path == "/api/queue/resume-all":
            self.send_json({"jobs": resume_all_jobs()})

        elif parsed.path == "/api/queue/prioritize":
            job_id = str(body.get("id") or "").strip()
            result = prioritize_job(job_id)
            if result == "missing":
                self.send_json({"error": "Job not found."}, 404)
                return
            if result == "invalid":
                self.send_json({"error": "Cannot prioritize job in its current state."}, 409)
                return
            with jobs_lock:
                self.send_json({"ok": True, "jobs": list(jobs)})

        elif parsed.path == "/api/history/clear":
            section = str(body.get("section") or "all")
            if section not in {"all", "done", "error"}:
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
