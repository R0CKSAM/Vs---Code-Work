"""Exercise the real UI/worker with the completed public-video test receipt."""
from pathlib import Path
import json
import sys
import tempfile
import time
import tkinter as tk
from PIL import ImageGrab
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from core import State
from app import App

def main():
    artifacts=ROOT/'tests'/'artifacts';artifacts.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as folder:
        state=State(Path(folder)/'state.json');state.settings['output']=str(artifacts/'live')
        state.settings['clean_layout']=False  # Exercise the existing legacy receipt fixture.
        root=tk.Tk();app=App(root,state);errors=[]
        root.report_callback_exception=lambda typ,value,tb:errors.append(str(value))
        app.links.insert('1.0','https://youtu.be/jNQXAC9IVRw');app.start();started=time.time()
        def inspect():
            if app.controller.active or app.controller.running:
                if time.time()-started>30:errors.append('UI download exceeded deadline');app.controller.pause();root.destroy();return
                root.after(100,inspect);return
            try:
                assert state.jobs[0].state=='Completed',state.jobs[0].error
                assert 'skipped' in state.jobs[0].progress
                app.tree.selection_set(state.jobs[0].key);app.selection();root.update()
                assert app.photo is not None,'Thumbnail preview missing'
                for widget in [app.start_button,app.update_button,app.tree,app.links]:assert widget.winfo_ismapped()
                for width,height in [(1180,850),(960,700)]:
                    root.geometry(f'{width}x{height}');root.update()
                    for name,w in [('status',app.status),('preview',app.preview),('tree',app.tree)]:
                        assert w.winfo_ismapped() and w.winfo_rooty()-root.winfo_rooty()+w.winfo_height()<=height,(name,width,height)
                root.geometry('1180x850');root.update()
                ImageGrab.grab(window=int(root.wm_frame(),0)).save(artifacts/'ui-check.png')
                print(json.dumps({'GUI':'PASS','completed_receipt_skip':'PASS','thumbnail_preview':'PASS','errors':errors}),flush=True)
            except Exception as e:errors.append(str(e))
            finally:root.destroy()
        root.after(400,inspect);root.mainloop()
        if errors:raise AssertionError(errors)
if __name__=='__main__':main()
