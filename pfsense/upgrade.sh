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
restore_fork() {
    if [ -f "$work/old-pf/tag" ]; then
        install -d -m 755 "$lib/pf-core" &&
        install -m 755 "$work/old-pf/pfclash-core" "$lib/pf-core/pfclash-core" &&
        install -m 644 "$work/old-pf/tag" "$lib/pf-core/tag" || return 1
    else
        rm -f "$lib/pf-core/pfclash-core" "$lib/pf-core/tag" || return 1
    fi
    if [ -f "$work/old-mode" ]; then
        install -m 600 "$work/old-mode" "$lib/core-mode" || return 1
    fi
}
finish() {
    trap - EXIT HUP INT TERM
    set +e
    if [ "$restore" = core ]; then
        if [ -f "$work/previous" ]; then
            install -m 755 "$work/previous" "$lib/mihomo.local" && result=restored
        else
            rm -f "$lib/mihomo.local" && result=restored
        fi
    elif [ "$restore" = pf ]; then
        restore_fork && result=restored
    elif [ "$restore" = app ]; then
        if "$pkg" add -f "$work"/backup/*.pkg && /etc/rc.filter_configure; then
            result=restored
            if [ -f "$work/previous" ]; then
                install -m 755 "$work/previous" "$lib/mihomo.local" || result=recovery
            fi
            restore_fork || result=recovery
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
if [ "$component" != core ]; then
    if [ -f "$lib/core-mode" ]; then cp "$lib/core-mode" old-mode; fi
    if [ -f "$lib/pf-core/tag" ]; then
        mkdir old-pf
        cp "$lib/pf-core/tag" "$lib/pf-core/pfclash-core" old-pf/
    fi
fi
case "$component" in
    core)
        gzip -dc asset > new-core
        install -m 755 new-core "$lib/mihomo.pending"
        restore=core
        mv -f "$lib/mihomo.pending" "$lib/mihomo.local"
        "$lib/mihomo.local" -v | grep -F " $tag "
        "$lib/pfclash" validate-core core | grep -q '"ok":true'
        ;;
    pf)
        [ "$(uname -m)" = amd64 ]
        # Only extract the executable, never paths or scripts from the fork archive.
        tar -xzOf asset "pfclash-core-${tag#pf-}/pfclash-core" > new-core
        test -s new-core
        echo "$tag" > tag
        install -d -m 755 "$lib/pf-core"
        install -m 755 new-core "$lib/pf-core/pending"
        restore=pf
        mv -f "$lib/pf-core/pending" "$lib/pf-core/pfclash-core"
        "$lib/pfclash" validate-core pf | grep -q '"ok":true'
        install -m 644 tag "$lib/pf-core/tag"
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
