"""Export the public client trust bundle; never copy CA private keys."""
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]


def export_bundle():
    settings=json.loads((ROOT/'settings.json').read_text(encoding='utf-8-sig'))
    cert=ROOT/'data'/'lan'/'caddy-data'/'pki'/'authorities'/'local'/'root.crt'
    if not cert.exists():return False
    folder=ROOT/'LAN Access';folder.mkdir(exist_ok=True)
    raw=cert.read_bytes();(folder/'STREAM-LAN-Root.crt').write_bytes(raw)
    url='https://'+settings['allowed_hosts'][0]+':'+str(settings['lan_port'])+'/'
    (folder/'connection.json').write_text(json.dumps({'url':url,'certificate_sha256':hashlib.sha256(raw).hexdigest()},indent=2),encoding='utf-8')
    (folder/'Open STREAM.url').write_text('[InternetShortcut]\nURL='+url+'\n',encoding='utf-8')
    return True


if __name__=='__main__':
    print('Public LAN client bundle refreshed.' if export_bundle() else 'Start the HTTPS proxy first, then run this exporter again.')
