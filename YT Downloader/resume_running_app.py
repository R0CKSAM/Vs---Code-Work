"""Resume the user's existing downloader on its main thread."""
import gc
from pathlib import Path
from core import DATA,atomic_json

app=next((obj for obj in gc.get_objects() if type(obj).__name__=='App' and hasattr(obj,'controller') and hasattr(obj,'root')),None)
if app is None:raise RuntimeError('The downloader app was not found.')
app.controller.start();app.render()
atomic_json(Path(app.state.settings.get('info_root',DATA))/'stop_after_active.json',{'status':'resumed_by_user'})
