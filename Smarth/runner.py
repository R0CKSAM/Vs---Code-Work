import os
import sys
import threading
import traceback
import types
from pathlib import Path

# Compatibility patch for newer torchvision
try:
    import torchvision.transforms.functional as F
    functional_tensor = types.ModuleType("torchvision.transforms.functional_tensor")
    functional_tensor.rgb_to_grayscale = F.rgb_to_grayscale
    sys.modules["torchvision.transforms.functional_tensor"] = functional_tensor
except Exception:
    pass

import tkinter as tk
from tkinter import ttk, filedialog, messagebox

import cv2
import numpy as np
import torch

from basicsr.archs.rrdbnet_arch import RRDBNet
from basicsr.utils.download_util import load_file_from_url
from realesrgan import RealESRGANer


APP_TITLE = "Real-ESRGAN Image Upscaler GUI (Leonardo AI Compatible)"

IMAGE_EXTENSIONS = {
    ".jpg",
    ".jpeg",
    ".png",
    ".bmp",
    ".webp",
    ".tif",
    ".tiff",
}

MODEL_DIR = Path(__file__).resolve().parent / "weights"

MODELS = {
    "RealESRGAN x4 Plus": {
        "filename": "RealESRGAN_x4plus.pth",
        "url": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.1.0/RealESRGAN_x4plus.pth",
        "scale": 4,
        "num_block": 23,
    },
    "RealESRGAN x2 Plus": {
        "filename": "RealESRGAN_x2plus.pth",
        "url": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.1/RealESRGAN_x2plus.pth",
        "scale": 2,
        "num_block": 23,
    },
    "RealESRGAN x4 Anime 6B": {
        "filename": "RealESRGAN_x4plus_anime_6B.pth",
        "url": "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth",
        "scale": 4,
        "num_block": 6,
    },
}

# Leonardo AI constraints
LEONARDO_MAX_SIZE_MB = 5
LEONARDO_MAX_SIZE_BYTES = LEONARDO_MAX_SIZE_MB * 1024 * 1024
LEONARDO_FORMATS = {".webp", ".jpg", ".jpeg", ".png"}


class UpscalerGUI:
    def __init__(self, root):
        self.root = root
        self.root.title(APP_TITLE)
        self.root.geometry("780x680")
        self.root.minsize(720, 620)

        self.input_path = tk.StringVar()
        self.output_path = tk.StringVar()
        self.model_name = tk.StringVar(value="RealESRGAN x4 Plus")
        self.outscale = tk.DoubleVar(value=4.0)
        self.tile = tk.IntVar(value=0)
        self.face_enhance = tk.BooleanVar(value=False)
        
        # Leonardo AI settings
        self.output_format = tk.StringVar(value="webp")
        self.output_quality = tk.IntVar(value=92)
        self.leonardo_optimize = tk.BooleanVar(value=True)
        
        self.running = False

        self._setup_style()
        self._setup_ui()

    def _setup_style(self):
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except Exception:
            pass

        style.configure("Title.TLabel", font=("Segoe UI", 16, "bold"))
        style.configure("Header.TLabel", font=("Segoe UI", 10, "bold"))
        style.configure("Custom.TButton", font=("Segoe UI", 10))
        style.configure("Custom.TRadiobutton", font=("Segoe UI", 10))
        style.configure("Custom.TCheckbutton", font=("Segoe UI", 10))
        style.configure("Custom.TLabel", font=("Segoe UI", 10))
        style.configure("Custom.TEntry", font=("Segoe UI", 10))
        style.configure("Info.TLabel", font=("Segoe UI", 9), foreground="#0066cc")

    def _setup_ui(self):
        main = ttk.Frame(self.root, padding=16)
        main.pack(fill="both", expand=True)

        title = ttk.Label(main, text=APP_TITLE, style="Title.TLabel")
        title.pack(anchor="w", pady=(0, 12))

        # Input
        input_frame = ttk.LabelFrame(main, text="Input", padding=10)
        input_frame.pack(fill="x", pady=(0, 10))

        ttk.Entry(
            input_frame,
            textvariable=self.input_path,
            style="Custom.TEntry",
        ).pack(side="left", fill="x", expand=True, padx=(0, 8))

        ttk.Button(
            input_frame,
            text="Select File",
            command=self.select_file,
            style="Custom.TButton",
        ).pack(side="left", padx=(0, 6))

        ttk.Button(
            input_frame,
            text="Select Folder",
            command=self.select_folder,
            style="Custom.TButton",
        ).pack(side="left")

        # Output
        output_frame = ttk.LabelFrame(main, text="Output Folder", padding=10)
        output_frame.pack(fill="x", pady=(0, 10))

        ttk.Entry(
            output_frame,
            textvariable=self.output_path,
            style="Custom.TEntry",
        ).pack(side="left", fill="x", expand=True, padx=(0, 8))

        ttk.Button(
            output_frame,
            text="Browse",
            command=self.select_output_folder,
            style="Custom.TButton",
        ).pack(side="left")

        # Settings
        settings = ttk.LabelFrame(main, text="Settings", padding=10)
        settings.pack(fill="x", pady=(0, 10))

        model_row = ttk.Frame(settings)
        model_row.pack(fill="x", pady=(0, 8))

        ttk.Label(model_row, text="Model:", style="Header.TLabel").pack(
            side="left", padx=(0, 8)
        )

        model_combo = ttk.Combobox(
            model_row,
            textvariable=self.model_name,
            values=list(MODELS.keys()),
            state="readonly",
            width=28,
        )
        model_combo.pack(side="left")
        model_combo.bind("<<ComboboxSelected>>", self.on_model_changed)

        scale_row = ttk.Frame(settings)
        scale_row.pack(fill="x", pady=(0, 8))

        ttk.Label(scale_row, text="Output scale:", style="Header.TLabel").pack(
            side="left", padx=(0, 8)
        )

        for text, value in [("2x", 2.0), ("3x", 3.0), ("4x", 4.0)]:
            ttk.Radiobutton(
                scale_row,
                text=text,
                variable=self.outscale,
                value=value,
                style="Custom.TRadiobutton",
            ).pack(side="left", padx=(0, 12))

        tile_row = ttk.Frame(settings)
        tile_row.pack(fill="x", pady=(0, 8))

        ttk.Label(tile_row, text="Tile size:", style="Header.TLabel").pack(
            side="left", padx=(0, 8)
        )

        ttk.Entry(
            tile_row,
            textvariable=self.tile,
            width=10,
            style="Custom.TEntry",
        ).pack(side="left")

        ttk.Label(
            tile_row,
            text="Use 0 for auto/full image. Use 256 or 512 if GPU memory is low.",
            style="Custom.TLabel",
        ).pack(side="left", padx=(10, 0))

        options_row = ttk.Frame(settings)
        options_row.pack(fill="x")

        ttk.Checkbutton(
            options_row,
            text="Face enhance using GFPGAN if installed",
            variable=self.face_enhance,
            style="Custom.TCheckbutton",
        ).pack(side="left")

        # Leonardo AI Settings
        leonardo_frame = ttk.LabelFrame(main, text="Leonardo AI Optimization", padding=10)
        leonardo_frame.pack(fill="x", pady=(0, 10))

        ttk.Checkbutton(
            leonardo_frame,
            text="Optimize for Leonardo AI (max 5MB, auto-compress)",
            variable=self.leonardo_optimize,
            style="Custom.TCheckbutton",
        ).pack(anchor="w", pady=(0, 8))

        format_row = ttk.Frame(leonardo_frame)
        format_row.pack(fill="x", pady=(0, 8))

        ttk.Label(format_row, text="Output Format:", style="Header.TLabel").pack(
            side="left", padx=(0, 8)
        )

        format_combo = ttk.Combobox(
            format_row,
            textvariable=self.output_format,
            values=["webp", "jpg", "png"],
            state="readonly",
            width=10,
        )
        format_combo.pack(side="left", padx=(0, 20))

        quality_row = ttk.Frame(leonardo_frame)
        quality_row.pack(fill="x")

        ttk.Label(quality_row, text="Quality:", style="Header.TLabel").pack(
            side="left", padx=(0, 8)
        )

        self.quality_scale = ttk.Scale(
            quality_row,
            from_=50,
            to=100,
            orient="horizontal",
            variable=self.output_quality,
            length=150,
        )
        self.quality_scale.pack(side="left", padx=(0, 8))

        self.quality_label = ttk.Label(
            quality_row,
            text=f"{self.output_quality.get()}",
            style="Header.TLabel",
            width=3,
        )
        self.quality_label.pack(side="left")

        self.output_quality.trace("w", self._update_quality_label)

        ttk.Label(
            leonardo_frame,
            text="Recommended: WEBP at 92% quality (best compression)",
            style="Info.TLabel",
        ).pack(anchor="w", padx=(20, 0))

        # Buttons
        button_row = ttk.Frame(main)
        button_row.pack(fill="x", pady=(0, 10))

        self.start_button = ttk.Button(
            button_row,
            text="Start Upscaling",
            command=self.start_upscale_thread,
            style="Custom.TButton",
        )
        self.start_button.pack(side="left")

        ttk.Button(
            button_row,
            text="Clear Log",
            command=self.clear_log,
            style="Custom.TButton",
        ).pack(side="left", padx=(8, 0))

        # Progress
        progress_frame = ttk.Frame(main)
        progress_frame.pack(fill="x", pady=(0, 10))

        self.progress = ttk.Progressbar(progress_frame, mode="determinate")
        self.progress.pack(fill="x")

        # Log
        log_frame = ttk.LabelFrame(main, text="Log", padding=8)
        log_frame.pack(fill="both", expand=True)

        self.log_text = tk.Text(
            log_frame,
            height=10,
            wrap="word",
            font=("Consolas", 9),
        )
        self.log_text.pack(side="left", fill="both", expand=True)

        scrollbar = ttk.Scrollbar(
            log_frame,
            orient="vertical",
            command=self.log_text.yview,
        )
        scrollbar.pack(side="right", fill="y")

        self.log_text.configure(yscrollcommand=scrollbar.set)

        self.log("Ready.")
        self.log(f"Python: {sys.version.split()[0]}")
        self.log(f"PyTorch: {torch.__version__}")
        self.log(f"CUDA available: {torch.cuda.is_available()}")

        if torch.cuda.is_available():
            self.log(f"GPU: {torch.cuda.get_device_name(0)}")
        else:
            self.log("Running on CPU. Upscaling may be slow.")

    def _update_quality_label(self, *args):
        self.quality_label.config(text=f"{int(self.output_quality.get())}")

    def on_model_changed(self, event=None):
        selected = self.model_name.get()
        model_info = MODELS.get(selected)
        if model_info:
            self.outscale.set(float(model_info["scale"]))

    def log(self, message):
        self.log_text.insert("end", str(message) + "\n")
        self.log_text.see("end")
        self.root.update_idletasks()

    def clear_log(self):
        self.log_text.delete("1.0", "end")

    def select_file(self):
        file_path = filedialog.askopenfilename(
            title="Select image",
            filetypes=[
                ("Image files", "*.jpg *.jpeg *.png *.bmp *.webp *.tif *.tiff"),
                ("All files", "*.*"),
            ],
        )

        if file_path:
            self.input_path.set(file_path)

            if not self.output_path.get():
                self.output_path.set(str(Path(file_path).parent / "upscaled"))

    def select_folder(self):
        folder_path = filedialog.askdirectory(title="Select input folder")

        if folder_path:
            self.input_path.set(folder_path)

            if not self.output_path.get():
                self.output_path.set(str(Path(folder_path) / "upscaled"))

    def select_output_folder(self):
        folder_path = filedialog.askdirectory(title="Select output folder")

        if folder_path:
            self.output_path.set(folder_path)

    def start_upscale_thread(self):
        if self.running:
            messagebox.showinfo("Already running", "Upscaling is already running.")
            return

        thread = threading.Thread(target=self.run_upscale, daemon=True)
        thread.start()

    def get_images(self, input_path):
        input_path = Path(input_path)

        if input_path.is_file():
            if input_path.suffix.lower() in IMAGE_EXTENSIONS:
                return [input_path]
            raise ValueError("Selected file is not a supported image.")

        if input_path.is_dir():
            images = []
            for file in input_path.rglob("*"):
                if file.suffix.lower() in IMAGE_EXTENSIONS:
                    images.append(file)
            return images

        raise ValueError("Input path does not exist.")

    def get_model_path(self, model_info):
        MODEL_DIR.mkdir(parents=True, exist_ok=True)

        model_path = MODEL_DIR / model_info["filename"]

        if model_path.exists():
            return str(model_path)

        self.log(f"Downloading model: {model_info['filename']}")
        self.log("This may take some time on first run.")

        downloaded_path = load_file_from_url(
            url=model_info["url"],
            model_dir=str(MODEL_DIR),
            progress=True,
            file_name=model_info["filename"],
        )

        return downloaded_path

    def create_upsampler(self):
        selected_model = self.model_name.get()
        model_info = MODELS[selected_model]

        model = RRDBNet(
            num_in_ch=3,
            num_out_ch=3,
            num_feat=64,
            num_block=model_info["num_block"],
            num_grow_ch=32,
            scale=model_info["scale"],
        )

        model_path = self.get_model_path(model_info)

        tile_value = int(self.tile.get())

        half = torch.cuda.is_available()

        upsampler = RealESRGANer(
            scale=model_info["scale"],
            model_path=model_path,
            model=model,
            tile=tile_value,
            tile_pad=10,
            pre_pad=0,
            half=half,
            gpu_id=0 if torch.cuda.is_available() else None,
        )

        return upsampler

    def create_face_enhancer(self, upsampler):
        if not self.face_enhance.get():
            return None

        try:
            from gfpgan import GFPGANer
        except Exception:
            self.log("GFPGAN is not installed. Face enhance disabled.")
            self.log("Install it with: pip install gfpgan")
            return None

        try:
            face_model_url = (
                "https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/"
                "GFPGANv1.3.pth"
            )

            face_model_path = load_file_from_url(
                url=face_model_url,
                model_dir=str(MODEL_DIR),
                progress=True,
                file_name="GFPGANv1.3.pth",
            )

            face_enhancer = GFPGANer(
                model_path=face_model_path,
                upscale=int(self.outscale.get()),
                arch="clean",
                channel_multiplier=2,
                bg_upsampler=upsampler,
            )

            return face_enhancer

        except Exception as exc:
            self.log(f"Failed to load GFPGAN: {exc}")
            self.log("Continuing without face enhancement.")
            return None

    def compress_for_leonardo(self, image, quality, output_format):
        """Compress image to meet Leonardo AI 5MB limit with quality preservation."""
        
        # Encode with current quality
        if output_format.lower() == "webp":
            encode_param = [cv2.IMWRITE_WEBP_QUALITY, quality]
            ext = ".webp"
        elif output_format.lower() in ["jpg", "jpeg"]:
            encode_param = [cv2.IMWRITE_JPEG_QUALITY, quality]
            ext = ".jpg"
        else:  # PNG
            encode_param = [cv2.IMWRITE_PNG_COMPRESSION, 9]
            ext = ".png"

        # First attempt with original quality
        _, encoded = cv2.imencode(ext, image, encode_param)
        file_size = len(encoded)

        # If file is too large, progressively reduce quality
        if file_size > LEONARDO_MAX_SIZE_BYTES and output_format.lower() != "png":
            self.log(
                f"File size {file_size / 1024 / 1024:.2f}MB exceeds 5MB limit. Compressing..."
            )

            current_quality = quality
            while file_size > LEONARDO_MAX_SIZE_BYTES and current_quality > 50:
                current_quality -= 5
                encode_param[-1] = current_quality
                _, encoded = cv2.imencode(ext, image, encode_param)
                file_size = len(encoded)
                self.log(f"Trying quality {current_quality}% -> {file_size / 1024 / 1024:.2f}MB")

            if file_size > LEONARDO_MAX_SIZE_BYTES:
                self.log("WARNING: Still exceeds 5MB. Downscaling image...")
                scale_factor = (LEONARDO_MAX_SIZE_BYTES / file_size) ** 0.5
                height, width = image.shape[:2]
                new_width = int(width * scale_factor)
                new_height = int(height * scale_factor)
                image = cv2.resize(image, (new_width, new_height), interpolation=cv2.INTER_AREA)
                _, encoded = cv2.imencode(ext, image, encode_param)
                file_size = len(encoded)
                self.log(f"Resized to {new_width}x{new_height} -> {file_size / 1024 / 1024:.2f}MB")

        return encoded, file_size

    def upscale_one_image(self, image_path, output_dir, upsampler, face_enhancer):
        image_path = Path(image_path)
        output_dir = Path(output_dir)
        output_dir.mkdir(parents=True, exist_ok=True)

        img = cv2.imread(str(image_path), cv2.IMREAD_UNCHANGED)

        if img is None:
            raise RuntimeError(f"Could not read image: {image_path}")

        outscale_value = float(self.outscale.get())

        if face_enhancer is not None:
            _, _, output = face_enhancer.enhance(
                img,
                has_aligned=False,
                only_center_face=False,
                paste_back=True,
            )
        else:
            output, _ = upsampler.enhance(img, outscale=outscale_value)

        # Determine output format
        output_format = self.output_format.get()
        if output_format == "webp":
            ext = ".webp"
        elif output_format in ["jpg", "jpeg"]:
            ext = ".jpg"
        else:
            ext = ".png"

        output_filename = image_path.stem + f"_upscaled_x{outscale_value:g}{ext}"
        output_path = output_dir / output_filename

        # Leonardo AI optimization
        if self.leonardo_optimize.get():
            quality = self.output_quality.get()
            encoded, file_size = self.compress_for_leonardo(
                output, quality, output_format
            )
            
            with open(output_path, "wb") as f:
                f.write(encoded)

            file_size_mb = file_size / 1024 / 1024
            self.log(f"File size: {file_size_mb:.2f}MB")

            if file_size > LEONARDO_MAX_SIZE_BYTES:
                self.log("⚠️ WARNING: File still exceeds 5MB limit!")
            else:
                self.log("✓ Leonardo AI compatible (under 5MB)")
        else:
            success = cv2.imwrite(str(output_path), output)
            if not success:
                raise RuntimeError(f"Could not save image: {output_path}")

            file_size_mb = output_path.stat().st_size / 1024 / 1024
            self.log(f"File size: {file_size_mb:.2f}MB")

        return output_path

    def run_upscale(self):
        try:
            self.running = True
            self.start_button.configure(state="disabled")
            self.progress["value"] = 0

            input_path = self.input_path.get().strip()
            output_path = self.output_path.get().strip()

            if not input_path:
                raise ValueError("Please select an input file or folder.")

            if not output_path:
                raise ValueError("Please select an output folder.")

            images = self.get_images(input_path)

            if not images:
                raise ValueError("No supported images found.")

            self.log("")
            self.log(f"Found {len(images)} image(s).")
            self.log(f"Model: {self.model_name.get()}")
            self.log(f"Output scale: {self.outscale.get():g}x")
            self.log(f"Output format: {self.output_format.get().upper()}")
            self.log(f"Quality: {self.output_quality.get()}%")
            if self.leonardo_optimize.get():
                self.log("Leonardo AI optimization: ENABLED")
            self.log(f"Output folder: {output_path}")

            self.progress["maximum"] = len(images)

            self.log("Loading Real-ESRGAN model...")
            upsampler = self.create_upsampler()

            face_enhancer = self.create_face_enhancer(upsampler)

            for index, image_path in enumerate(images, start=1):
                self.log("")
                self.log(f"[{index}/{len(images)}] Processing: {image_path.name}")

                try:
                    saved_path = self.upscale_one_image(
                        image_path=image_path,
                        output_dir=output_path,
                        upsampler=upsampler,
                        face_enhancer=face_enhancer,
                    )

                    self.log(f"Saved: {saved_path}")

                except Exception as exc:
                    self.log(f"FAILED: {image_path}")
                    self.log(str(exc))

                self.progress["value"] = index
                self.root.update_idletasks()

            self.log("")
            self.log("Done.")
            messagebox.showinfo("Done", "Upscaling completed.")

        except Exception as exc:
            self.log("")
            self.log("[ERROR]")
            self.log(str(exc))
            self.log(traceback.format_exc())
            messagebox.showerror("Error", str(exc))

        finally:
            self.running = False
            self.start_button.configure(state="normal")
            self.root.update_idletasks()


def main():
    root = tk.Tk()
    app = UpscalerGUI(root)
    root.mainloop()


if __name__ == "__main__":
    main()
