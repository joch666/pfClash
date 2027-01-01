# Sourced only inside the disposable, offline test guest.
test -f /tmp/pfclash-test-guest
test "$PWD" = /tmp
lib=fs/usr/local/libexec/pfclash
gzip -dc core-previous.gz > "$lib/mihomo.local"
mv mihomo-freebsd-amd64-v1-v1.19.36.gz fs/tmp/official.gz
mv pf-alpha.tar.gz fs/tmp/fork.tar.gz
official=$(sha256 -q fs/tmp/official.gz)
fork=$(sha256 -q fs/tmp/fork.tar.gz)
echo '{"tag_name":"v1.19.36","draft":false,"prerelease":false,"assets":[{"name":"mihomo-freebsd-amd64-v1-v1.19.36.gz","state":"uploaded","digest":"sha256:'"$official"'"}]}' > fs/tmp/stable.json
echo '[{"tag_name":"pf-1.19.36-alpha.1","draft":false,"prerelease":true,"assets":[{"name":"pfclash-core-1.19.36-alpha.1-freebsd-amd64.tar.gz","state":"uploaded","digest":"sha256:'"$fork"'"}]}]' > fs/tmp/fork.json
# Simulate GitHub transport only. The actual manager and embedded upgrade script run unmodified.
cat > fs/usr/bin/fetch <<'EOF'
#!/bin/sh
set -eu
case "$5" in
    https://api.github.com/repos/MetaCubeX/mihomo/releases/latest) cat /tmp/stable.json ;;
    'https://api.github.com/repos/joch666/pfClash-core/releases?per_page=10') cat /tmp/fork.json ;;
    https://github.com/MetaCubeX/mihomo/releases/download/v1.19.36/mihomo-freebsd-amd64-v1-v1.19.36.gz) cp /tmp/official.gz "$4" ;;
    https://github.com/joch666/pfClash-core/releases/download/pf-1.19.36-alpha.1/pfclash-core-1.19.36-alpha.1-freebsd-amd64.tar.gz) cp /tmp/fork.tar.gz "$4" ;;
    *) exit 1 ;;
esac
EOF
chmod 755 fs/usr/bin/fetch
rpc() { printf '%s\n' "$1" | ctl request "$map"; }
info() { rpc '{"action":"core_info"}'; }
select_core() { rpc '{"action":"select_core","target":"'"$1"'"}'; }
wait_for_success() {
    i=0
    while [ -e fs/var/run/pfclash/upgrade.running ]; do
        i=$((i+1))
        [ "$i" -lt 45 ] || exit 21
        sleep 1
    done
    cat fs/var/run/pfclash/upgrade.result
    grep -qx success fs/var/run/pfclash/upgrade.result
}
info | grep -F '"core":"v1.19.35"'
rpc '{"action":"check_update","component":"core"}' | grep -F '"tag":"v1.19.36"'
if rpc '{"action":"install_update","component":"core","tag":"v1.19.36","sha256":"bad"}'; then exit 23; fi
rpc '{"action":"install_update","component":"core","tag":"v1.19.36","sha256":"'"$official"'"}'
wait_for_success
info | grep -F '"core":"v1.19.36"'
rpc '{"action":"check_update","component":"core"}' | grep -F '"update":null'
echo STABLE_OK
rpc '{"action":"check_update","component":"pf"}' | grep -F '"tag":"pf-1.19.36-alpha.1"'
rpc '{"action":"install_update","component":"pf","tag":"pf-1.19.36-alpha.1","sha256":"'"$fork"'"}'
wait_for_success
info | grep -F '"mode":"core"' | grep -F '"pf":"pf-1.19.36-alpha.1"'
# An unexecutable replacement must not remove the last working fork.
mkdir -p pfclash-core-1.19.36-alpha.2
echo broken > pfclash-core-1.19.36-alpha.2/pfclash-core
tar -czf fs/tmp/broken.tar.gz pfclash-core-1.19.36-alpha.2
if upgrade pf /tmp/broken.tar.gz "$(sha256 -q fs/tmp/broken.tar.gz)" pf-1.19.36-alpha.2; then exit 27; fi
grep -qx restored fs/var/run/pfclash/upgrade.result
info | grep -F '"pf":"pf-1.19.36-alpha.1"'
if select_core native; then exit 24; fi
select_core pf
ctl start "$map"
ctl status | grep -F '"core_mode":"pf"'
if select_core core; then exit 25; fi
ctl stop
echo FORK_OK
rpc '{"action":"settings","settings":{"port":7890,"mode":"rule","level":"info","transparent":true,"autostart":false,"bypass":[],"network":{"interfaces":["lan","opt2"]}}}'
rpc '{"action":"save","index":null,"activate":true,"profile":{"name":"Native","yaml":"rules: [\"SRC-IP-CIDR,192.168.8.2/32,REJECT\", \"MATCH,DIRECT\"]"}}'
select_core native
ctl start "$map" || { cat fs/var/run/pfclash/*.log; exit 26; }
ctl status | grep -F '"native":true'
jexec server sh -c 'echo NATIVE_TCP | nc -w 5 -l 8910' > /tmp/native.tcp &
jexec server sh -c 'echo NATIVE_UDP | nc -w 5 -u -l 8911' > /tmp/native.udp &
sleep 1
echo T_DATA | jexec client nc -w 3 8.0.0.2 8910 || :
echo U_DATA | jexec client nc -uw 3 8.0.0.2 8911 || :
grep -qx T_DATA /tmp/native.tcp
grep -qx U_DATA /tmp/native.udp
echo DENY | jexec opt nc -w 2 8.0.0.2 8912 || :
echo DENY | jexec opt nc -uw 2 8.0.0.2 8913 || :
sleep 1
for port in 8912 8913; do
    grep -F '192.168.8.2:' fs/var/run/pfclash/core.log | grep -F "8.0.0.2:$port" | grep -F REJECT
done
echo NATIVE_PF_OK
ctl stop
test -z "$(pfctl -a pfclash -sn)"
select_core core
info | grep -F '"mode":"core"'
ctl start "$map"
ctl status | grep -F '"version":"v1.19.36"'
ctl stop
rpc '{"action":"settings","settings":{"port":7890,"level":"info","mode":"rule","transparent":true,"autostart":false,"bypass":[],"network":{"interfaces":["lan","opt2"],"clients":[{"ip":"192.168.8.2","policy":"DIRECT"}]}}}'
echo SWITCH_BACK_OK
