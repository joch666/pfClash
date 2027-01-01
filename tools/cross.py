"""Cross-link on Windows with the target FreeBSD release's own crt and shared libraries."""
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile

ARCH = {
    'amd64': ('x86_64', 'amd64', '769f60a6eea2938ad6b7943cfbcc17dfaf7d1f7ba59a32b869a00349302df853'),
    'arm64': ('aarch64', 'arm64/aarch64', 'c456bf75ee3d0b4da0b0b527402b0a9e61497f02756b2cc5801b51e80b3f90c4'),
}
ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / '.work'


def verified(path, url, sha):
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        subprocess.run(['curl', '-fSL', '--retry', '2', url, '-o', str(path)], check=True)
    with path.open('rb') as f:
        h = hashlib.sha256()
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
        if h.hexdigest() != sha:
            raise ValueError(f'Invalid checksum: {path}')


def cross(arch):
    cpu, directory, digest = ARCH[arch]
    target = cpu + '-unknown-freebsd'
    lib = WORK / arch
    archive = WORK / (arch + '.txz')
    verified(archive, f'https://download.freebsd.org/releases/{directory}/14.4-RELEASE/base.txz', digest)
    lib.mkdir(exist_ok=True)
    if not (lib / 'crtn.o').exists() or not (lib / 'libc_nonshared.a').exists():
        with tarfile.open(archive, 'r|xz') as base:
            for item in base:
                name = Path(item.name).name
                if (item.isfile() and Path(item.name).parent.as_posix() in ('lib', 'usr/lib')
                        and (name.endswith('.o') or '.so.' in name or name in
                             ('libc_nonshared.a', 'libcompiler_rt.a', 'libssp_nonshared.a'))):
                    (lib / name).write_bytes(base.extractfile(item).read())
    for name in ['c', 'm', 'thr', 'rt', 'util', 'execinfo', 'gcc_s', 'kvm', 'dl', 'memstat', 'procstat', 'devstat']:
        shutil.copyfile(next(lib.glob('lib' + name + '.so.*')), lib / ('lib' + name + '.so'))
    shutil.copyfile(lib / 'libthr.so', lib / 'libpthread.so')
    sysroot = Path(subprocess.check_output(['rustc', '--print', 'sysroot'], text=True).strip())
    host = subprocess.check_output(['rustc', '-vV'], text=True).split('host: ')[1].splitlines()[0]
    lld = sysroot / 'lib' / 'rustlib' / host / 'bin' / ('rust-lld.exe' if os.name == 'nt' else 'rust-lld')
    objcopy = lld.with_name('rust-objcopy' + lld.suffix)
    for name in ['Scrt1.o', 'crti.o', 'crtbeginS.o', 'crtendS.o', 'crtn.o', 'libc_nonshared.a','libcompiler_rt.a']:
        subprocess.run([str(objcopy), '--strip-debug', str(lib / name)], check=True)
    flags = ['-C', 'linker=' + str(lld), '-C', 'linker-flavor=ld.lld', '-L', 'native=' + str(lib)]
    for arg in ['--dynamic-linker=/libexec/ld-elf.so.1', '-pie', '-z', 'relro', '-z', 'now',
                str(lib / 'Scrt1.o'), str(lib / 'crti.o'), str(lib / 'crtbeginS.o'),
                '-lc', '-lc_nonshared', '-lcompiler_rt', str(lib / 'crtendS.o'), str(lib / 'crtn.o')]:
        flags.extend(['-C', 'link-arg=' + arg])
    subprocess.run(['cargo', 'build', '--locked', '--release', '--target', target],
                   cwd=ROOT, env=dict(os.environ, CARGO_ENCODED_RUSTFLAGS='\x1f'.join(flags)), check=True)


if __name__ == '__main__':
    for name in sys.argv[1:] or ARCH:
        cross(name)
