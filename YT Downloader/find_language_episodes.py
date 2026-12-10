"""Read official regional video catalogues and match the Hindi guest list."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor,as_completed
import argparse
import csv
import json
import math
import re
import time
from yt_dlp import YoutubeDL
from core import DATA,atomic_json,video_folder

INFO=Path(r'D:\YT Downloads\_metadata\Aap Ki Adalat')
OUT=INFO/'Hindi_reference_search'
CHANNELS={
 'Bangla':'https://www.youtube.com/channel/UCtrvBebq0F4tcev09PJeb_g',
 'Gujarati':'https://www.youtube.com/channel/UCjYFQcj7whssSTpcwDPQIqA',
 'Tamil':'https://www.youtube.com/channel/UCwGS83-I8-4nXLxAd3egHSw',
 'Odia':'https://www.youtube.com/channel/UC2M2P2HjjOBPiyJI1ax1AUg',
 'Malayalam':'https://www.youtube.com/channel/UCw785mKxeVHW-U8ZOSAIBXQ',
 'Marathi':'https://www.youtube.com/@AapKiAdalatinMarathi',
 'Telugu':'https://www.youtube.com/channel/UCgXLcwKYggGQ3xNj55JGVzw',
 'Kannada':'https://www.youtube.com/@AapKiAdalatinKannada',
}
ALIASES=[
 ['anil agarwal','anil agarawal'],['bobby deol'],['yash'],['pankaj tripathi','pankaj tripathy'],
 ['kailash kher'],['manoj bajpayee','manoj bajpai','manoj vajpayee'],['yogi adityanath','cm yogi','yogi'],
 ['gautam adani','goutam adani'],['kapil sharma'],['nishikant dubey','nishikant dube','nishikant'],
 ['aamir khan','amir khan'],['kangana ranaut'],['akshay kumar'],['nirahua','dinesh lal yadav'],
 ['mary kom','mary com','marry kom','marry com'],
]

def title_matches(title,aliases):
    title=re.sub(r'[^a-z0-9]+',' ',title.lower()).strip()
    return any((' '+alias+' ') in (' '+title+' ') for alias in aliases)

def full_episode(entry):
    duration=entry.get('duration') or 0
    title=entry.get('title') or ''
    return 1800<=duration<=10800 and entry.get('live_status') not in ('is_live','is_upcoming') and not re.search(r'\b(promo|teaser|trailer|shorts?|clips?|highlights?|chunks?|compilation|part\s*\d+|public reaction|24\s*x\s*7|hearing impaired)\b',title,re.I)

def add_archived_streams(language):
    """A completed livestream can be a full episode; don't miss that tab."""
    path=OUT/(language+'_catalogue.json');result=json.loads(path.read_text(encoding='utf-8'))
    if result.get('streams_checked'):return language,result
    class Log:
        def debug(self,*a):pass
        def warning(self,*a):pass
        def error(self,message):print(language+' streams: '+str(message),flush=True)
    options={'extract_flat':'in_playlist','skip_download':True,'ignoreerrors':True,'lazy_playlist':True,'playlistend':1000,'socket_timeout':15,'retries':1,'extractor_retries':1,'quiet':True,'logger':Log()}
    known={e['id'] for e in result['entries']};added=0
    with YoutubeDL(options) as ydl:
        info=ydl.extract_info(CHANNELS[language]+'/streams',download=False)
        for entry in (info or {}).get('entries') or []:
            if not entry or not entry.get('id') or entry['id'] in known:continue
            known.add(entry['id']);result['entries'].append({k:entry.get(k) for k in ('id','title','duration','channel','channel_id','url','live_status','availability','view_count','upload_date')});added+=1
    result['streams_checked']=True;atomic_json(path,result)
    print(language+': '+str(added)+' archived/live-stream entries checked',flush=True)
    return language,result

def catalogue(language,refresh=False):
    path=OUT/(language+'_catalogue.json')
    if path.exists() and not refresh:
        return language,json.loads(path.read_text(encoding='utf-8'))
    class Log:
        def debug(self,*a):pass
        def warning(self,message):print(language+' warning: '+str(message),flush=True)
        def error(self,message):print(language+' error: '+str(message),flush=True)
    options={'extract_flat':'in_playlist','skip_download':True,'ignoreerrors':True,'lazy_playlist':True,
             'playlistend':2000,'socket_timeout':20,'retries':2,'extractor_retries':1,'quiet':True,'logger':Log()}
    print('Reading '+language+' official uploads...',flush=True)
    with YoutubeDL(options) as ydl:
        info=ydl.extract_info(CHANNELS[language]+'/videos',download=False)
        if not info:raise RuntimeError('Channel catalogue was unavailable: '+language)
        result={'language':language,'channel_id':info.get('channel_id') or info.get('id'),'channel':info.get('channel') or info.get('title'),'channel_url':CHANNELS[language],'entries':[]}
        for entry in info.get('entries') or []:
            if not entry or not entry.get('id'):continue
            result['entries'].append({k:entry.get(k) for k in ('id','title','duration','channel','channel_id','url','live_status','availability','view_count','upload_date')})
            if len(result['entries'])%100==0:print(language+': '+str(len(result['entries']))+' upload titles checked',flush=True)
    atomic_json(path,result)
    print(language+': '+str(len(result['entries']))+' uploads; '+str(sum(full_episode(e) for e in result['entries']))+' full-length candidates',flush=True)
    return language,result

def match(catalogues):
    state=json.loads((DATA/'state.json').read_text(encoding='utf-8'))
    references=[j for j in state['jobs'] if j['source_tab']=='Hindi']
    if len(references)!=len(ALIASES):raise ValueError('Review changed Hindi references before matching.')
    existing={(j['source_tab'],j['video_id']):j for j in state['jobs']}
    rows=[];selections=[]
    for ref,aliases in zip(references,ALIASES):
        metadata=json.loads((video_folder(ref['output'],ref['video_id'])/'details.info.json').read_text(encoding='utf-8'))
        reference_duration=metadata.get('duration') or 3600
        for language in CHANNELS:
            catalogue_data=catalogues.get(language,{})
            candidates=[e for e in catalogue_data.get('entries',[]) if title_matches(e.get('title',''),aliases) and full_episode(e)]
            candidates.sort(key=lambda e:(0 if (language,e['id']) in existing else 1,abs(math.log((e.get('duration') or 1)/reference_duration))))
            chosen=candidates[0] if candidates else None
            row={'guest':ref['file_name'],'language':language,'reference_url':ref['url'],'reference_minutes':round(reference_duration/60,1),'status':'Not found in checked uploads','url':'','title':'','minutes':'','duration_ratio':'','channel_url':CHANNELS[language],'video_id':''}
            if chosen:
                duration=chosen['duration'];ratio=duration/reference_duration
                acceptable=.65<=ratio<=1.35
                current=existing.get((language,chosen['id']))
                # Existing full episodes were explicitly supplied by the user;
                # retain them even when they are a different-length interview.
                row.update(status='Already in queue' if current else 'Found full-length guest match' if acceptable else 'Review episode length',url='https://www.youtube.com/watch?v='+chosen['id'],title=chosen['title'],minutes=round(duration/60,1),duration_ratio=round(ratio,3),video_id=chosen['id'])
                if acceptable and not current:selections.append(row.copy())
            rows.append(row)
    atomic_json(OUT/'guest_language_matches.json',rows)
    atomic_json(OUT/'new_episode_candidates.json',selections)
    with (OUT/'guest_language_matches.csv').open('w',encoding='utf-8-sig',newline='') as stream:
        writer=csv.DictWriter(stream,fieldnames=list(rows[0]));writer.writeheader();writer.writerows(rows)
    from collections import Counter
    print(json.dumps({'reference_guests':len(references),'languages':len(CHANNELS),'coverage':dict(Counter(r['status'] for r in rows)),'new_candidates':len(selections),'report':str(OUT/'guest_language_matches.csv')},indent=2),flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--language',choices=list(CHANNELS));parser.add_argument('--refresh',action='store_true');parser.add_argument('--include-streams',action='store_true');args=parser.parse_args()
    OUT.mkdir(parents=True,exist_ok=True);languages=[args.language] if args.language else list(CHANNELS)
    catalogues={};errors={}
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures={pool.submit(catalogue,lang,args.refresh):lang for lang in languages}
        for future in as_completed(futures):
            lang=futures[future]
            try:
                key,value=future.result()
                if args.include_streams:key,value=add_archived_streams(key)
                catalogues[key]=value
            except Exception as error:errors[lang]=str(error);print(lang+' failed: '+str(error),flush=True)
    atomic_json(OUT/'search_errors.json',errors)
    if not args.language:match(catalogues)

if __name__=='__main__':main()
