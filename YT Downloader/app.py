"""Smart YT Downloader — native Windows UI, no browser extension required."""
from pathlib import Path
import argparse
import json
import logging
from logging.handlers import RotatingFileHandler
import os
import subprocess
import sys
import tkinter as tk
from tkinter import ttk,filedialog,messagebox
import webbrowser

from core import ROOT,DATA,MODES,ACTIVE,State,human_bytes
from controller import Controller
from worker import VideoLock

NAVY='#142D50';ORANGE='#F47521';BG='#F2F5FA';TEXT='#273B53';MUTED='#63758B'

class App:
    def __init__(self,root,state=None):
        self.root=root;self.state=state or State();self.controller=Controller(self.state);self.closing=False;self.last_signature=None;self.photo=None
        root.title('Smart YT Downloader');root.geometry(f'1180x{min(850,root.winfo_screenheight()-100)}');root.minsize(960,680);root.configure(bg=BG)
        if (ROOT/'app.ico').exists():root.iconbitmap(str(ROOT/'app.ico'))
        root.report_callback_exception=self.callback_error
        style=ttk.Style(root);style.theme_use('clam')
        style.configure('.',font=('Segoe UI',10),background=BG,foreground=TEXT)
        style.configure('TFrame',background=BG);style.configure('Card.TFrame',background='white')
        style.configure('TLabel',background=BG);style.configure('Muted.TLabel',foreground=MUTED)
        style.configure('TButton',padding=(12,8),background='white',bordercolor='#D5DEEA',focuscolor='#A9C9F3')
        style.map('TButton',background=[('active','#E8EFF8')])
        style.configure('Primary.TButton',background=ORANGE,foreground='white',font=('Segoe UI',10,'bold'),borderwidth=0)
        style.map('Primary.TButton',background=[('active','#D96012'),('disabled','#E9BCA0')])
        style.configure('Treeview',background='white',fieldbackground='white',rowheight=34,borderwidth=0,font=('Segoe UI',10))
        style.configure('Treeview.Heading',background='#E8EFF8',foreground=NAVY,font=('Segoe UI',10,'bold'),padding=9)
        style.map('Treeview',background=[('selected','#DFEAFE')],foreground=[('selected',NAVY)])
        wrap=ttk.Frame(root,padding=24);wrap.pack(fill='both',expand=True)
        header=ttk.Frame(wrap);header.pack(fill='x')
        mark=tk.Canvas(header,width=46,height=40,bg=BG,highlightthickness=0);mark.pack(side='left',padx=(0,12))
        mark.create_rectangle(1,2,44,37,fill=ORANGE,outline=ORANGE);mark.create_polygon(17,10,17,30,33,20,fill='white',outline='white')
        titles=ttk.Frame(header);titles.pack(side='left')
        ttk.Label(titles,text='Smart YT Downloader',font=('Segoe UI',22,'bold'),foreground=NAVY).pack(anchor='w')
        ttk.Label(titles,text='Highest available quality. Matching JPG thumbnails. One simple queue.',style='Muted.TLabel').pack(anchor='w',pady=(2,0))
        self.update_button=ttk.Button(header,text='Update engine',command=self.update);self.update_button.pack(side='right')
        links=ttk.Frame(wrap,padding=14,style='Card.TFrame');links.pack(fill='x',pady=(20,12))
        line=ttk.Frame(links,style='Card.TFrame');line.pack(fill='x')
        tk.Label(line,text='1  Paste YouTube video links',bg='white',fg=NAVY,font=('Segoe UI',11,'bold')).pack(side='left')
        ttk.Button(line,text='Paste',command=self.paste).pack(side='right');ttk.Button(line,text='Import .txt',command=self.import_text).pack(side='right',padx=6)
        self.links=tk.Text(links,height=3,font=('Segoe UI',11),wrap='none',relief='solid',borderwidth=1,highlightthickness=0,bg='#FBFCFE',fg=TEXT,insertbackground=NAVY)
        self.links.pack(fill='x',pady=(8,0));self.links.bind('<Control-Return>',lambda e:self.add())
        row=ttk.Frame(wrap);row.pack(fill='x',pady=(0,8))
        ttk.Label(row,text='2  Save to',font=('Segoe UI',10,'bold')).pack(side='left',padx=(0,10))
        self.output=tk.StringVar(value=self.state.settings.get('output',r'D:\YT Downloads'))
        ttk.Entry(row,textvariable=self.output).pack(side='left',fill='x',expand=True)
        ttk.Button(row,text='Browse',command=self.browse).pack(side='left',padx=(8,0))
        options=ttk.Frame(wrap);options.pack(fill='x',pady=(0,14))
        ttk.Label(options,text='Format').pack(side='left')
        mode=self.state.settings.get('mode');mode=mode if mode in MODES else next(iter(MODES))
        self.mode=tk.StringVar(value=mode);ttk.Combobox(options,textvariable=self.mode,values=list(MODES),state='readonly',width=24).pack(side='left',padx=(8,18))
        ttk.Label(options,text='Parallel videos').pack(side='left');self.parallel=tk.IntVar(value=self.state.settings.get('parallel',2))
        ttk.Combobox(options,textvariable=self.parallel,values=(1,2,3),state='readonly',width=3).pack(side='left',padx=(8,18))
        ttk.Label(options,text='Connections per video').pack(side='left');self.fragments=tk.IntVar(value=self.state.settings.get('fragments',8))
        ttk.Combobox(options,textvariable=self.fragments,values=(4,8,16),state='readonly',width=3).pack(side='left',padx=8)
        ttk.Button(options,text='Add to queue',command=self.add).pack(side='right')
        actions=ttk.Frame(wrap);actions.pack(fill='x',pady=(0,10))
        self.start_button=ttk.Button(actions,text='3  Start downloads',style='Primary.TButton',command=self.start);self.start_button.pack(side='left')
        ttk.Button(actions,text='Pause all',command=self.pause).pack(side='left',padx=8)
        ttk.Button(actions,text='Retry selected',command=self.retry).pack(side='left')
        ttk.Button(actions,text='Remove selected',command=self.remove).pack(side='left',padx=8)
        ttk.Button(actions,text='Open download folder',command=self.open_folder).pack(side='right')
        table_frame=ttk.Frame(wrap);table_frame.pack(fill='both',expand=True)
        self.tree=ttk.Treeview(table_frame,columns=('title','quality','state','progress','speed','eta'),show='headings',selectmode='extended',height=8)
        for name,text,width in [('title','Video',290),('quality','Quality',140),('state','Status',115),('progress','Progress',220),('speed','Speed',95),('eta','ETA',65)]:
            self.tree.heading(name,text=text);self.tree.column(name,width=width,minwidth=60,stretch=name in ('title','progress'))
        scroll=ttk.Scrollbar(table_frame,orient='vertical',command=self.tree.yview);self.tree.configure(yscrollcommand=scroll.set);scroll.pack(side='right',fill='y');self.tree.pack(side='left',fill='both',expand=True)
        for tag,color in [('Completed','#287747'),('Failed','#B93634'),('Needs retry','#9D6100'),('Paused','#63758B')]:self.tree.tag_configure(tag,foreground=color)
        self.tree.bind('<<TreeviewSelect>>',lambda e:self.selection());self.tree.bind('<Double-1>',lambda e:self.open_selected())
        lower=ttk.Frame(wrap);lower.pack(fill='x',pady=(12,0))
        self.preview=tk.Label(lower,bg='#E8EFF8',fg=MUTED,text='Thumbnail preview',width=27,height=6);self.preview.pack(side='left',padx=(0,14))
        detail=ttk.Frame(lower);detail.pack(side='left',fill='both',expand=True)
        self.detail=ttk.Label(detail,text='Select a video for details.',wraplength=720,justify='left');self.detail.pack(anchor='w')
        buttons=ttk.Frame(detail);buttons.pack(anchor='w',pady=(8,0))
        ttk.Button(buttons,text='Open video',command=self.open_selected).pack(side='left')
        ttk.Button(buttons,text='Open thumbnail',command=lambda:self.open_selected(True)).pack(side='left',padx=8)
        ttk.Button(buttons,text='View log',command=self.view_log).pack(side='left')
        self.status=ttk.Label(wrap,text=self.state.notice or self.controller.notice,style='Muted.TLabel',wraplength=1090);self.status.pack(fill='x',pady=(12,0))
        footer=ttk.Label(wrap,text='Named video + thumbnail only. Extra information is stored separately. Existing files are not overwritten.',style='Muted.TLabel',font=('Segoe UI',9))
        # Allocate the fixed footer/preview before the expanding queue. Otherwise
        # pack can consume their space and hide actions on shorter screens.
        table_frame.pack_forget();lower.pack_forget();self.status.pack_forget()
        footer.pack(side='bottom',anchor='w',pady=(5,0))
        self.status.pack(side='bottom',fill='x',pady=(12,0))
        lower.pack(side='bottom',fill='x',pady=(12,0))
        table_frame.pack(side='top',fill='both',expand=True)
        root.protocol('WM_DELETE_WINDOW',self.close);self.render();root.after(150,self.tick)
        def resize(event):
            if event.widget is root:
                self.detail.configure(wraplength=max(350,root.winfo_width()-340));self.status.configure(wraplength=max(350,root.winfo_width()-60))
        root.bind('<Configure>',resize)
    def save_settings(self):
        self.state.settings.update(output=self.output.get(),mode=self.mode.get(),parallel=max(1,min(3,self.parallel.get())),fragments=self.fragments.get());self.state.save()
    def paste(self):
        try:text=self.root.clipboard_get()
        except tk.TclError:self.status.configure(text='Clipboard is empty.');return
        self.links.insert('end',('\n' if self.links.get('1.0','end').strip() else '')+text)
    def import_text(self):
        name=filedialog.askopenfilename(filetypes=[('Text files','*.txt')])
        if name:
            text=Path(name).read_text(encoding='utf-8-sig');self.links.insert('end','\n'+text)
    def browse(self):
        folder=filedialog.askdirectory(initialdir=self.output.get() if Path(self.output.get()).is_dir() else 'D:/',mustexist=False)
        if folder:self.output.set(folder)
    def add(self):
        if not self.output.get().strip():messagebox.showinfo('Choose a folder','Choose a download folder first.');return
        self.save_settings();added,duplicates,errors=self.state.add(self.links.get('1.0','end'))
        self.links.delete('1.0','end')
        if errors:self.links.insert('1.0','\n'.join(e.split(': ',1)[0] for e in errors));messagebox.showinfo('Some links need checking','\n'.join(errors[:8]))
        self.controller.notice=f'{len(added)} added · {duplicates} already in this queue.';self.render()
        if self.controller.running:self.controller.pump()
    def start(self):
        if self.links.get('1.0','end').strip():self.add()
        self.save_settings()
        if not self.state.jobs:self.status.configure(text='Paste a video link first.');self.links.focus();return
        self.controller.start();self.render()
    def pause(self):self.controller.pause();self.render()
    def retry(self):
        keys=self.tree.selection()
        if not keys:self.status.configure(text='Select a failed or paused video to retry.');return
        self.controller.retry(keys);self.render()
    def remove(self):
        keys=set(self.tree.selection());active=keys&set(self.controller.active)
        if active:messagebox.showinfo('Pause first','Pause active downloads before removing them from the queue.');return
        self.state.jobs=[j for j in self.state.jobs if j.key not in keys];self.state.save();self.render()
    def selected(self):return self.controller.find(self.tree.selection()[0]) if self.tree.selection() else None
    def open_folder(self):
        job=self.selected();folder=Path(job.folder) if job and Path(job.folder).is_dir() else Path(self.output.get())
        folder.mkdir(parents=True,exist_ok=True);os.startfile(folder)
    def open_selected(self,thumbnail=False):
        job=self.selected();path=Path(job.thumbnail if thumbnail else job.video) if job else None
        if path and path.is_file():os.startfile(path)
        else:self.status.configure(text='This file is not ready yet. Select a completed download.')
    def view_log(self):
        job=self.selected();p=Path(self.state.settings.get('info_root',DATA))/'logs'/(job.key+'.log') if job else None
        if p and p.exists():os.startfile(p)
        else:self.status.configure(text='Select a started download to view its log.')
    def selection(self):
        job=self.selected()
        if not job:
            self.last_signature=None;self.photo=None;self.detail.configure(text='Select a video for details.');self.preview.configure(image='',text='Thumbnail preview',width=27,height=6);return
        self.detail.configure(text=job.title+'\n'+job.quality+' · '+job.state+'\n'+(job.error[:550] if job.error else job.url))
        signature=(job.key,job.thumbnail)
        if signature==self.last_signature:return
        self.last_signature=signature;self.photo=None
        try:
            from PIL import Image,ImageTk
            with Image.open(job.thumbnail) as image:
                image.thumbnail((210,118));self.photo=ImageTk.PhotoImage(image.copy())
            self.preview.configure(image=self.photo,text='',width=210,height=118)
        except (OSError,ValueError):self.preview.configure(image='',text='Thumbnail preview',width=27,height=6)
    def render(self):
        known=set(self.tree.get_children())
        for job in self.state.jobs:
            title=job.file_name or (job.title if job.title!='Waiting for video details' else job.url)
            if job.source_tab:title=job.source_tab+' · '+title
            values=(title,job.quality,job.state,job.progress,human_bytes(job.speed)+'/s' if job.speed else '—',f'{int(job.eta)//60}:{int(job.eta)%60:02}' if job.eta is not None else '—')
            if job.key in known:self.tree.item(job.key,values=values,tags=(job.state,));known.remove(job.key)
            else:self.tree.insert('', 'end',iid=job.key,values=values,tags=(job.state,))
        for key in known:self.tree.delete(key)
        done=sum(j.state=='Completed' for j in self.state.jobs)
        self.status.configure(text=f'{done}/{len(self.state.jobs)} completed · {len(self.controller.active)} active. '+self.controller.notice)
        self.update_button.configure(state='disabled' if self.controller.active or self.controller.updating else 'normal')
        self.start_button.configure(state='disabled' if self.controller.updating else 'normal');self.selection()
    def tick(self):
        changed=self.controller.poll()
        if changed:self.render()
        if self.closing and not self.controller.active:self.save_settings();self.root.destroy();return
        self.root.after(150,self.tick)
    def update(self):self.controller.update();self.render()
    def callback_error(self,typ,value,tb):
        logging.error('UI operation failed',exc_info=(typ,value,tb));messagebox.showerror('Could not finish',str(value)+'\nSee data/app.log for details.')
    def close(self):
        if self.controller.updating:messagebox.showinfo('Update running','Wait for the engine update to finish before closing.');return
        if self.controller.active and not messagebox.askyesno('Pause and close?','Pause active downloads and close? Partial files will be kept for resume.'):return
        self.closing=True;self.controller.pause()
        if not self.controller.active:self.save_settings();self.root.destroy()

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--smoke',action='store_true');parser.add_argument('--start',action='store_true');args=parser.parse_args()
    DATA.mkdir(exist_ok=True);logging.basicConfig(level=logging.INFO,handlers=[RotatingFileHandler(DATA/'app.log',maxBytes=1_000_000,backupCount=2,encoding='utf-8')])
    root=tk.Tk()
    try:
        with VideoLock(DATA/'app.lock'):
            app=App(root)
            if args.smoke:
                root.update();print(json.dumps({'title':root.title(),'widgets':len(root.winfo_children()),'queue_rows':len(app.tree.get_children())}));root.destroy();return
            if args.start:root.after(500,app.start)
            root.mainloop()
    except RuntimeError as e:root.withdraw();messagebox.showinfo('Smart YT Downloader',str(e).replace('This video is already downloading in another process.','Smart YT Downloader is already open.'));root.destroy()

if __name__=='__main__':main()
