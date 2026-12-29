"""Identify the same Adex UI across the standalone preview and the portal."""
from functools import lru_cache
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def ui_release():
    return (ROOT / "VERSION").read_text("ascii").strip()


@lru_cache(maxsize=128)
def _file_digest(path, modified_ns, size):
    data = path.read_bytes()
    if path.suffix in {".html", ".js", ".css", ".svg"}:
        data = data.replace(b"\r\n", b"\n")
    return sha256(data).digest()


def ui_build(root=ROOT):
    """Use portable paths and line endings. ECharts is served separately in preview."""
    digest = sha256()
    for folder in ("templates", "static"):
        for path in sorted((root / folder).rglob("*"), key=lambda p: p.as_posix()):
            if path.suffix not in {".html", ".js", ".css", ".svg", ".jpg", ".webp", ".woff2", ".ttf"}:
                continue
            if path.name.startswith("echarts-"):
                continue
            stat = path.stat()
            digest.update(path.relative_to(root).as_posix().encode("utf-8") + b"\0")
            digest.update(_file_digest(path, stat.st_mtime_ns, stat.st_size))
    return digest.hexdigest()[:8]


def register_ui(app, environment):
    app.jinja_env.globals["ui_environment"] = environment
    if app.config["TEMPLATES_AUTO_RELOAD"]:
        # Only recheck UI files when rendering a local page, never on report API calls.
        @app.context_processor
        def preview_build():
            return {"ui_build": ui_build(), "ui_release": ui_release()}
    else:
        app.jinja_env.globals.update(ui_build=ui_build(), ui_release=ui_release())
