"""Tests for persistent download history and smart folder organization in app.py."""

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
            app.cancelled_ids.clear()
            app.paused_ids.clear()
            app.auto_resume_ids.clear()
            app.work_queue.clear()
        with app.history_lock:
            app.history_entries.clear()

    def tearDown(self):
        app.DATA_DIR = self.orig_data_dir
        app.HISTORY_FILE = self.orig_history_file
        app.DOWNLOADS_DIR = self.orig_downloads_dir
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_save_load_round_trip_and_file_exists(self):
        videos_dir = app.DOWNLOADS_DIR / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        media = videos_dir / "Sample.mp4"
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
                "filename": "videos/Sample.mp4",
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

    def test_smart_folder_routing_and_path_safety(self):
        self.assertEqual(app.target_subdir("video").as_posix(), "videos")
        self.assertEqual(app.target_subdir("audio").as_posix(), "audio")
        self.assertEqual(
            app.target_subdir("video", "My: Cool/Playlist?").as_posix(),
            "playlists/My CoolPlaylist",
        )

        nested = app.DOWNLOADS_DIR / "playlists" / "Mix" / "Track.mp3"
        nested.parent.mkdir(parents=True, exist_ok=True)
        nested.write_bytes(b"mp3")
        root_file = app.DOWNLOADS_DIR / "Legacy.mp4"
        root_file.write_bytes(b"mp4")

        self.assertEqual(app.resolve_download_file("playlists/Mix/Track.mp3"), nested.resolve())
        self.assertEqual(app.resolve_download_file("Legacy.mp4"), root_file.resolve())
        self.assertIsNone(app.resolve_download_file("../app.py"))
        self.assertIsNone(app.resolve_download_file(r"..\app.py"))
        self.assertIsNone(app.resolve_download_file("/etc/passwd"))

        listed = {f["name"] for f in app.list_downloads()}
        self.assertEqual(listed, {"playlists/Mix/Track.mp3", "Legacy.mp4"})

    def test_run_download_organizes_into_subfolders_and_history(self):
        jobs = [
            {
                "id": "vid1",
                "url": "https://example.com/v",
                "title": "My Video",
                "playlist_title": "",
                "mode": "video",
                "quality": "720",
                "format": "mp4",
                "status": "queued",
                "percent": 0,
                "speed": "",
                "eta": "",
                "filename": "",
                "error": "",
            },
            {
                "id": "pl1",
                "url": "https://example.com/p1",
                "title": "Track One",
                "playlist_title": "Road Trip",
                "mode": "audio",
                "quality": "192",
                "format": "mp3",
                "status": "queued",
                "percent": 0,
                "speed": "",
                "eta": "",
                "filename": "",
                "error": "",
            },
        ]
        with app.jobs_lock:
            app.jobs.extend(jobs)

        class FakeYDL:
            def __init__(self, opts):
                self.opts = opts

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def extract_info(self, url, download=True):
                ext = "mp3" if "p1" in url else "mp4"
                out = Path(self.opts["outtmpl"].replace("%(ext)s", ext))
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(b"data")
                return {"requested_downloads": [{"filepath": str(out)}]}

        with patch.object(app.yt_dlp, "YoutubeDL", FakeYDL):
            app.run_download("vid1")
            app.run_download("pl1")

        with app.jobs_lock:
            self.assertEqual(app.jobs, [])

        self.assertTrue((app.DOWNLOADS_DIR / "videos" / "My Video.mp4").is_file())
        self.assertTrue((app.DOWNLOADS_DIR / "playlists" / "Road Trip" / "Track One.mp3").is_file())

        entries = app.get_history_with_status()
        self.assertEqual(len(entries), 2)
        self.assertEqual(entries[0]["filename"], "playlists/Road Trip/Track One.mp3")
        self.assertEqual(entries[0]["playlist_title"], "Road Trip")
        self.assertTrue(entries[0]["file_exists"])
        self.assertEqual(entries[1]["filename"], "videos/My Video.mp4")
        self.assertTrue(entries[1]["file_exists"])

    def test_cancel_queued_and_downloading_jobs_and_cleanup(self):
        queued_job = {
            "id": "q1",
            "url": "https://example.com/q1",
            "title": "Queued",
            "playlist_title": "",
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
        merging_job = dict(queued_job, id="m1", status="merging")
        active_job = dict(queued_job, id="d1", title="Active Video", status="queued")
        with app.jobs_lock:
            app.jobs.extend([queued_job, merging_job, active_job])

        with patch.object(app, "schedule_job_removal", side_effect=app.remove_job):
            self.assertEqual(app.cancel_job("q1"), "ok")
            self.assertEqual(app.cancel_job("m1"), "merging")
            self.assertEqual(app.cancel_job("missing"), "missing")

            app.run_download("q1")
            self.assertEqual(app.get_history_with_status(), [])

            class CancellingYDL:
                def __init__(self, opts):
                    self.opts = opts

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def extract_info(self, url, download=True):
                    part = Path(self.opts["outtmpl"].replace("%(ext)s", "mp4.part"))
                    part.parent.mkdir(parents=True, exist_ok=True)
                    part.write_bytes(b"partial")
                    self.opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 10, "total_bytes": 100})
                    assert app.cancel_job("d1") == "ok"
                    self.opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 20, "total_bytes": 100})
                    return {}

            with patch.object(app.yt_dlp, "YoutubeDL", CancellingYDL):
                app.run_download("d1")

        self.assertFalse((app.DOWNLOADS_DIR / "videos" / "Active Video.mp4.part").exists())
        self.assertFalse((app.DOWNLOADS_DIR / "videos").exists())
        self.assertEqual(app.get_history_with_status(), [])
        with app.jobs_lock:
            self.assertEqual([j["id"] for j in app.jobs], ["m1"])

    def test_cancel_all_jobs(self):
        with app.jobs_lock:
            app.jobs.extend([
                {"id": "1", "status": "queued"},
                {"id": "2", "status": "downloading"},
                {"id": "3", "status": "merging"},
            ])
        with patch.object(app, "schedule_job_removal"):
            remaining = app.cancel_all_jobs()
        self.assertEqual(
            [(j["id"], j["status"]) for j in remaining],
            [("1", "cancelled"), ("2", "cancelling"), ("3", "merging")],
        )

    def test_pause_resume_and_cancel_paused_job(self):
        job = {
            "id": "p1",
            "url": "https://example.com/p1",
            "title": "Long Video",
            "playlist_title": "",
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

        class PausingYDL:
            def __init__(self, opts):
                self.opts = opts

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def extract_info(self, url, download=True):
                part = Path(self.opts["outtmpl"].replace("%(ext)s", "mp4.part"))
                part.parent.mkdir(parents=True, exist_ok=True)
                part.write_bytes(b"half")
                self.opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 50, "total_bytes": 100})
                assert app.pause_job("p1") == "ok"
                self.opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 60, "total_bytes": 100})
                return {}

        with patch.object(app.yt_dlp, "YoutubeDL", PausingYDL):
            app.run_download("p1")

        paused = app.get_job("p1")
        self.assertEqual(paused["status"], "paused")
        self.assertEqual(paused["percent"], 50.0)
        self.assertEqual(paused["stem"], "Long Video")
        self.assertTrue((app.DOWNLOADS_DIR / "videos" / "Long Video.mp4.part").is_file())

        self.assertEqual(app.resume_job("p1"), "ok")
        resumed = app.get_job("p1")
        self.assertEqual(resumed["status"], "queued")
        self.assertEqual(resumed["stem"], "Long Video")

        # Cancel while paused should clean up .part files and schedule removal
        app.pause_job("p1")
        with patch.object(app, "schedule_job_removal", side_effect=app.remove_job):
            self.assertEqual(app.cancel_job("p1"), "ok")
        self.assertFalse((app.DOWNLOADS_DIR / "videos" / "Long Video.mp4.part").exists())
        self.assertIsNone(app.get_job("p1"))

    def test_clear_history_all_and_bulk_pause_resume(self):
        app.append_history({"id": "1", "status": "done", "filename": ""})
        app.append_history({"id": "2", "status": "error", "filename": ""})
        self.assertEqual(app.clear_history("all"), [])

        with app.jobs_lock:
            app.jobs.extend([
                {"id": "a", "status": "downloading"},
                {"id": "b", "status": "queued"},
                {"id": "c", "status": "merging"},
            ])
            app.work_queue.append("b")

        app.pause_all_jobs()
        with app.jobs_lock:
            self.assertEqual([(j["id"], j["status"]) for j in app.jobs], [("a", "pausing"), ("b", "paused"), ("c", "merging")])
            self.assertEqual(list(app.work_queue), [])

        app.resume_all_jobs()
        with app.jobs_lock:
            self.assertEqual([(j["id"], j["status"]) for j in app.jobs], [("a", "pausing"), ("b", "queued"), ("c", "merging")])
            self.assertEqual(list(app.work_queue), ["b"])

    def test_prioritize_job_auto_pauses_active_and_resumes_after(self):
        def make_job(jid, title, status="queued"):
            return {
                "id": jid,
                "url": f"https://example.com/{jid}",
                "title": title,
                "playlist_title": "",
                "mode": "video",
                "quality": "720",
                "format": "mp4",
                "status": status,
                "percent": 0,
                "speed": "",
                "eta": "",
                "filename": "",
                "error": "",
            }

        j1 = make_job("j1", "First")
        j2 = make_job("j2", "Second")
        with app.jobs_lock:
            app.jobs.extend([j1, j2])
            app.enqueue_job_unlocked("j1")
            app.enqueue_job_unlocked("j2")

        seen_opts = []
        order = []

        class PriorityYDL:
            def __init__(self, opts):
                self.opts = opts
                seen_opts.append(opts)

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def extract_info(self, url, download=True):
                if url.endswith("/j1") and "j2" not in order:
                    self.opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 25, "total_bytes": 100})
                    assert app.prioritize_job("j2") == "ok"
                    self.opts["progress_hooks"][0]({"status": "downloading", "downloaded_bytes": 30, "total_bytes": 100})
                    return {}
                order.append(url.rsplit("/", 1)[-1])
                out = Path(self.opts["outtmpl"].replace("%(ext)s", "mp4"))
                out.parent.mkdir(parents=True, exist_ok=True)
                out.write_bytes(b"done")
                return {"requested_downloads": [{"filepath": str(out)}]}

        with patch.object(app.yt_dlp, "YoutubeDL", PriorityYDL):
            while app.work_queue:
                jid = app.work_queue.popleft()
                app.run_download(jid)

        self.assertEqual(order, ["j2", "j1"])
        self.assertTrue(all(o["concurrent_fragment_downloads"] == 4 for o in seen_opts))
        self.assertTrue(all(o["http_chunk_size"] == 1048576 for o in seen_opts))


if __name__ == "__main__":
    unittest.main()
