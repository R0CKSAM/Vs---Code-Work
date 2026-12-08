"""Export metadata through the user's already-authenticated Windows Chrome UI.

No cookie/token/password extraction, debugging port or CMS API guessing. Only
the catalogue's filter/date/download controls are used; no content is edited.
"""
import ctypes
import datetime as dt
import json
import os
from pathlib import Path
import queue
import shutil
import subprocess
import threading
import time
import uuid
from metrics import IST
from catalogue import MAX_FILE


def download_folders():
    folders={Path.home()/'Downloads'}
    root=Path.home()/'AppData/Local/Google/Chrome/User Data'
    try:
        state=json.loads((root/'Local State').read_text(encoding='utf-8'))
        for profile in state.get('profile',{}).get('last_active_profiles',[]):
            # Only read the download directory setting, never browser credentials.
            if profile.startswith('Profile ') or profile=='Default':
                prefs=json.loads((root/profile/'Preferences').read_text(encoding='utf-8'))
                directory=prefs.get('download',{}).get('default_directory')
                if directory:folders.add(Path(directory))
    except (OSError,ValueError):pass
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,r'Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders') as key:
            directory,_=winreg.QueryValueEx(key,'{374DE290-123F-4565-9164-39C4925E467B}')
            folders.add(Path(os.path.expandvars(directory)))
    except OSError:pass
    return [folder for folder in folders if folder.is_dir()]


def export_from_chrome(folder,update,cancelled):
    folder=Path(folder);folders=download_folders();today=dt.datetime.now(IST).date()
    prefix='veto-video-report-2000-01-01-to-'+today.isoformat()
    def candidates():
        found={}
        for directory in folders:
            for path in directory.glob(prefix+'*'):
                if path.is_file() and path.suffix.lower() in {'.xls','.xlsx','.csv'}:
                    stat=path.stat();found[path]=(stat.st_size,stat.st_mtime_ns)
        return found
    previous=candidates()
    update(phase='waiting_login',message='Open the signed-in CMS video listing in Chrome on this PC. The app will select all categories, set the full date range, download and import automatically. Keep Chrome available briefly.')
    # Use the user's normal default Chrome session instead of copying its cookies.
    chrome=Path(os.environ.get('PROGRAMFILES',r'C:\Program Files'))/'Google/Chrome/Application/chrome.exe'
    if chrome.exists():
        subprocess.Popen([str(chrome),'https://betacms.vetoworld.com/veto/video-list'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    script=Path(__file__).parent/'tools'/'cms_export.ps1'
    process=subprocess.Popen(['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',str(script),
                              '-StartDate','01/01/2000','-EndDate',today.strftime('%m/%d/%Y')],
                             stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,encoding='utf-8',errors='replace',
                             creationflags=subprocess.CREATE_NO_WINDOW)
    events=queue.Queue()
    def read():
        for line in process.stdout:events.put(line)
    threading.Thread(target=read,daemon=True).start()
    clicked=False;deadline=time.monotonic()+605
    try:
        while time.monotonic()<deadline:
            if cancelled.is_set():raise InterruptedError()
            try:event=json.loads(events.get(timeout=.25))
            except queue.Empty:
                if process.poll() is not None:
                    if process.returncode or not clicked:raise ValueError('CMS export could not start. Open the signed-in video listing in Chrome, then retry or import its export.')
                    break
                continue
            except ValueError:continue
            phase=event.get('phase')
            if phase=='focus':
                user32=ctypes.windll.user32;handle=int(event['handle'])
                user32.ShowWindow(handle,9);user32.SetForegroundWindow(handle)
                update(phase='preparing',message='Preparing the CMS export: all categories, 1 January 2000 through today.')
            elif phase=='navigate_listing' and chrome.exists():
                subprocess.Popen([str(chrome),'https://betacms.vetoworld.com/veto/video-list'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            elif phase=='downloading':update(phase='downloading',message='Downloading the complete-date-range CMS catalogue. Keep Chrome open.')
            elif phase=='clicked':clicked=True
            elif phase=='error':raise ValueError(event['message'])
        else:raise ValueError('CMS sign-in timed out. The previous catalogue is unchanged.')
    finally:
        if process.poll() is None:process.terminate()
        process.wait(timeout=5)
        process.stdout.close()
    deadline=time.monotonic()+90
    stable={}
    while time.monotonic()<deadline:
        if cancelled.wait(.5):raise InterruptedError()
        for path,signature in candidates().items():
            if signature==previous.get(path) or signature[0]==0:continue
            if signature[0]>MAX_FILE:raise ValueError('CMS export exceeds 20 MB. Use a smaller CSV export.')
            if stable.get(path)!=signature:stable[path]=signature;continue
            exports=folder/'exports';exports.mkdir(parents=True,exist_ok=True)
            target=exports/(today.isoformat()+'_'+uuid.uuid4().hex[:10]+path.suffix.lower())
            shutil.copyfile(path,target)
            return target
    raise ValueError('The CMS export was not found in Chrome\'s download folder. Check Chrome\'s download prompt, then use Import catalogue. The previous catalogue is unchanged.')
