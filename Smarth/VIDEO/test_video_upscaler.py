"""Short integration checks; artifacts live only in VIDEO temporary folders."""
import subprocess
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import video_upscaler as app


class ResizeModel:
    def enhance(self, frame, outscale):
        return cv2.resize(frame, None, fx=outscale, fy=outscale), None


class PipelineTests(unittest.TestCase):
    def test_dimensions(self):
        self.assertEqual(app.dimensions(640, 360, "2x"), (1280, 720))
        self.assertEqual(app.dimensions(360, 640, "1080p"), (1080, 1920))
        with self.assertRaises(ValueError):
            app.dimensions(3840, 2160, "1080p")

    def test_audio_export_and_cancel(self):
        ff = app.ffmpeg_path()
        with tempfile.TemporaryDirectory(dir=app.BASE) as tmp:
            folder = Path(tmp)
            source = folder / "source.mp4"
            subprocess.run([ff, "-v", "error", "-f", "lavfi", "-i",
                "testsrc2=size=64x48:rate=5:duration=1", "-f", "lavfi", "-i",
                "sine=frequency=440:duration=1", "-c:v", "libx264", "-c:a", "aac",
                "-shortest", str(source)], check=True, creationflags=app.CREATE_FLAGS)
            settings = dict(source=str(source), destination=str(folder / "output.mp4"),
                model=next(iter(app.MODELS)), tile=128, device="CPU", scale="2x",
                preset="fast", crf=18, audio=True, preview_every=2)
            events = []
            with patch.object(app, "make_model", return_value=ResizeModel()):
                app.VideoJob(settings, lambda k, v: events.append((k, v)), threading.Event()).run()
            video = cv2.VideoCapture(settings["destination"])
            try:
                self.assertEqual(int(video.get(cv2.CAP_PROP_FRAME_COUNT)), 5)
                self.assertEqual(int(video.get(cv2.CAP_PROP_FRAME_WIDTH)), 128)
                self.assertEqual(int(video.get(cv2.CAP_PROP_FRAME_HEIGHT)), 96)
            finally:
                video.release()
            subprocess.run([ff, "-v", "error", "-i", settings["destination"],
                "-map", "0:a:0", "-f", "null", "-"], check=True,
                creationflags=app.CREATE_FLAGS, stdout=subprocess.DEVNULL)
            self.assertTrue(any(k == "preview" for k, _ in events))
            settings["destination"] = str(folder / "cancelled.mp4")
            cancel = threading.Event()
            def emit(kind, value):
                if kind == "progress":
                    cancel.set()
            with patch.object(app, "make_model", return_value=ResizeModel()):
                with self.assertRaises(app.Cancelled):
                    app.VideoJob(settings, emit, cancel).run()
            self.assertFalse(Path(settings["destination"]).exists())
            self.assertFalse(list(folder.glob(".video-enhance-*")))


if __name__ == "__main__":
    unittest.main()
