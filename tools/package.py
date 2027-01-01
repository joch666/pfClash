"""Assemble offline, ABI-local packages, one archive per FreeBSD architecture."""
import gzip
import hashlib
from io import BytesIO
import json
from pathlib import Path
import subprocess
import sys
import tarfile
from cross import ARCH, ROOT, WORK, verified

VERSION = '0.3.0'
CORE = 'v1.19.36'
DIST = ROOT / 'dist'
ASSETS = {
    'amd64': ('amd64-v1', 'f94c35767c53009a47a10437e1d6ef905b9bfe4a6b722a3a58408a68fccdf6ac'),
    'arm64': ('arm64', '464fe1546fdfc71d9ab2483e8dd1409ebcff88a2267b7b0fcbf6ac56b30173d7'),
}


def text(name):
    return (ROOT / name).read_text(encoding='utf-8')


def html():
    scripts = '\n'.join(text('web/' + f) for f in ('features.js', 'rules.js', 'databases.js', 'app.js'))
    return text('web/index.html').replace('/* STYLE */', text('web/style.css')).replace('/* SCRIPT */', scripts)


def rust_notices(target):
    metadata = json.loads(subprocess.check_output([
        'cargo', 'metadata', '--format-version', '1', '--locked', '--filter-platform', target
    ], cwd=ROOT))
    notices = []
    for crate in sorted(metadata['packages'], key=lambda c: c['name']):
        if not crate['source']:
            continue
        folder = Path(crate['manifest_path']).parent
        notices.append(f"{crate['name']} {crate['version']} — {crate['license']}")
        licenses = sorted(f for f in folder.iterdir() if f.is_file() and
                          f.name.upper().startswith(('COPYING', 'COPYRIGHT', 'LICENSE', 'NOTICE')))
        if not licenses:
            raise ValueError(f"Missing license files for {crate['name']}")
        for path in licenses:
            notices.append(path.name + '\n' + path.read_text(encoding='utf-8'))
    return '\n\n'.join(notices).encode()


def bundle(arch):
    cpu = ARCH[arch][0]
    suffix, sha = ASSETS[arch]
    asset = f'mihomo-freebsd-{suffix}-{CORE}.gz'
    verified(WORK / asset, f'https://github.com/MetaCubeX/mihomo/releases/download/{CORE}/{asset}', sha)
    src = WORK / 'mihomo-src.tar.gz'
    verified(src, f'https://codeload.github.com/MetaCubeX/mihomo/tar.gz/refs/tags/{CORE}',
             '5aa7833cb1aa17b39131f6423da2c87180d7a7e18a556634b3339b809b00122a')
    with tarfile.open(src) as source:
        license_text = source.extractfile('mihomo-' + CORE[1:] + '/LICENSE').read()
    binary = (ROOT / 'target' / (cpu + '-unknown-freebsd') / 'release/pfclash').read_bytes()
    assert binary[:4] == b'\x7fELF' and binary[7] == 9 and binary[18] == (62 if arch == 'amd64' else 183)
    core = gzip.decompress((WORK / asset).read_bytes())
    assert core[:4] == b'\x7fELF' and core[18] == binary[18]
    share = 'share/pfSense-pkg-Clash/'
    files = {
        'libexec/pfclash/pfclash': binary,
        'libexec/pfclash/mihomo': core,
        'libexec/pfclash/manage.php': text('pfsense/manage.php').encode(),
        'etc/rc.d/pfclash.sh': text('pfsense/pfclash.sh').encode(),
        'pkg/pfclash.xml': text('pfsense/pfclash.xml').encode(),
        'pkg/pfclash.inc': text('pfsense/pfclash.inc').encode(),
        'www/pfclash.php': text('pfsense/pfclash.php').encode(),
        share+'index.html': html().encode(),
        share+'info.xml': text('pfsense/info.xml').encode(),
        share+'LICENSE': text('LICENSE').encode(),
        share+'Rust-NOTICES.txt': rust_notices(cpu + '-unknown-freebsd'),
        share+'Mihomo-LICENSE': license_text,
    }
    manifest = {
        'name': 'pfSense-pkg-Clash', 'version': VERSION, 'origin': 'net/pfSense-pkg-Clash',
        'comment': 'Clash for pfSense', 'desc': 'Local Rust manager and transparent LAN bridge with Mihomo',
        'maintainer': 'root@localhost', 'www': 'https://github.com/joch666/pfClash',
        'prefix': '/usr/local', 'files': {'/usr/local/'+name: '' for name in files},
        'scripts': {name: text('pfsense/'+name+'.sh') for name in ['post-install', 'pre-deinstall']},
    }
    payload = {'files/usr/local/'+name: data for name, data in files.items()}
    payload['manifest.json'] = json.dumps(manifest, indent=2).encode()
    payload['ARCH'] = (arch+'\n').encode()
    for file in ('install.sh', 'uninstall.sh'):
        payload[file] = text('pfsense/'+file).encode()
    payload['mihomo-source-'+CORE+'.tar.gz'] = src.read_bytes()
    payload['SHA256'] = ''.join(hashlib.sha256(data).hexdigest()+'  '+path+'\n' for path, data in payload.items()).encode()
    DIST.mkdir(exist_ok=True)
    archive = DIST / f'pfclash-{VERSION}-{arch}.tar.gz'
    with archive.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw,mode='wb',mtime=0,compresslevel=6) as gz, tarfile.open(fileobj=gz,mode='w|') as f:
        for path,data in payload.items():
            item = tarfile.TarInfo('pfclash/'+path)
            item.mode = 0o755 if path.endswith(('.sh','/pfclash','/mihomo')) else 0o644
            item.size = len(data)
            item.uname, item.gname = 'root', 'wheel'
            f.addfile(item,BytesIO(data))
    print(archive)


if __name__ == '__main__':
    for arch in sys.argv[1:] or ARCH:
        bundle(arch)
    (DIST/'SHA256SUMS').write_text(''.join(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+p.name+'\n'
        for p in sorted(DIST.glob(f'pfclash-{VERSION}-*.tar.gz'))),encoding='ascii')
