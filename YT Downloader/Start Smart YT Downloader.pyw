"""Double-click launcher; all downloads use this app's private environment."""
from pathlib import Path
import subprocess
ROOT=Path(__file__).resolve().parent
subprocess.Popen([str(ROOT/'.venv/Scripts/pythonw.exe'),str(ROOT/'app.py')],cwd=ROOT,creationflags=0x08000000)
