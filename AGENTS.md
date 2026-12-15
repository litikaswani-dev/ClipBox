# ClipBox — AGENTS.md

## Overview
ClipBox is a simple, beginner-friendly local web app for downloading public videos and audio (including playlists) into `downloads/` using Python and `yt-dlp`.

## Tech Stack
- **Python 3** (standard library only: `http.server`, `threading`, `queue`, `json`, `pathlib`, `re`, `os`, `webbrowser`)
- **yt-dlp** (inside `.venv`, listed in `requirements.txt`)
- **ffmpeg** (external system binary used by `yt-dlp` for merging and audio extraction)
- **Frontend**: Single-file `index.html` with vanilla HTML, CSS, and JavaScript
- **Launcher**: `start.bat` (Windows one-click launch using `.venv\Scripts\python.exe`)

## Simplicity Rules
- No frontend frameworks (no React, Vue, Tailwind, bundlers, or `node_modules`).
- No heavy Python frameworks (no Flask, FastAPI, Django) — use built-in `http.server`.
- Keep all UI markup, styles, and JS inside `index.html`.
- Keep backend logic readable and well-commented inside `app.py`.
- Avoid adding extra pip dependencies unless strictly required and approved.

## Folder & File Rules
- `app.py` — Local HTTP server, API endpoints, sequential download queue, `yt-dlp` hooks.
- `index.html` — Single-file web UI (dark/light toggle, fetch preview, queue progress, downloads list).
- `start.bat` — Runs `.venv\Scripts\python.exe app.py` and opens the browser.
- `requirements.txt` — Python dependencies (`yt-dlp`).
- `downloads/` — Output folder for downloaded media only (git-ignored).
- `.venv/` — Local Python virtual environment (git-ignored).

## Safety & Conventions
- Bind server to `127.0.0.1` only (local-only app; GitHub Pages is static demo/docs only).
- Sanitize filenames for Windows and auto-rename on conflict (`Title.ext` → `Title (1).ext`).
- Validate every file path on delete so nothing outside `downloads/` can ever be touched.
- Process downloads sequentially in a single background worker thread.
- Ask before running commands that install packages or modify system state.
