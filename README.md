# ClipBox

**A simple, local video and audio downloader.**

ClipBox lets you download public videos, audio, and playlists through a clean web interface — without using command-line download tools yourself. It runs on your computer, uses [yt-dlp](https://github.com/yt-dlp/yt-dlp) to fetch media, and saves completed downloads directly to a local folder.

## Why I Built This

ClipBox started as a hands-on project to learn and get more comfortable with **Google Antigravity** and its AI-assisted development workflow. I wanted to explore the tool, understand how it could fit into my development process, and use it to build something practical from scratch.

## Features

- **Video and audio downloads** — choose MP4, MKV, or WebM for video, and MP3, M4A, WAV, or FLAC for audio.
- **Quality selection** — choose the best available video quality or a specific available resolution; audio quality can be selected from 128 to 320 kbps.
- **Playlist support** — preview playlist items and choose which ones to download.
- **Download queue** — add downloads to a sequential queue and follow progress, speed, estimated time remaining, and processing status.
- **Downloads manager** — view saved files and their sizes, open the downloads folder, and delete files from inside the app.
- **Quick presets** — get started with common video and audio format combinations.
- **Convenient controls** — paste a link from your clipboard and switch between dark and light themes.
- **Local-first by design** — the app runs on `127.0.0.1`; downloaded media is saved on your own device.

ClipBox uses `yt-dlp`, so supported websites depend on its current site support. The interface currently highlights YouTube, Instagram, TikTok, Dailymotion, Vimeo, and X (Twitter).

## Tech Stack

| Part | Technology |
| --- | --- |
| Frontend | React 19, Vite 8, Tailwind CSS 4 |
| UI | Radix UI primitives, Lucide React |
| Backend | Python 3 standard library (`http.server`, `threading`, `queue`) |
| Media extraction | yt-dlp |
| Media processing | FFmpeg |

## Requirements

ClipBox is currently set up for Windows and requires:

- **Python 3.10 or later**
- **Node.js 20.19+ or 22.12+**, with npm
- **FFmpeg**, installed and available on your system `PATH`

FFmpeg is used to combine video and audio streams and to convert audio into your selected format.

## Getting Started

### 1. Clone the repository

```bash
git clone https://github.com/litikaswani-dev/ClipBox.git
cd ClipBox
```

### 2. Set up the Python environment

```bash
python -m venv .venv
.venv\Scripts\python.exe -m pip install --upgrade pip
.venv\Scripts\python.exe -m pip install -r requirements.txt
```

### 3. Install frontend dependencies and build the interface

```bash
npm ci
npm run build
```

### 4. Launch ClipBox

```bash
start.bat
```

The launcher starts the local Python server and opens ClipBox in your browser at:

```text
http://127.0.0.1:8000
```

You can also start the backend manually:

```bash
.venv\Scripts\python.exe app.py
```

## How to Use

1. Paste a public video or playlist URL into the input field, or use the **Paste** button.
2. Select **Fetch** to load the available media information.
3. For a playlist, select the items you want to download. For a single video, review its details and available resolutions.
4. Choose **Video** or **Audio**, then select the output format and quality.
5. Select **Add to Queue** and monitor the download in the queue panel.
6. Find completed files in the **Downloads** tab or open the downloads folder directly from the app.

## Development

For frontend development, start the Python backend in one terminal:

```bash
.venv\Scripts\python.exe app.py --no-browser
```

Then start the Vite development server in another terminal:

```bash
npm run dev
```

Open the local URL printed by Vite (usually `http://localhost:5173`). The Vite development server proxies `/api` requests to the Python backend at `http://127.0.0.1:8000`.

To create a production frontend build:

```bash
npm run build
```

## Downloads and Local Data

- Completed media files are saved in the project's `downloads/` directory.
- The backend only listens on `127.0.0.1`, so the web interface is intended for use on the same computer.
- ClipBox does not send downloaded media to a ClipBox-hosted server. `yt-dlp` retrieves media from the source website through your own internet connection.
- The download queue is held in memory and is cleared when the application is restarted. Completed files remain in the `downloads/` folder.
- Filenames are cleaned for Windows compatibility, and duplicate filenames are automatically renamed rather than overwritten.

## Troubleshooting

**The app says the Python environment is missing.**

Create the `.venv` environment and install the Python requirements using the commands in [Getting Started](#getting-started).

**The app says the frontend build is missing.**

Run `npm ci` and `npm run build` from the project directory, then launch `start.bat` again.

**Downloads fail while merging or converting media.**

Check that FFmpeg is installed and that `ffmpeg -version` works in a new terminal window.

**A link cannot be fetched.**

The source website may not be supported or may have changed how it serves content. You can also update `yt-dlp` inside the virtual environment:

```bash
.venv\Scripts\python.exe -m pip install --upgrade yt-dlp
```

## Responsible Use

Only download content that you own, have permission to download, or are otherwise legally allowed to use. Respect copyright and the terms of service of the websites you access.
