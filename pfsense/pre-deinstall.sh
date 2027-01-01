#!/bin/sh
set -eu
/usr/local/libexec/pfclash/pfclash stop
/usr/local/bin/php -f /usr/local/libexec/pfclash/manage.php -- unregister
