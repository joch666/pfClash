#!/bin/sh
set -eu
/usr/local/libexec/pfclash/pfclash stop
rm -f /usr/local/libexec/pfclash/mihomo.local
lib=/usr/local/libexec/pfclash
rm -f "$lib/core-mode" "$lib/pf-core/tag" "$lib/pf-core/pending" "$lib/pf-core/pfclash-core"
rmdir "$lib/pf-core" 2>/dev/null || :
/usr/local/bin/php -f /usr/local/libexec/pfclash/manage.php -- unregister
