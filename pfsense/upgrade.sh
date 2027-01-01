#!/bin/sh
# Embedded in the manager, copied to its root-only runtime directory before a package replacement.
set -eu
umask 077
PATH=/sbin:/bin:/usr/sbin:/usr/bin:/usr/local/sbin:/usr/local/bin
export PATH
run=/var/run/pfclash
lib=/usr/local/libexec/pfclash
component=$1
url=$2
digest=$3
tag=$4
work=
result=failed
restore=
finish() {
    trap - EXIT HUP INT TERM
    set +e
    if [ "$restore" = core ]; then
        if [ -f "$work/previous" ]; then
            install -m 755 "$work/previous" "$lib/mihomo.local" && result=restored
        else
            rm -f "$lib/mihomo.local" && result=restored
        fi
    elif [ "$restore" = app ]; then
        if "$pkg" add -f "$work"/backup/*.pkg && /etc/rc.filter_configure; then
            result=restored
            if [ -f "$work/previous" ]; then
                install -m 755 "$work/previous" "$lib/mihomo.local" || result=recovery
            fi
        fi
    fi
    if [ -n "$restore" ] && [ "$result" != restored ]; then
        result=recovery
        echo "$work" > "$run/recovery-path"
    elif [ -n "$work" ]; then
        case "$work" in /var/tmp/pfclash.????????) rm -rf "$work" ;; esac
    fi
    echo "$result" > "$run/upgrade.result"
    rm -f "$run/upgrade.running"
}
trap finish EXIT
trap 'exit 1' HUP INT TERM
work=$(mktemp -d /var/tmp/pfclash.XXXXXXXX)
cd "$work"
fetch -T 90 -qo asset "$url"
[ "$(sha256 -q asset)" = "$digest" ]
if [ -f "$lib/mihomo.local" ]; then cp "$lib/mihomo.local" previous; fi
case "$component" in
    core)
        gzip -dc asset > new-core
        install -m 755 new-core "$lib/mihomo.pending"
        restore=core
        mv -f "$lib/mihomo.pending" "$lib/mihomo.local"
        "$lib/mihomo.local" -v | grep -F " $tag "
        "$lib/pfclash" validate | grep -q '"ok":true'
        ;;
    app)
        pkg=$(command -v pkg-static || command -v pkg)
        mkdir backup
        "$pkg" create -l 1 -o "$work/backup" pfSense-pkg-Clash
        test -f "$work"/backup/pfSense-pkg-Clash-*.pkg
        tar -xzf asset
        cd pfclash
        [ "$(cat ARCH)" = "$(uname -m | sed 's/aarch64/arm64/')" ]
        while read -r sum file; do [ "$(sha256 -q "$file")" = "$sum" ]; done < SHA256
        for file in files/usr/local/libexec/pfclash/manage.php files/usr/local/www/pfclash.php files/usr/local/pkg/pfclash.inc; do
            /usr/local/bin/php -l "$file"
        done
        mkdir package
        "$pkg" create -l 1 -M manifest.json -r "$PWD/files" -o "$PWD/package"
        test -f "package/pfSense-pkg-Clash-${tag#v}.pkg"
        restore=app
        "$pkg" add -f "package/pfSense-pkg-Clash-${tag#v}.pkg"
        "$lib/pfclash" validate | grep -q '"ok":true'
        /etc/rc.filter_configure
        pfctl -sn | grep -Fq 'rdr-anchor "pfclash"'
        ;;
    *) exit 2 ;;
esac
restore=
result=success
