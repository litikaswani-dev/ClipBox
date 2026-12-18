"""Tests for persistent download history in app.py."""

import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import app


class HistoryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.orig_data_dir = app.DATA_DIR
        self.orig_history_file = app.HISTORY_FILE
        self.orig_downloads_dir = app.DOWNLOADS_DIR

        app.DATA_DIR = self.tmp / "data"
        app.HISTORY_FILE = app.DATA_DIR / "history.json"
        app.DOWNLOADS_DIR = self.tmp / "downloads"
        app.DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
        with app.jobs_lock:
            app.jobs.clear()
        with app.history_lock:
            app.history_entries.clear()

    def tearDown(self):
        app.DATA_DIR = self.orig_data_dir
        app.HISTORY_FILE = self.orig_history_file
        app.DOWNLOADS_DIR = self.orig_downloads_dir
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_save_load_round_trip_and_file_exists(self):
        media = app.DOWNLOADS_DIR / "Sample.mp4"
        media.write_bytes(b"ok")

        app.append_history(
            {
                "id": "1111aaaa",
                "url": "https://example.com/1",
                "title": "Sample",
                "mode": "video",
                "quality": "1080",
                "format": "mp4",
                "status": "done",
                "filename": "Sample.mp4",
                "error": "",
                "completed_at": "2026-12-18T12:00:00",
            }
        )

        with app.history_lock:
            app.history_entries.clear()
        app.load_history()

        entries = app.get_history_with_status()
        self.assertEqual(len(entries), 1)
        self.assertTrue(entries[0]["file_exists"])

        media.unlink()
        entries_after = app.get_history_with_status()
        self.assertFalse(entries_after[0]["file_exists"])

    def test_corrupt_history_is_quarantined(self):
        app.DATA_DIR.mkdir(parents=True, exist_ok=True)
        app.HISTORY_FILE.write_text("{not valid json", encoding="utf-8")

        app.load_history()
        self.assertFalse(app.HISTORY_FILE.exists())
        quarantined = list(app.DATA_DIR.glob("history.corrupt-*.json"))
        self.assertEqual(len(quarantined), 1)
        self.assertEqual(app.get_history_with_status(), [])

    def test_clear_history_by_section(self):
        app.append_history({"id": "1", "status": "done", "filename": ""})
        app.append_history({"id": "2", "status": "error", "filename": ""})

        remaining = app.clear_history("done")
        self.assertEqual([e["id"] for e in remaining], ["2"])

        remaining = app.clear_history("error")
        self.assertEqual(remaining, [])

    def test_run_download_removes_job_and_appends_history(self):
        job = {
            "id": "job12345",
            "url": "https://example.com/v",
            "title": "My Video",
            "mode": "video",
            "quality": "720",
            "format": "mp4",
            "status": "queued",
            "percent": 0,
            "speed": "",
            "eta": "",
            "filename": "",
            "error": "",
        }
        with app.jobs_lock:
            app.jobs.append(job)

        class FakeYDL:
            def __init__(self, opts):
                self.opts = opts

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def extract_info(self, url, download=True):
                out = app.DOWNLOADS_DIR / "My Video.mp4"
                out.write_bytes(b"video")
                return {"requested_downloads": [{"filepath": str(out)}]}

        with patch.object(app.yt_dlp, "YoutubeDL", FakeYDL):
            app.run_download("job12345")

        with app.jobs_lock:
            self.assertEqual(app.jobs, [])
        entries = app.get_history_with_status()
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["status"], "done")
        self.assertEqual(entries[0]["filename"], "My Video.mp4")
        self.assertTrue(entries[0]["file_exists"])


if __name__ == "__main__":
    unittest.main()
