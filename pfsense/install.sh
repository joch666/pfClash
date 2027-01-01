#!/bin/sh
set -eu
cd "$(dirname "$0")"
PATH=/sbin:/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin
export PATH
[ "$(id -u)" = 0 ] || { echo 'Run as root on pfSense.' >&2; exit 1; }
[ "$(uname -s)" = FreeBSD ] && [ -f /etc/inc/pkg-utils.inc ] && [ -x /usr/local/bin/php ] && [ -f /conf/config.xml ] || {
    echo 'This package requires pfSense with PHP CLI.' >&2; exit 1;
}
case "$(uname -m)" in
    amd64) arch=amd64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) echo 'Unsupported architecture' >&2; exit 1 ;;
esac
[ "$arch" = "$(cat ARCH)" ] || { echo "Use the $arch archive" >&2; exit 1; }
while read -r digest file; do
    [ "$(sha256 -q "$file")" = "$digest" ] || { echo "Checksum failed: $file" >&2; exit 1; }
done < SHA256
lib=files/usr/local/libexec/pfclash
for src in "$lib/manage.php" files/usr/local/www/pfclash.php files/usr/local/pkg/pfclash.inc; do
    /usr/local/bin/php -l "$src"
done
"$lib/mihomo" -v
"$lib/pfclash" status
pkg_bin=$(command -v pkg-static || command -v pkg)
out=$(mktemp -d ./package.XXXXXXXX)
"$pkg_bin" create -l 1 -M manifest.json -r "$PWD/files" -o "$out"
if "$pkg_bin" info -e pfSense-pkg-Clash; then
    echo 'Clash already installed. Remove the existing package before reinstalling. Profiles will be retained.' >&2
    exit 1
fi
"$pkg_bin" add "$out"/pfSense-pkg-Clash-*.pkg
/etc/rc.filter_configure
if ! pfctl -sn | grep -Fq 'rdr-anchor "pfclash"'; then
    echo 'Missing pfclash anchor. Check the package registration and reload the filter.' >&2
    exit 1
fi
echo 'Installed. Open Services > Clash (/pfclash.php) and import a profile before starting.'
