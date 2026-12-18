# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Everyday desktop users who want a simple, ad-free local tool to save public videos and audio from links without using terminal commands.

## Product Purpose

ClipBox lets users paste a public video or playlist URL, inspect actual available qualities and formats, and download video or audio cleanly into a local `downloads/` folder with live progress feedback. Success means a beginner can save the exact format and quality they want reliably without ads, popups, or CLI flags.

## Positioning

100% local and private — runs on `127.0.0.1` using the user's own `yt-dlp` and `ffmpeg`. Unlike online downloader sites, there are no ads, no third-party servers, no upload/download middlemen, and no tracking.

## Operating Context

- Desktop Windows environment (launched via `start.bat` using `.venv\Scripts\python.exe app.py`).
- Downloads land directly in the project's `downloads/` folder.
- GitHub Pages is reserved for a static landing page/docs only — the downloader app itself always runs locally.

## Capabilities and Constraints

- Supports single public videos and playlists (whole playlist or selected items) across sites supported by `yt-dlp`.
- Output formats: video (`MP4`, `MKV`, `WebM`) and audio (`MP3`, `M4A`, `WAV`, `FLAC`).
- Sequential background download queue with live progress (percentage, speed, ETA, status).
- Downloads management inside the UI (list files, sizes, refresh, open folder, delete with confirmation).
- Persistent download history (`data/history.json`) recording completed and failed downloads with search, re-download/retry, locate, and manual clear.
- Local-only binding (`127.0.0.1`), Windows-safe filenames with auto-rename on conflict (`Title (1).ext`), and strict path validation so deletes can never touch files outside `downloads/`.
- Python backend stays on the standard library (`http.server`) plus `yt-dlp` and `ffmpeg`.
- Keep the repository easy for beginners to clone, set up, and share.

## Brand Commitments

- Name: **ClipBox**.
- Tone: plain, calm, beginner-friendly, zero hype.

## Evidence on Hand

- Working local backend ([app.py](app.py)), React + Vite frontend ([src/App.jsx](src/App.jsx)), and Windows launcher ([start.bat](start.bat)).
- No public landing page, user testimonials, or benchmarks exist yet (do not invent any).

## Product Principles

1. **Local & private by default** — never route user links or media through third-party servers.
2. **Beginner-first clarity** — paste link, see real options, click once, watch clear progress.
3. **Safety without friction** — protect filenames and delete boundaries automatically without confusing warnings.
4. **Easy to share and run** — keep setup minimal, documented, and predictable for non-experts.

## Accessibility & Inclusion

- Standard keyboard navigation and clear focus states across all interactive controls.
- Strong text contrast in both dark and light modes.
