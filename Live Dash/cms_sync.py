"""User-initiated CMS export in a private, persistent Chrome profile on the host."""
import re
import threading
import time
import uuid
import sys
from pathlib import Path
from urllib.parse import urlsplit

CMS_ORIGIN = 'https://betacms.vetoworld.com'
CMS_LIST = CMS_ORIGIN + '/veto/video-list'


def download_control(page):
    """Use the CMS's own export action; never guess an undocumented API."""
    for control in (page.get_by_role('button', name=re.compile(r'^Download$', re.I)),
                    page.get_by_role('link', name=re.compile(r'^Download$', re.I)),
                    page.get_by_text('Download', exact=True)):
        if control.count() == 1 and control.is_visible():
            return control
    return None


class CMSSync:
    def __init__(self, folder, catalogue):
        self.folder = Path(folder)
        self.catalogue = catalogue
        self.lock = threading.RLock()
        self.cancelled = threading.Event()
        self.finished = threading.Event()
        self.finished.set()
        self.state = {'phase': 'idle', 'message': 'Refresh titles from CMS or import a catalogue export.', 'running': False}

    def status(self):
        with self.lock:
            return dict(self.state)

    def update(self, **values):
        with self.lock:
            self.state.update(values)

    def start(self, actor):
        with self.lock:
            if self.state['running']:
                return dict(self.state)
            self.cancelled.clear()
            self.finished.clear()
            self.state = {'phase': 'opening', 'message': 'Opening the signed-in CMS tab in Chrome on the hosting PC.',
                          'running': True, 'started_at': time.time()}
            threading.Thread(target=self.run, args=(actor,), daemon=True, name='cms-catalogue-refresh').start()
            return dict(self.state)

    def cancel(self):
        self.cancelled.set()
        if self.status()['running']:
            self.update(message='Cancelling CMS refresh; waiting for the current browser operation to finish. Previously imported metadata is kept.')
        return self.status()

    def run(self, actor):
        if sys.platform == 'win32':
            return self.run_native(actor)
        return self.run_browser(actor)

    def run_native(self, actor):
        try:
            from cms_native import export_from_chrome
            self.folder.mkdir(parents=True,exist_ok=True)
            target=export_from_chrome(self.folder,self.update,self.cancelled)
            if self.cancelled.is_set():raise InterruptedError()
            self.update(phase='validating',message='Validating the CMS export and saving catalogue history.')
            result=self.catalogue.ingest(target.read_bytes(),target.name,actor,'CMS export (signed-in Chrome)')
            self.update(phase='complete',message=f'Catalogue refreshed: {result["rows"]:,} videos checked; {result["changed"]:,} metadata changes saved.',result=result,finished_at=time.time())
        except InterruptedError:
            self.update(phase='cancelled',message='CMS refresh cancelled. Previously imported metadata is kept.')
        except Exception as error:
            self.update(phase='error',message=str(error) if isinstance(error,ValueError) else 'Could not export from the signed-in CMS tab. Keep CMS open in Chrome, retry, or use Import catalogue.',finished_at=time.time())
        finally:
            self.update(running=False)
            self.finished.set()

    def run_browser(self, actor):
        context = None
        try:
            from playwright.sync_api import sync_playwright
            self.folder.mkdir(parents=True, exist_ok=True)
            with sync_playwright() as playwright:
                context = playwright.chromium.launch_persistent_context(
                    str(self.folder / 'browser-profile'), channel='chrome', headless=False,
                    accept_downloads=True, viewport={'width': 1280, 'height': 850},
                    args=['--no-default-browser-check'])
                try:
                    page = context.pages[0] if context.pages else context.new_page()
                    page.goto(CMS_LIST, wait_until='domcontentloaded', timeout=60000)
                    self.update(phase='waiting_login', message='Sign in to CMS in the separate Chrome window on this PC. The catalogue will download automatically after sign-in (10-minute limit).')
                    deadline = time.monotonic() + 600
                    while True:
                        if self.cancelled.is_set():
                            raise InterruptedError()
                        if time.monotonic() >= deadline:
                            raise ValueError('CMS sign-in timed out. The previous catalogue is unchanged. Click Refresh from CMS to retry.')
                        url = urlsplit(page.url)
                        if url.netloc == 'betacms.vetoworld.com':
                            text=page.locator('body').inner_text(timeout=3000).lower()
                            if 'access denied' in text or 'forbidden' in text:
                                raise ValueError('CMS denied access in this browser session. Use the signed-in CMS tab on the host or import its catalogue export.')
                        if url.netloc == 'betacms.vetoworld.com' and url.path.rstrip('/') == '/dashboard':
                            page.goto(CMS_LIST, wait_until='domcontentloaded', timeout=60000)
                        if url.netloc == 'betacms.vetoworld.com' and url.path.rstrip('/') == '/veto/video-list':
                            control = download_control(page)
                            if control:
                                break
                            text = page.locator('body').inner_text(timeout=3000).lower()
                            if 'access denied' in text or 'forbidden' in text:
                                raise ValueError('CMS denied access to the catalogue. Sign in with an account allowed to export videos, or use Import catalogue.')
                        page.wait_for_timeout(1000)
                    self.update(phase='downloading', message='Downloading the CMS catalogue. Keep the CMS window open.')
                    from metrics import IST
                    import datetime as dt
                    for selector,value in [('#start_date','01/01/2000'),('#end_date',dt.datetime.now(IST).strftime('%m/%d/%Y'))]:
                        field=page.locator(selector)
                        if field.count():field.fill(value)
                    with page.expect_download(timeout=90000) as pending:
                        control.click(timeout=10000)
                    download = pending.value
                    suffix = Path(download.suggested_filename).suffix.lower()
                    if suffix not in ('.csv', '.xlsx', '.xls'):
                        raise ValueError('CMS did not provide a CSV/XLSX catalogue. Use Import catalogue with a compatible export.')
                    exports = self.folder / 'exports'
                    exports.mkdir(exist_ok=True)
                    target = exports / (time.strftime('%Y%m%d_%H%M%S', time.gmtime()) + '_' + uuid.uuid4().hex[:8] + suffix)
                    download.save_as(str(target))
                    self.update(phase='validating', message='Validating video keys and saving catalogue history.')
                    if self.cancelled.is_set():
                        raise InterruptedError()
                    from catalogue import MAX_FILE
                    if target.stat().st_size > MAX_FILE:
                        raise ValueError('CMS export is over 20 MB. Export a smaller CSV catalogue.')
                    result = self.catalogue.ingest(target.read_bytes(), target.name, actor, 'CMS browser export')
                    self.update(phase='complete', message=f'Catalogue refreshed: {result["rows"]:,} videos checked; {result["changed"]:,} metadata changes saved.',
                                result=result, finished_at=time.time())
                finally:
                    context.close()
        except InterruptedError:
            self.update(phase='cancelled', message='CMS refresh cancelled. Previously imported metadata is kept.')
        except Exception as error:
            # Browser exceptions can contain authenticated URLs or page fragments; never expose them.
            message = str(error) if isinstance(error, ValueError) else 'CMS refresh could not finish. The window may have closed, export may require a category, or the CMS page changed. Previous metadata is kept; retry or import an export.'
            self.update(phase='error', message=message, finished_at=time.time())
        finally:
            self.update(running=False)
            self.finished.set()
