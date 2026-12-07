"""Install the official checksum-verified Caddy binary and prepare private LAN HTTPS."""
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.request import Request,urlopen
import zipfile

ROOT=Path(__file__).resolve().parents[1]


def fetch(url):
    with urlopen(Request(url,headers={'User-Agent':'STREAM-Live-Dash-LAN-Setup'}),timeout=90) as response:return response.read()


if __name__=='__main__':
    settings=json.loads((ROOT/'settings.json').read_text(encoding='utf-8-sig'))
    folder=ROOT/'data'/'lan';folder.mkdir(parents=True,exist_ok=True)
    binary=folder/'caddy.exe'
    if not binary.exists():
        release=json.loads(fetch('https://api.github.com/repos/caddyserver/caddy/releases/latest'))
        archive=next(a for a in release['assets'] if a['name'].endswith('_windows_amd64.zip'))
        checksum=next(a for a in release['assets'] if a['name'].endswith('_checksums.txt'))
        raw=fetch(archive['browser_download_url']);lines=fetch(checksum['browser_download_url']).decode().splitlines()
        expected=next(line.split()[0] for line in lines if line.split()[-1].lstrip('*')==archive['name'])
        digest=hashlib.sha512 if len(expected)==128 else hashlib.sha256
        actual=digest(raw).hexdigest()
        if actual!=expected:raise SystemExit('Caddy download checksum mismatch; nothing installed.')
        if archive.get('digest') and archive['digest']!='sha256:'+hashlib.sha256(raw).hexdigest():
            raise SystemExit('Caddy release asset digest mismatch; nothing installed.')
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            executable=z.read('caddy.exe')
        binary.write_bytes(executable)
        (folder/'binary-source.json').write_text(json.dumps({'version':release['tag_name'],'source':archive['browser_download_url'],
             'archive_sha256':hashlib.sha256(raw).hexdigest(),'release_checksum':actual,
             'binary_sha256':hashlib.sha256(executable).hexdigest()},indent=2),encoding='utf-8')
    hosts=list(dict.fromkeys([*settings['allowed_hosts'],'127.0.0.1','localhost']))
    if not all(re.fullmatch(r'[a-zA-Z0-9.-]+',host) for host in hosts):raise SystemExit('Invalid configured LAN hostname.')
    port=int(settings.get('lan_port',8789))
    ports=list(dict.fromkeys([port,*map(int,settings.get('lan_alias_ports',[]))]))
    if any(not 1024<=number<=65535 or number in {int(settings['port']),20199} for number in ports):
        raise SystemExit('Choose unused HTTPS ports from 1024 to 65535, excluding backend/admin ports.')
    sites=', '.join('https://'+host+':'+str(number) for number in ports for host in hosts)
    storage=(folder/'caddy-data').as_posix();log=(ROOT/'logs'/'lan-access.json').as_posix()
    networks=' '.join(settings['allowed_networks'])
    text=f'''{{
    admin 127.0.0.1:20199
    auto_https disable_redirects
    skip_install_trust
    storage file_system {{
        root "{storage}"
    }}
    servers {{
        protocols h1 h2
    }}
}}
{sites} {{
    tls internal
    @outside not remote_ip 127.0.0.1 ::1 {networks}
    respond @outside "Private network access only" 403
    reverse_proxy 127.0.0.1:{int(settings['port'])}
    log {{
        format filter {{
            wrap json
            fields {{
                request>uri delete
            }}
        }}
        output file "{log}" {{
            roll_size 5MiB
            roll_keep 3
        }}
    }}
}}
'''
    (folder/'Caddyfile').write_text(text,encoding='utf-8')
    settings['lan_enabled']=True
    (ROOT/'settings.json').write_text(json.dumps(settings,indent=2)+'\n',encoding='utf-8')
    from export_lan_bundle import export_bundle
    export_bundle()
    print(json.dumps({'binary':str(binary),'config':str(folder/'Caddyfile'),'lan_url':'https://'+settings['allowed_hosts'][0]+':'+str(port),'status':'Prepared; run manage.ps1 -Action Start.'}))
