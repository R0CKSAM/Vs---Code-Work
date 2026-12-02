"""User-invoked launcher for the existing local Parquet Date-wise Explorer."""
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request
import webbrowser

WORKSPACE=Path(r'D:\Vs - Code Work')
URL='http://127.0.0.1:8501'

def healthy():
    try:
        with urllib.request.urlopen(URL+'/_stcore/health',timeout=1) as response:
            return response.read().strip()==b'ok'
    except Exception:
        return False

def main():
    if healthy():
        webbrowser.open(URL)
        return
    env=os.environ.copy()
    env.update(PARQUET_EXPLORER_ROOT=r'D:\helper\STREAM_Compact_2026-11-20_to_2026-11-29',
               PARQUET_EXPLORER_MEMORY='4GB',PARQUET_EXPLORER_THREADS='4')
    print('Starting Parquet Reader. Keep this window open; press Ctrl+C to stop.',flush=True)
    process=subprocess.Popen([sys.executable,'-m','streamlit','run',str(WORKSPACE/'explorer.py'),
                              '--server.address','127.0.0.1','--server.port','8501',
                              '--server.headless','true','--browser.gatherUsageStats','false'],
                             cwd=WORKSPACE,env=env)
    try:
        for _ in range(40):
            if process.poll() is not None:
                input('Reader stopped. Check the error above. Press Enter to close.');return
            if healthy():
                webbrowser.open(URL);break
            time.sleep(.5)
        process.wait()
    except KeyboardInterrupt:
        if process.poll() is None:
            process.terminate()
            process.wait()

if __name__=='__main__':main()
