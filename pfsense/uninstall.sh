#!/bin/sh
set -eu
PATH=/sbin:/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin
export PATH
[ "$(id -u)" = 0 ] && [ -f /etc/inc/pkg-utils.inc ] || exit 1
pkg_bin=$(command -v pkg-static || command -v pkg)
"$pkg_bin" delete -y pfSense-pkg-Clash
/etc/rc.filter_configure
echo 'Removed. Settings in /conf/pfclash and the pfclash service account/cache are retained.'
