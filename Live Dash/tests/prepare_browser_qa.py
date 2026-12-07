"""Create/remove isolated audit accounts; never reads the initial admin password."""
import argparse
import json
from pathlib import Path
import re
import secrets
import sys
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from access import AccessStore

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--cleanup',action='store_true');args=parser.parse_args()
    folder=ROOT/'data'/'browser-qa';folder.mkdir(exist_ok=True);file=folder/'credentials.json'
    access=AccessStore(ROOT/'data'/'access.sqlite')
    try:
        if file.exists():
            old=json.loads(file.read_text(encoding='utf-8'))
            with access.transaction():
                for name in [old['admin'],old['viewer']]:
                    if not re.fullmatch(r'audit_[0-9a-f]{8}(?:@example\.test)?',name):raise ValueError('Refusing to remove a non-audit account.')
                    row=access.con.execute('SELECT name FROM users WHERE username=?',[name]).fetchone()
                    if row and row['name'] not in {'QA Audit Administrator','QA Temporary Viewer'}:raise ValueError('Audit account label changed; refusing removal.')
                    access.con.execute('DELETE FROM users WHERE username=?',[name]);access.audit('automated audit','audit.account_removed',name)
            file.unlink()
        if not args.cleanup:
            credentials={'admin':'audit_'+secrets.token_hex(4)+'@example.test','password':secrets.token_urlsafe(24),
                         'viewer':'audit_'+secrets.token_hex(4)+'@example.test','viewer_password':secrets.token_urlsafe(24),
                         'viewer_reset':secrets.token_urlsafe(24),'viewer_final':secrets.token_urlsafe(24)}
            access.create(credentials['admin'],'QA Audit Administrator',credentials['password'],'admin',actor='automated audit',must_change=False)
            file.write_text(json.dumps(credentials),encoding='utf-8');print('Temporary audit accounts prepared; passwords stay in the protected fixture file.')
        else:print('Temporary audit accounts and sessions removed; audit history retained.')
    finally:access.close()
