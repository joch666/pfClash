"""Boot stock FreeBSD with no host network or writable disk. See README for test inputs."""
import hashlib
import io
from pathlib import Path
import os
import subprocess
import tarfile

work = Path('.work')
boot = work / 'boot.iso'
iso = work / 'lab.iso'
data = bytearray(boot.read_bytes())
if hashlib.sha256(data).hexdigest() != '5a262316dd17badd83dba6355a259341479a5133cb29d54b2585cf20d46292c7':
    raise ValueError('Expected FreeBSD-14.4-RELEASE-amd64-bootonly.iso')

# Keep all ISO extents intact and replace only two regular files in a private copy.
for path, content in {
    'boot/loader.conf': b'console="comconsole"\nautoboot_delay="-1"\nboot_serial="YES"\n',
    'etc/rc': b'''#!/bin/sh
export PATH=/sbin:/bin:/usr/sbin:/usr/bin
mount -t tmpfs tmpfs /tmp
mount -t tmpfs tmpfs /var
mkdir -p /var/run /var/log /var/db /var/tmp
ldconfig /lib /usr/lib
cd /tmp
tar -xf /dev/vtbd0
touch /tmp/pfclash-test-guest
sh /tmp/test.sh
echo TEST_END
sync
halt -p
''',
}.items():
    src = subprocess.check_output(['tar', '-xOf', boot, path])
    pos = data.index(src)
    assert pos % 2048 == 0 and len(content) < len(src)
    data[pos:pos+len(src)] = content.ljust(len(src), b'\n')
iso.write_bytes(data)
del data

with tarfile.open(work / 'lab.tar', 'w') as f:
    f.add('dist/pfclash-0.3.0-amd64.tar.gz', 'bundle.tar.gz')
    f.add(work / 'usr/local/sbin/pkg-static', 'pkg-static')
    # Local bytes stand in for the HTTPS transfer in this offline VM.
    script = Path('pfsense/upgrade.sh').read_text(encoding='utf-8').replace('fetch -T 90 -qo asset "$url"', 'cp "$url" asset').encode()
    info = tarfile.TarInfo('upgrade.sh')
    info.size = len(script)
    f.addfile(info, io.BytesIO(script))
    content = Path('tests/guest.sh.in').read_bytes().replace(b'\r\n', b'\n')
    info = tarfile.TarInfo('test.sh')
    info.size = len(content)
    f.addfile(info, io.BytesIO(content))

cmd = [os.getenv('QEMU', str(work/'qemu/qemu-system-x86_64.exe'))]
if (work/'qemu/share').exists():
    cmd.extend(['-L', work/'qemu/share'])
cmd.extend(['-m','2048','-accel','tcg','-cpu','max','-smp','2','-display','none',
            '-serial','stdio','-no-reboot','-nic','none','-monitor','none','-cdrom',iso,
            '-boot','d','-drive','if=virtio,file=.work/lab.tar,format=raw,readonly=on'])
log = work/'guest.log'
with log.open('wb') as f:
    subprocess.run(cmd, stdout=f, stderr=subprocess.STDOUT, timeout=420, check=True)
output = log.read_text(encoding='utf-8',errors='replace')
for message in ['\nHTTP_REPLY\n','\nUDP_REPLY\n','\nPOLICY_REPLY\n','\nEGRESS_OK\n','\nDNS_RETURN_OK\n','\nUPGRADE_OK\n', 'Domain(blocked.example) using REJECT',
                'DstPort(8890) using REJECT', 'Installed. Open Services', 'Removed. Settings', '\nCOMPLETE\n']:
    if message not in output:
        raise RuntimeError(f'Missing {message!r}, see {log}')
print('FreeBSD package, PF, device override, Fake-IP and offline upgrade tests passed.')
