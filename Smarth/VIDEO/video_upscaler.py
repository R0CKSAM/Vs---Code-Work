"""Desktop Real-ESRGAN video enhancer. All UI updates run on the Tk thread."""
import os
import sys
import types
import math
import queue
import shutil
import subprocess
import tempfile
import threading
import time
from fractions import Fraction
from pathlib import Path
# Initialize native PyTorch DLLs on the main thread before OpenCV and Tk.
# Deferring this until an enhancement worker starts can fail on Windows.
import torch

import tkinter as tk
from tkinter import ttk, filedialog, messagebox

BASE = Path(__file__).resolve().parent
# Optional FFmpeg packages are installed locally; see README.md.
sys.path.insert(0, str(BASE / "packages"))
import cv2
import numpy as np
from PIL import Image, ImageTk

MODELS = {
    "General · highest detail": ("RealESRGAN_x4plus.pth", 4, 23, "v0.1.0"),
    "Anime · faster": ("RealESRGAN_x4plus_anime_6B.pth", 4, 6, "v0.2.2.4"),
    "General · native 2x": ("RealESRGAN_x2plus.pth", 2, 23, "v0.2.1"),
}
SCALES = ("2x", "3x", "4x", "1080p", "1440p", "2160p (4K)")
CREATE_FLAGS = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


class Cancelled(Exception):
    pass


def ffmpeg_path():
    local = BASE / "bin" / "ffmpeg.exe"
    if local.is_file():
        return str(local)
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError, RuntimeError):
        raise RuntimeError("FFmpeg is missing. See VIDEO/README.md for the local install command.")


def dimensions(width, height, choice):
    if choice.endswith("x"):
        factor = int(choice[0])
    else:
        # Fit landscape OR portrait within the selected display resolution.
        short = int(choice.split("p")[0])
        factor = min(short / min(width, height), (short * 16 / 9) / max(width, height))
        if factor < 1:
            raise ValueError("This resolution would downscale the source. Choose a larger target or 2x.")
    return max(2, round(width * factor / 2) * 2), max(2, round(height * factor / 2) * 2)


def read_exact(stream, count):
    data = bytearray()
    while len(data) < count:
        chunk = stream.read(count - len(data))
        if not chunk:
            break
        data.extend(chunk)
    if data and len(data) != count:
        raise RuntimeError("The decoder returned an incomplete frame.")
    return data


def make_model(name, tile, device, emit):
    # BasicSR uses an import removed from recent torchvision versions.
    import torchvision.transforms.functional as functional
    compat = types.ModuleType("torchvision.transforms.functional_tensor")
    compat.rgb_to_grayscale = functional.rgb_to_grayscale
    sys.modules.setdefault("torchvision.transforms.functional_tensor", compat)
    from basicsr.archs.rrdbnet_arch import RRDBNet
    from basicsr.utils.download_util import load_file_from_url
    from realesrgan import RealESRGANer
    filename, scale, blocks, release = MODELS[name]
    model_path = BASE / "weights" / filename
    existing = BASE.parent / "weights" / filename
    if not model_path.exists() and existing.exists():
        model_path = existing
    if not model_path.exists():
        emit("log", "Downloading model weights (first run only)…")
        model_path = load_file_from_url(
            f"https://github.com/xinntao/Real-ESRGAN/releases/download/{release}/{filename}",
            model_dir=str(BASE / "weights"), file_name=filename, progress=True)
    cuda = device != "CPU" and torch.cuda.is_available()
    if device == "CUDA" and not cuda:
        raise RuntimeError("CUDA is unavailable. Choose Auto or CPU.")
    emit("log", f"Device: {torch.cuda.get_device_name(0) if cuda else 'CPU (can be very slow)'}")
    model = RRDBNet(num_in_ch=3, num_out_ch=3, num_feat=64,
                    num_block=blocks, num_grow_ch=32, scale=scale)
    return RealESRGANer(scale=scale, model_path=str(model_path), model=model,
                       tile=tile, tile_pad=10, pre_pad=0, half=cuda,
                       device=torch.device("cuda:0" if cuda else "cpu"))


class VideoJob:
    def __init__(self, settings, emit, cancel):
        self.s, self.emit, self.cancel = settings, emit, cancel
        self.processes = []
        self.lock = threading.Lock()

    def stop(self):
        self.cancel.set()
        with self.lock:
            for process in self.processes:
                if process.poll() is None:
                    process.terminate()

    def spawn(self, args, **kwargs):
        with self.lock:
            if self.cancel.is_set():
                raise Cancelled()
            p = subprocess.Popen(args, creationflags=CREATE_FLAGS, **kwargs)
            self.processes.append(p)
            return p

    def check(self):
        if self.cancel.is_set():
            raise Cancelled()


    def run(self):
        source = Path(self.s["source"])
        if not source.is_dir():
            return self.run_video()

        output = Path(self.s["destination"])
        output.mkdir(parents=True, exist_ok=True)

        extensions = {
            ".mp4", ".mkv", ".avi", ".mov", ".webm",
            ".m4v", ".wmv", ".mts", ".m2ts", ".mpeg",
            ".mpg", ".flv", ".ts", ".3gp"
        }

        videos = sorted(
            p for p in source.iterdir()
            if p.is_file() and p.suffix.lower() in extensions
        )

        if not videos:
            raise ValueError("No supported videos found.")

        saved = failed = skipped = 0
        self.emit("log", f"Found {len(videos)} videos.")

        for index, video in enumerate(videos, 1):
            self.check()
            target = output / (video.name + "_enhanced.mp4")

            self.emit("log", f"[{index}/{len(videos)}] {video.name}")
            self.emit("status", f"Video {index}/{len(videos)}")

            if target.exists():
                skipped += 1
                self.emit("log", "Skipped existing output.")
                continue

            self.s["source"] = str(video)
            self.s["destination"] = str(target)

            try:
                self.run_video()
                saved += 1
            except Cancelled:
                raise
            except Exception as exc:
                self.check()
                failed += 1
                self.emit("log", f"FAILED: {video.name} - {exc}")
            finally:
                with self.lock:
                    for process in self.processes:
                        if process.poll() is None:
                            process.kill()
                        process.wait()
                    self.processes.clear()

        return f"Batch finished: {saved} saved, {failed} failed, {skipped} skipped"

    def run_video(self):
        s = self.s
        ff = ffmpeg_path()
        source, destination = Path(s["source"]), Path(s["destination"])
        # OpenCV supplies orientation-aware geometry; FFmpeg decodes frames.
        capture = cv2.VideoCapture(str(source))
        try:
            ok, first = capture.read()
            fps = capture.get(cv2.CAP_PROP_FPS)
            count = int(capture.get(cv2.CAP_PROP_FRAME_COUNT))
        finally:
            capture.release()
        if not ok or not math.isfinite(fps) or fps <= 0:
            raise RuntimeError("Could not read this video's frames and frame rate.")
        height, width = first.shape[:2]
        ow, oh = dimensions(width, height, s["scale"])
        rate = str(Fraction(fps).limit_denominator(1001000))
        self.emit("log", f"{width}×{height} → {ow}×{oh} | {fps:.3f} fps | {count} estimated frames")
        self.emit("log", "Export uses constant frame rate. HDR is converted through an 8-bit SDR pipeline.")
        self.emit("status", "Loading AI model…")
        if not hasattr(self, "_batch_model"):
            self._batch_model = make_model(
                s["model"], s["tile"], s["device"], self.emit)
        model = self._batch_model
        self.check()
        destination.parent.mkdir(parents=True, exist_ok=True)
        # Work beside the final file so completion is an atomic rename.
        with tempfile.TemporaryDirectory(prefix=".video-enhance-", dir=destination.parent) as work:
            work = Path(work)
            silent, final = work / "video.mp4", work / "finished.mp4"
            with open(work / "decode.log", "w+b") as de, open(work / "encode.log", "w+b") as en:
                decoder = self.spawn([ff, "-hide_banner", "-loglevel", "error", "-nostdin",
                    "-i", str(source), "-map", "0:v:0", "-an", "-sn", "-dn", "-vf",
                    f"fps={rate},scale={width}:{height},setsar=1", "-pix_fmt", "bgr24",
                    "-f", "rawvideo", "pipe:1"], stdout=subprocess.PIPE, stderr=de)
                encoder = self.spawn([ff, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
                    "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{ow}x{oh}",
                    "-r", rate, "-i", "pipe:0", "-an", "-c:v", "libx264", "-preset",
                    s["preset"], "-crf", str(s["crf"]), "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart", str(silent)], stdin=subprocess.PIPE, stderr=en)
                start, index = time.monotonic(), 0
                try:
                    while True:
                        self.check()
                        raw = read_exact(decoder.stdout, width * height * 3)
                        if not raw:
                            break
                        frame = np.frombuffer(raw, np.uint8).reshape(height, width, 3)
                        try:
                            output, _ = model.enhance(frame, outscale=max(ow / width, oh / height))
                        except RuntimeError as exc:
                            raise RuntimeError(f"AI failed on frame {index + 1}. Try tile 128 or CPU. {exc}") from exc
                        self.check()
                        if output.shape[:2] != (oh, ow):
                            output = cv2.resize(output, (ow, oh), interpolation=cv2.INTER_AREA)
                        encoder.stdin.write(np.ascontiguousarray(output).tobytes())
                        index += 1
                        elapsed = time.monotonic() - start
                        speed = index / max(elapsed, .001)
                        eta = max(0, count - index) / speed if count > 0 else 0
                        self.emit("progress", (index, count, speed, eta))
                        if index == 1 or index % s["preview_every"] == 0:
                            # Bound UI memory even if the user moves/resizes the window.
                            previews = []
                            for img in (frame, output):
                                factor = min(440 / img.shape[1], 260 / img.shape[0], 1)
                                previews.append(cv2.cvtColor(cv2.resize(img, None, fx=factor, fy=factor), cv2.COLOR_BGR2RGB))
                            self.emit("preview", previews)
                    self.check()
                    if decoder.wait() != 0:
                        de.seek(0)
                        raise RuntimeError("Video decode failed: " + de.read().decode(errors="replace")[-2500:])
                    encoder.stdin.close()
                    if encoder.wait() != 0:
                        en.seek(0)
                        raise RuntimeError("Video encode failed: " + en.read().decode(errors="replace")[-2500:])
                    if not index:
                        raise RuntimeError("No frames were decoded.")
                except BrokenPipeError as exc:
                    en.seek(0)
                    raise RuntimeError("FFmpeg stopped: " + en.read().decode(errors="replace")[-2500:]) from exc
                finally:
                    for p in (decoder, encoder):
                        if p.poll() is None:
                            p.terminate()
                        try:
                            p.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            p.kill()
                            p.wait()
                    decoder.stdout.close()
                    if not encoder.stdin.closed:
                        encoder.stdin.close()
            self.check()
            self.emit("status", "Finalizing MP4 and audio…")
            args = [ff, "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", str(silent)]
            if s["audio"]:
                args += ["-i", str(source), "-map", "0:v:0", "-map", "1:a?",
                         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k"]
            else:
                args += ["-map", "0:v:0", "-c:v", "copy", "-an"]
            args += ["-movflags", "+faststart", str(final)]
            with open(work / "mux.log", "w+b") as log:
                mux = self.spawn(args, stdout=subprocess.DEVNULL, stderr=log)
                result = mux.wait()
                self.check()
                if result:
                    log.seek(0)
                    raise RuntimeError("Audio/finalization failed: " + log.read().decode(errors="replace")[-2500:])
            # Exclusive creation prevents overwriting another job's output.
            self.check()
            if destination.exists():
                raise RuntimeError("The output now exists. Choose another filename.")
            if os.name == "nt":
                os.rename(final, destination)  # Windows refuses an existing target.
            else:
                os.link(final, destination)
            self.emit("log", f"Saved {index} frames: {destination}")


class VideoApp:
    def __init__(self, root):
        self.root = root
        self.events = queue.Queue()
        self.cancel = threading.Event()
        self.job = None
        self.busy = False
        self.closing = False
        self.photos = []
        root.title("LUMEN • AI Video Enhancer")
        root.geometry("1060x850")
        root.minsize(920, 760)
        root.configure(bg="#101522")
        style = ttk.Style(root)
        style.theme_use("clam")
        style.configure("TFrame", background="#101522")
        style.configure("TLabel", background="#101522", foreground="#e2e8f4", font=("Segoe UI", 10))
        style.configure("Title.TLabel", font=("Segoe UI", 28, "bold"), foreground="#8fe4d2")
        style.configure("Muted.TLabel", foreground="#9aaac3")
        style.configure("TButton", font=("Segoe UI", 10), padding=8)
        style.configure("TCheckbutton", background="#101522", foreground="#e2e8f4")
        style.map("TCheckbutton", background=[("active", "#202c42")])
        style.configure("TProgressbar", background="#6cdbc3", troughcolor="#263248")
        self.source = tk.StringVar()
        self.destination = tk.StringVar()
        self.model = tk.StringVar(value=next(iter(MODELS)))
        self.scale = tk.StringVar(value="2x")
        self.tile = tk.StringVar(value="128")
        self.device = tk.StringVar(value="Auto")
        self.crf = tk.StringVar(value="18")
        self.preset = tk.StringVar(value="medium")
        self.audio = tk.BooleanVar(value=True)
        self.status = tk.StringVar(value="Ready • select a video to begin")
        main = ttk.Frame(root, padding=24)
        main.pack(fill="both", expand=True)
        ttk.Label(main, text="LUMEN", style="Title.TLabel").pack(anchor="w")
        ttk.Label(main, text="AI VIDEO ENHANCER   /   Sharper detail. Bigger possibilities.", style="Muted.TLabel").pack(anchor="w", pady=(0, 18))
        for label, var, command in (("Source video", self.source, self.select_source), ("Save MP4", self.destination, self.select_output)):
            row = ttk.Frame(main)
            row.pack(fill="x", pady=4)
            ttk.Label(row, text=label, width=13).pack(side="left")
            ttk.Entry(row, textvariable=var).pack(side="left", fill="x", expand=True, padx=8)
            ttk.Button(row, text="Browse", command=command).pack(side="left")
            if var is self.source:
                ttk.Button(row, text="Select Folder",
                    command=self.select_folder).pack(side="left", padx=6)
        settings = ttk.Frame(main)
        settings.pack(fill="x", pady=16)
        fields = [("AI model", self.model, list(MODELS), 29), ("Output", self.scale, SCALES, 15),
                  ("Device", self.device, ("Auto", "CUDA", "CPU"), 10), ("Tile size", self.tile, ("128", "256", "512", "0"), 9)]
        for col, (label, var, choices, width) in enumerate(fields):
            ttk.Label(settings, text=label).grid(row=0, column=col, sticky="w", padx=(0, 14))
            ttk.Combobox(settings, textvariable=var, values=choices, state="readonly", width=width).grid(row=1, column=col, sticky="w", padx=(0, 14), pady=6)
        options = ttk.Frame(main)
        options.pack(fill="x")
        ttk.Label(options, text="Quality CRF").pack(side="left")
        ttk.Combobox(options, textvariable=self.crf, values=("16", "18", "20", "23"), state="readonly", width=4).pack(side="left", padx=8)
        ttk.Label(options, text="Encoder").pack(side="left", padx=(14, 0))
        ttk.Combobox(options, textvariable=self.preset, values=("fast", "medium", "slow"), state="readonly", width=9).pack(side="left", padx=8)
        ttk.Checkbutton(options, text="Keep audio (AAC)", variable=self.audio).pack(side="left", padx=16)
        ttk.Label(main, text="Lower CRF = higher quality / larger file. Tile 128 uses less GPU memory. 4K can take substantial time.", style="Muted.TLabel").pack(anchor="w", pady=(8, 14))
        preview = ttk.Frame(main)
        preview.pack(fill="both", expand=True)
        self.preview_labels = []
        for col, title in enumerate(("SOURCE", "AI ENHANCED")):
            preview.columnconfigure(col, weight=1)
            panel = ttk.Frame(preview)
            panel.grid(row=0, column=col, sticky="nsew", padx=5)
            ttk.Label(panel, text=title, style="Muted.TLabel").pack(anchor="w", pady=4)
            canvas = tk.Label(panel, text="Preview appears during enhancement", bg="#192236", fg="#8798b4", height=10)
            canvas.pack(fill="both", expand=True)
            self.preview_labels.append(canvas)
        preview.rowconfigure(0, weight=1)
        buttons = ttk.Frame(main)
        buttons.pack(fill="x", pady=14)
        self.start_button = ttk.Button(buttons, text="Enhance video →", command=self.start)
        self.start_button.pack(side="left")
        self.cancel_button = ttk.Button(buttons, text="Cancel", command=self.stop, state="disabled")
        self.cancel_button.pack(side="left", padx=10)
        ttk.Label(buttons, textvariable=self.status).pack(side="left", padx=10)
        self.progress = ttk.Progressbar(main, maximum=100)
        self.progress.pack(fill="x", pady=(0, 10))
        self.log = tk.Text(main, height=6, bg="#0b101b", fg="#b8c9df", relief="flat", font=("Consolas", 9), state="disabled")
        self.log.pack(fill="x")
        self.write_log("Ready. Existing image upscaler and model files are preserved.")
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.after(100, self.poll)

    def write_log(self, text):
        self.log.configure(state="normal")
        self.log.insert("end", str(text) + "\n")
        self.log.see("end")
        self.log.configure(state="disabled")

    def select_source(self):
        path = filedialog.askopenfilename(filetypes=[("Videos", "*.mp4 *.mkv *.mov *.avi *.webm *.m4v *.mts *.m2ts"), ("All files", "*.*")])
        if path:
            self.source.set(path)
            self.destination.set(str(BASE / "output" / (Path(path).stem + "_enhanced.mp4")))


    def select_folder(self):
        path = filedialog.askdirectory(
            title="Select Folder Containing Videos",
            initialdir=r"D:\Smarth\ENHANCE THIS")
        if path:
            self.source.set(path)
            self.destination.set(str(BASE / "output" / Path(path).name))
            self.status.set("Folder selected - Batch mode enabled")
            self.write_log("Batch folder: " + path)

    def select_output(self):
        if self.source.get().strip() and Path(self.source.get()).is_dir():
            path = filedialog.askdirectory(title="Choose output folder")
            if path:
                self.destination.set(path)
            return
        path = filedialog.asksaveasfilename(defaultextension=".mp4", filetypes=[("MP4", "*.mp4")], initialdir=str(BASE))
        if path:
            self.destination.set(path)

    def start(self):
        if self.busy:
            return
        try:
            src = Path(self.source.get().strip()).resolve()
            dst_text = self.destination.get().strip()
            if not self.source.get().strip() or not src.exists():
                raise ValueError("Select an existing video file.")
            if not dst_text:
                raise ValueError("Choose an output filename.")
            dst = Path(dst_text).resolve()
            if src.is_dir():
                if src == dst or dst.is_file():
                    raise ValueError("Choose a separate output folder.")
            elif dst.suffix.lower() != ".mp4":
                raise ValueError("Output must be an MP4 file.")
            elif dst == src or dst.exists():
                raise ValueError("Choose a new output filename; existing files are never overwritten.")
            settings = dict(source=str(src), destination=str(dst), model=self.model.get(),
                scale=self.scale.get(), tile=int(self.tile.get()), device=self.device.get(),
                crf=int(self.crf.get()), preset=self.preset.get(), audio=self.audio.get(), preview_every=30)
        except Exception as exc:
            messagebox.showerror("Check settings", str(exc))
            return
        self.busy = True
        self.cancel.clear()
        self.progress["value"] = 0
        self.start_button.configure(state="disabled")
        self.cancel_button.configure(state="normal")
        self.status.set("Inspecting video…")
        self.job = VideoJob(settings, lambda k, v: self.events.put((k, v)), self.cancel)
        threading.Thread(target=self.worker, daemon=True).start()

    def worker(self):
        job = self.job
        result = ("done", "Completed")
        try:
            result = ("done", job.run() or "Completed")
        except Exception as exc:
            if self.cancel.is_set() or isinstance(exc, Cancelled):
                result = ("done", "Cancelled; partial export removed")
            else:
                result = ("error", str(exc))
        finally:
            # Covers startup failures between creating the decoder and encoder.
            with job.lock:
                for process in job.processes:
                    if process.poll() is None:
                        process.terminate()
                        try:
                            process.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            process.kill()
                            process.wait()
        self.events.put(result)

    def stop(self):
        if self.busy:
            self.status.set("Cancelling after the current AI operation…")
            self.job.stop()
            self.cancel_button.configure(state="disabled")

    def close(self):
        if self.busy:
            self.closing = True
            self.stop()
        else:
            self.root.destroy()

    def poll(self):
        for _ in range(100):
            try:
                kind, value = self.events.get_nowait()
            except queue.Empty:
                break
            if kind == "log":
                self.write_log(value)
            elif kind == "status":
                self.status.set(value)
            elif kind == "progress":
                i, total, speed, eta = value
                self.progress["value"] = min(99, i / total * 100) if total > 0 else 0
                self.status.set(f"Frame {i}/{total or '?'} • {speed:.2f} fps • ~{int(eta // 60)}m {int(eta % 60)}s left")
            elif kind == "preview":
                self.photos = [ImageTk.PhotoImage(Image.fromarray(frame)) for frame in value]
                for label, photo in zip(self.preview_labels, self.photos):
                    label.configure(image=photo, text="", height=0)
            elif kind in ("done", "error"):
                self.busy = False
                self.start_button.configure(state="normal")
                self.cancel_button.configure(state="disabled")
                self.status.set(value if kind == "done" else "Failed • see log")
                self.write_log(value)
                if kind == "done" and value.startswith(("Completed", "Batch finished")):
                    self.progress["value"] = 100
                if self.closing:
                    self.root.destroy()
                    return
                if kind == "error":
                    messagebox.showerror("Enhancement failed", value)
        self.root.after(100, self.poll)


if __name__ == "__main__":
    root = tk.Tk()
    VideoApp(root)
    root.mainloop()
