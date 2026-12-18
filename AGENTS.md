# ClipBox — AGENTS.md

## Overview
ClipBox is a simple, beginner-friendly local web app for downloading public videos and audio (including playlists) into `downloads/` using Python, `yt-dlp`, and React (via Vite).

## Tech Stack
- **Python 3** (standard library only: `http.server`, `threading`, `queue`, `json`, `pathlib`, `re`, `os`, `webbrowser`)
- **yt-dlp** (inside `.venv`, listed in `requirements.txt`)
- **ffmpeg** (external system binary used by `yt-dlp` for merging and audio extraction)
- **Frontend**: React + Vite (vanilla CSS, no Tailwind/UI component frameworks)
- **Launcher**: `start.bat` (Windows one-click launch using `.venv\Scripts\python.exe`)

## Simplicity Rules
- No heavy Python frameworks (no Flask, FastAPI, Django) — use built-in `http.server`.
- Keep backend logic readable and well-commented inside `app.py`.
- Keep React components small, clean, and inside `src/` with plain CSS.
- Avoid adding extra pip or npm dependencies unless strictly required and approved.

## Folder & File Rules
- `app.py` — Local HTTP server, API endpoints, sequential download queue, `yt-dlp` hooks; serves built `dist/`.
- `src/` — React UI (dark/light toggle, fetch preview, playlist picker, queue progress, downloads list).
- `dist/` — Production build output from `npm run build` (git-ignored).
- `index.html`, `package.json`, `vite.config.js` — Vite React configuration.
- `start.bat` — Runs `.venv\Scripts\python.exe app.py` and opens the browser.
- `requirements.txt` — Python dependencies (`yt-dlp`).
- `downloads/` — Output folder for downloaded media only (git-ignored).
- `data/` — Persistent download history (`history.json`, git-ignored).
- `.venv/` — Local Python virtual environment (git-ignored).

## Safety & Conventions
- Bind server to `127.0.0.1` only (local-only app; GitHub Pages is static demo/docs only).
- Sanitize filenames for Windows and auto-rename on conflict (`Title.ext` → `Title (1).ext`).
- Validate every file path on delete so nothing outside `downloads/` can ever be touched.
- Process downloads sequentially in a single background worker thread.
- Ask before running commands that install packages or modify system state.
