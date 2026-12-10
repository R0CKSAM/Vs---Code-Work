"""Read-only verified download states and Hindi-reference selection flags."""
from pathlib import Path
from collections import Counter
import json
from PIL import Image
from core import DATA

def main():
    folder=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat\Hindi_reference_search')
    plan=json.loads((folder/'selected_15_per_language.json').read_text(encoding='utf-8'))
    state=json.loads((DATA/'state.json').read_text(encoding='utf-8'))
    rows=[]
    for job in state['jobs']:
        valid=False
        video=Path(job.get('video') or '__missing__');thumbnail=Path(job.get('thumbnail') or '__missing__')
        if job['state']=='Completed' and video.is_file() and video.stat().st_size and thumbnail.is_file():
            try:
                with Image.open(thumbnail) as image:
                    valid=image.format=='JPEG';image.verify()
            except (OSError,ValueError):valid=False
        rows.append({'id':job['video_id'],'tab':job['source_tab'],'state':job['state'],'valid':valid,'error':job.get('error','')})
    print(json.dumps({'plan':[{key:r.get(key) for key in ('language','video_id','name','kind','reference_guest')} for r in plan['videos']],'jobs':rows,'counts':dict(Counter(j['state'] for j in state['jobs']))},ensure_ascii=True))

if __name__=='__main__':main()
