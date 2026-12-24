# Lumen AI Video Enhancer

Launch from PowerShell in D:\Smarth:

```powershell
.\venv\Scripts\python.exe .\VIDEO\video_upscaler.py
```

Uses your existing Python environment and model weights. Bundled FFmpeg is
installed in `VIDEO\packages`. If reinstalling it is needed:

```powershell
.\venv\Scripts\python.exe -m pip install --target .\VIDEO\packages imageio-ffmpeg
```

Select a source, choose a NEW MP4 filename, and click **Enhance video**.
Default exports go to `VIDEO\output`. Start with a short clip at 2x,
tile 256, CRF 18. Tile 128 uses less GPU memory. Lower CRF produces
higher quality and larger files. Tile 0 means full-frame inference.

Features: general/anime models, 2x/3x/4x, 1080p/1440p/4K targets,
automatic CUDA acceleration or CPU, before/after previews, frame progress,
speed/ETA, adjustable H.264 encoding, audio preservation as AAC 192 kb/s,
cancellation, partial-export cleanup, and protection against overwriting files.
Missing models download into `VIDEO\weights`; existing `..\weights` are reused.

Limits: AI processes frames independently, so flicker or invented detail can
occur. This does not interpolate frames. CPU inference and 4K can be very slow.
Exports use constant frame rate derived from the reported source average;
variable-rate footage is resampled. Audio is re-encoded, not bit-for-bit copied.
Subtitles and additional video tracks are not exported. This 8-bit SDR pipeline
does not preserve HDR/10-bit color. Targets preserve aspect ratio with even
dimensions inside a landscape/portrait display box and reject downscaling.
Cancellation waits for the current AI call or model download to finish.

The existing image upscaler is unchanged. No image-upload file size limit is
applied to video exports.
