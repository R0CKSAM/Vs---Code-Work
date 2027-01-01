"""One coalescing, event-driven CPU training job for the local India TV preview."""
import logging
from pathlib import Path
import os
import subprocess
from threading import Lock, Thread

ROOT = Path(__file__).resolve().parents[1]
PYTHON = ROOT / "instance/forecast-env" / ("Scripts/python.exe" if os.name=="nt" else "bin/python")
log = logging.getLogger(__name__)


def run(snapshot):
    folder = snapshot.parent / "forecasts"
    folder.mkdir(exist_ok=True)
    with (folder / "worker.log").open("ab") as stream:
        subprocess.run([str(PYTHON), "-B", "-m", "preview_8850.train_india",
                        "--snapshot", str(snapshot.resolve())], check=True,
                       stdout=stream, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                       cwd=ROOT, timeout=1800, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def attach(uploads):
    if not PYTHON.is_file():
        return
    lock = Lock()
    running = pending = False

    def process():
        nonlocal pending, running
        while True:
            with lock:
                if not pending:
                    running = False
                    return
                pending = False
            try:
                run(uploads.snapshot)
            except (OSError, subprocess.SubprocessError):
                log.exception("India TV training failed. Historical estimates remain available.")

    def queue():
        nonlocal pending, running
        with lock:
            pending = True
            if not running:
                running = True
                try:
                    Thread(target=process, name="IndiaTV-training", daemon=True).start()
                except RuntimeError:
                    running = False
                    log.exception("Could not start India TV training")

    uploads.on_publish = queue
    if uploads.snapshot.is_file():
        queue()  # Recover missed work after restart. Exact snapshots are reused.
