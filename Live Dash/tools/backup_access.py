"""Consistent local backup of accounts, references and LAN CA; excludes plaintext passwords."""
import datetime as dt
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import tempfile
import zipfile

ROOT=Path(__file__).resolve().parents[1]


def backup(root=ROOT):
    folder=root/'data'/'backups';folder.mkdir(parents=True,exist_ok=True)
    target=folder/('workspace_'+dt.datetime.now(dt.timezone.utc).strftime('%Y%m%d_%H%M%S_%f')+'.zip')
    with tempfile.TemporaryDirectory(dir=root/'data') as temporary:
        snapshot=Path(temporary)/'access.sqlite'
        with closing(sqlite3.connect('file:'+str((root/'data'/'access.sqlite').as_posix())+'?mode=ro',uri=True)) as source:
            with closing(sqlite3.connect(snapshot)) as dest:
                source.backup(dest)
                # Restoring accounts must not resurrect a previously revoked login.
                dest.execute('DELETE FROM sessions');dest.execute('DELETE FROM attempts');dest.commit()
        with closing(sqlite3.connect(snapshot)) as check:
            if check.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Account backup failed integrity validation.')
            accounts=check.execute('SELECT count(*) FROM users').fetchone()[0]
        files={'data/access.sqlite':snapshot}
        # Online SQLite backup includes committed WAL pages; copying the live file
        # alone can silently lose the latest CMS imports and title history.
        catalogue=root/'data'/'vod'/'catalogue.sqlite'
        if catalogue.exists():
            catalogue_snapshot=Path(temporary)/'catalogue.sqlite'
            with closing(sqlite3.connect('file:'+catalogue.as_posix()+'?mode=ro',uri=True)) as source:
                with closing(sqlite3.connect(catalogue_snapshot)) as dest:source.backup(dest)
            with closing(sqlite3.connect(catalogue_snapshot)) as check:
                if check.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('Catalogue backup failed integrity validation.')
            files['data/vod/catalogue.sqlite']=catalogue_snapshot
        for relative in ['settings.json','channel_mapping.json','client_ua_rules.json','data/reference/ua_lookup.parquet','data/reference/asn_lookup.json','data/lan/Caddyfile']:
            path=root/relative
            if path.exists():files[relative]=path
        authority=root/'data'/'lan'/'caddy-data'/'pki'/'authorities'/'local'
        for name in ['root.crt','root.key','intermediate.crt','intermediate.key']:
            path=authority/name
            if path.exists():files[path.relative_to(root).as_posix()]=path
        manifest={name:hashlib.sha256(path.read_bytes()).hexdigest() for name,path in files.items()}
        staged=target.with_suffix('.zip.partial')
        try:
            with zipfile.ZipFile(staged,'w',compression=zipfile.ZIP_DEFLATED) as archive:
                for name,path in files.items():archive.write(path,name)
                archive.writestr('manifest.json',json.dumps(manifest,indent=2))
            with zipfile.ZipFile(staged) as archive:
                if archive.testzip() is not None:raise ValueError('Backup archive failed verification.')
                for name,expected in manifest.items():
                    if hashlib.sha256(archive.read(name)).hexdigest()!=expected:raise ValueError('Backup checksum mismatch.')
            staged.replace(target)
        finally:staged.unlink(missing_ok=True)
    return {'saved':str(target),'bytes':target.stat().st_size,'accounts':accounts,'files':len(files),'verified':True}


if __name__=='__main__':print(json.dumps(backup(),indent=2))
