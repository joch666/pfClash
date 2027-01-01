#!/bin/sh
set -eu
PATH=/sbin:/bin:/usr/sbin:/usr/bin:/usr/local/sbin:/usr/local/bin
if ! pw groupshow pfclash >/dev/null 2>&1; then
    pw groupadd pfclash
fi
if ! pw usershow pfclash >/dev/null 2>&1; then
    pw useradd pfclash -g pfclash -d /var/db/pfclash -s /usr/sbin/nologin -c 'pfClash proxy'
fi
[ "$(id -u pfclash)" != 0 ] && [ "$(id -g pfclash)" != 0 ] || exit 1
install -d -m 0700 -o pfclash -g pfclash /var/db/pfclash
install -d -m 0700 -o root -g wheel /var/run/pfclash /conf/pfclash
/usr/local/bin/php -f /usr/local/libexec/pfclash/manage.php -- register
# pkg add -f can skip pre-deinstall. A package replacement always starts with
# its bundled core. The upgrade worker backs up local cores before replacing it.
lib=/usr/local/libexec/pfclash
rm -f "$lib/core-mode" "$lib/mihomo.local" "$lib/pf-core/tag" "$lib/pf-core/pending" "$lib/pf-core/pfclash-core"
rmdir "$lib/pf-core" 2>/dev/null || :
