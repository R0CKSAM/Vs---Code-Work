"""Confirm discovered URLs still resolve to the expected regional channel."""
from concurrent.futures import ThreadPoolExecutor,as_completed
import json
import time
import urllib.parse
import urllib.request
from core import atomic_json
from find_language_episodes import OUT

def check(row):
    endpoint='https://www.youtube.com/oembed?format=json&url='+urllib.parse.quote(row['url'],safe='')
    error=''
    for attempt in range(3):
        try:
            with urllib.request.urlopen(endpoint,timeout=20) as response:data=json.load(response)
            expected='aap ki adalat in '+row['language'].lower()
            if data.get('author_name','').lower().strip()!=expected:raise ValueError('Uploader does not match the official language channel.')
            return {**row,'verified_author':data['author_name'],'verified_author_url':data['author_url'],'verified_title':data['title']}
        except Exception as exc:error=str(exc);time.sleep(attempt+1)
    return {**row,'verification_error':error}

def main():
    rows=json.loads((OUT/'new_episode_candidates.json').read_text(encoding='utf-8'));approved=[];held=[]
    with ThreadPoolExecutor(max_workers=4) as pool:
        for future in as_completed([pool.submit(check,row) for row in rows]):
            row=future.result()
            (held if row.get('verification_error') else approved).append(row)
    approved.sort(key=lambda r:(r['language'],r['guest'].lower()))
    atomic_json(OUT/'approved_episodes.json',approved);atomic_json(OUT/'unverified_episodes.json',held)
    print(json.dumps({'verified':len(approved),'held':len(held),'held_reasons':[{k:r[k] for k in ('guest','language','verification_error')} for r in held]},indent=2),flush=True)

if __name__=='__main__':main()
