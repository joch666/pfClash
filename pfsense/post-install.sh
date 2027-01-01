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
