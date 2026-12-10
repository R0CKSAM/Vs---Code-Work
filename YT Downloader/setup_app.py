"""Install/update this application's isolated environment and verified runtimes."""
from pathlib import Path
import hashlib
import io
import re
import shutil
import subprocess
import sys
import urllib.request
import venv
import zipfile
ROOT=Path(__file__).resolve().parent
class Environment(venv.EnvBuilder):
    # Activation scripts are unnecessary: launchers always use absolute paths.
    def setup_scripts(self,context):pass
def download(url):
    with urllib.request.urlopen(url,timeout=90) as r:return r.read()
def main():
    tools=ROOT/'tools';tools.mkdir(exist_ok=True)
    if not (ROOT/'.venv/Scripts/python.exe').exists():Environment(with_pip=True).create(ROOT/'.venv')
    subprocess.run([str(ROOT/'.venv/Scripts/python.exe'),'-m','pip','install','--upgrade','-r',str(ROOT/'requirements.txt')],check=True)
    if not (tools/'ffmpeg.exe').exists():
        existing=ROOT.parent/'FLIPvIDEO/tools/ffmpeg.exe'
        if existing.exists():shutil.copy2(existing,tools/'ffmpeg.exe')
        else:raise RuntimeError('Place ffmpeg.exe in the tools folder; see READ ME.txt for the official download link.')
    if not (tools/'node.exe').exists():
        base='https://nodejs.org/dist/latest-v24.x/'
        sums=download(base+'SHASUMS256.txt').decode()
        match=re.search(r'^([a-f0-9]{64})\s+(node-v[^\s]+-win-x64.zip)$',sums,re.M)
        if not match:raise RuntimeError('Could not find the official Node Windows download.')
        expected,name=match.groups();payload=download(base+name)
        if hashlib.sha256(payload).hexdigest()!=expected:raise RuntimeError('Node checksum verification failed.')
        with zipfile.ZipFile(io.BytesIO(payload)) as z:
            node=next(n for n in z.namelist() if n.endswith('/node.exe'));(tools/'node.exe').write_bytes(z.read(node))
    print('Ready. Open Start Smart YT Downloader.pyw or your desktop shortcut.')
if __name__=='__main__':main()
