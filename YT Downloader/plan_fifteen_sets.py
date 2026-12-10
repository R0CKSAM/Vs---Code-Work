"""Exactly 15 per language: Hindi guests first, newest full uploads as fillers."""
from pathlib import Path
from collections import Counter
import json
import re
from core import DATA,atomic_json
from find_language_episodes import OUT,CHANNELS,ALIASES,full_episode,title_matches

def build_plan(state,matches,catalogues):
    hindi=[j for j in state['jobs'] if j['source_tab']=='Hindi']
    if len(hindi)!=15:raise ValueError('Expected exactly 15 Hindi reference videos.')
    plan=[{'language':'Hindi','video_id':j['video_id'],'url':j['url'],'name':j['file_name'],'kind':'Hindi reference','reference_guest':j['file_name'],'title':j['title']} for j in hindi]
    summaries={}
    for language in CHANNELS:
        selected=[];seen=set()
        for row in matches:
            if row['language']!=language or not row.get('video_id'):continue
            if row['status'] not in ('Already in queue','Found full-length guest match'):continue
            if row['video_id'] in seen:continue
            selected.append({'language':language,'video_id':row['video_id'],'url':row['url'],'name':row['guest'],'kind':'Hindi guest match','reference_guest':row['guest'],'title':row['title'],'minutes':row['minutes']});seen.add(row['video_id'])
        matched=len(selected)
        # /videos was read in YouTube's newest-first order. Archived streams
        # are excluded here: fillers must be recent full episode uploads.
        for index,entry in enumerate(catalogues[language]['entries']):
            if len(selected)>=15:break
            if entry['id'] in seen or not full_episode(entry):continue
            if entry.get('live_status') in ('is_live','is_upcoming','was_live','post_live'):continue
            if any(title_matches(entry['title'],aliases) for aliases in ALIASES):continue
            name=re.split(r'\s+in\s+Aap\s+Ki\s+Adalat\b',entry['title'],maxsplit=1,flags=re.I)[0].strip()
            if not name or name.lower().startswith('aap ki adalat'):continue
            selected.append({'language':language,'video_id':entry['id'],'url':'https://www.youtube.com/watch?v='+entry['id'],'name':name,'kind':'Latest full-episode filler','reference_guest':'','title':entry['title'],'minutes':round(entry['duration']/60,1),'catalogue_position':index+1});seen.add(entry['id'])
        if len(selected)!=15 or len(seen)!=15:raise ValueError('Could not form a unique 15-video set for '+language)
        summaries[language]={'Hindi_guest_matches':matched,'latest_fillers':15-matched,'filler_names':[r['name'] for r in selected if r['kind']=='Latest full-episode filler']}
        by_reference={r['reference_guest']:r for r in selected if r['kind']=='Hindi guest match'}
        fillers=iter(r for r in selected if r['kind']=='Latest full-episode filler')
        for ref in hindi:
            row=by_reference.get(ref['file_name'])
            if row is None:row={**next(fillers),'replaces_reference_guest':ref['file_name']}
            plan.append(row)
    assert len(plan)==135 and set(Counter(r['language'] for r in plan).values())=={15}
    return {'root':r'Y:\Aap Ki Adalat','extras_root':r'D:\YT Downloads\Extra_downloads\Aap Ki Adalat','total':len(plan),'languages':summaries,'videos':plan}

if __name__=='__main__':
    state=json.loads((DATA/'state.json').read_text(encoding='utf-8'));matches=json.loads((OUT/'guest_language_matches.json').read_text(encoding='utf-8'))
    cats={lang:json.loads((OUT/(lang+'_catalogue.json')).read_text(encoding='utf-8')) for lang in CHANNELS}
    plan=build_plan(state,matches,cats);atomic_json(OUT/'selected_15_per_language.json',plan)
    print(json.dumps({k:v for k,v in plan.items() if k!='videos'},indent=2),flush=True)
