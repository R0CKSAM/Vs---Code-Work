"""Clean named outputs. All receipts, partial files and logs stay elsewhere."""
from pathlib import Path
import errno
import os
import re
import shutil
import uuid
from core import atomic_json

def safe_name(value,fallback='Untitled'):
    text=re.sub(r'[<>:"/\\|?*\x00-\x1f]',' ',str(value or ''))
    text=' '.join(text.split()).strip(' .')[:110].rstrip(' .')
    if not text:text=fallback
    if re.fullmatch(r'(?i:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\..*)?',text):text='_'+text
    return text

def target_folder(job):
    if not job.dest_dir:return None
    folder=Path(job.dest_dir).resolve();root=Path(job.organization_root or job.dest_dir).resolve()
    folder.relative_to(root)
    return folder

def stored_video(folder,job):
    """A partial receipt can retain a finished video while only its image retries."""
    import json
    allowed=target_folder(job) or folder
    for name in ('incomplete.json','completed.json'):
        try:
            saved=json.loads((folder/name).read_text(encoding='utf-8'))
            if saved.get('mode')!=job.mode:continue
            video=Path(saved['video']).resolve();video.relative_to(allowed.resolve())
            if video.is_file() and video.stat().st_size:return video
        except (OSError,ValueError,KeyError,TypeError):pass
    return None

def move_without_overwrite(source,destination):
    source=Path(source).resolve();destination=Path(destination).resolve()
    if source==destination:return destination
    if destination.exists():raise FileExistsError('Destination already exists; it was not overwritten: '+str(destination))
    destination.parent.mkdir(parents=True,exist_ok=True)
    try:source.rename(destination)
    except OSError as error:
        if error.errno!=errno.EXDEV and getattr(error,'winerror',None)!=17:raise
        temporary=destination.with_name('.'+destination.name+'.'+uuid.uuid4().hex+'.moving')
        try:
            shutil.copy2(source,temporary)
            if temporary.stat().st_size!=source.stat().st_size:raise OSError('File copy did not finish.')
            temporary.rename(destination);source.unlink()
        finally:temporary.unlink(missing_ok=True)
    return destination

def jpeg_thumbnail(source,staging):
    """Convert pixels, not just the extension. Preserve the source in metadata."""
    from PIL import Image,ImageOps
    source=Path(source)
    with Image.open(source) as image:
        if image.format=='JPEG' and source.suffix.lower()=='.jpg':return source
        image=ImageOps.exif_transpose(image)
        if image.mode in ('RGBA','LA') or 'transparency' in image.info:
            rgba=image.convert('RGBA');rgb=Image.new('RGB',rgba.size,'white');rgb.paste(rgba,mask=rgba.getchannel('A'))
        else:rgb=image.convert('RGB')
        destination=staging/('thumbnail-jpg-'+uuid.uuid4().hex+'.jpg')
        rgb.save(destination,'JPEG',quality=100,subsampling=0,optimize=True)
    with Image.open(destination) as check:
        check.verify()
    return destination

def finalize(job,staging,result):
    target=target_folder(job)
    if target is None:return result
    target.mkdir(parents=True,exist_ok=True)
    import json
    old={}
    for name in ('completed.json','incomplete.json'):
        try:old.update(json.loads((staging/name).read_text(encoding='utf-8')))
        except (OSError,ValueError):pass
    stem=safe_name(job.file_name or result.get('title'),job.video_id)
    result=dict(result)
    if result.get('thumbnail'):result['thumbnail']=str(jpeg_thumbnail(result['thumbnail'],staging))
    def conflict(candidate):
        for key in ('video','thumbnail'):
            if not result.get(key):continue
            source=Path(result[key]);destination=target/(candidate+source.suffix.lower())
            if destination.exists() and source.resolve()!=destination.resolve() and old.get(key)!=str(destination):return True
        return False
    if conflict(stem):stem=safe_name(stem[:90]+' ['+job.video_id+']')
    if conflict(stem):raise FileExistsError('An unrelated file already uses this name; no file was overwritten: '+stem)
    # Record media paths after each move, so a network interruption during
    # the next file can resume without downloading an already moved video.
    checkpoint=dict(result)
    for key in ('video','thumbnail'):
        if not result.get(key):continue
        source=Path(result[key]);destination=target/(stem+source.suffix.lower())
        if destination.exists() and source.resolve()!=destination.resolve() and old.get(key)==str(destination):
            result[key]=str(destination);continue
        result[key]=str(move_without_overwrite(source,destination))
        checkpoint[key]=result[key]
        atomic_json(staging/'incomplete.json',checkpoint)
    result['folder']=str(target)
    atomic_json(staging/'destination.json',{'stem':stem,'video_id':job.video_id,'folder':str(target)})
    return result
