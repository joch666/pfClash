#!/bin/sh
set -eu
/usr/local/libexec/pfclash/pfclash stop
rm -f /usr/local/libexec/pfclash/mihomo.local
/usr/local/bin/php -f /usr/local/libexec/pfclash/manage.php -- unregister
