# pfClash 0.1.1

**English** · [简体中文](README.zh-CN.md)

Manage [Mihomo (Clash)](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36) from **Services → Clash** in pfSense. Import a profile, choose a proxy, and see which rules handle live LAN connections. The English and Simplified Chinese WebUI runs locally and uses your pfSense login.

[Download v0.1.1 preview](https://github.com/joch666/pfClash/releases/tag/v0.1.1) · [Mobile preview](docs/mobile-en.png) · [SHA-256 checksums](https://github.com/joch666/pfClash/releases/download/v0.1.1/SHA256SUMS) · [Report an issue](https://github.com/joch666/pfClash/issues)

![pfClash dashboard showing live traffic, proxy mode and recent connections](docs/overview-en.png)

## Before you install

pfClash is a third-party package for pfSense CE and Plus systems with PHP CLI, `pkg-static`, `config_path_enabled` and package hooks for PF. A FreeBSD 14.4 amd64 virtual machine has been used to test installation, traffic forwarding and rule matching. **Testing on pfSense itself and on ARM hardware is still pending.** Use a test firewall first, back up your configuration and keep console access available.

- **The service starts out stopped, with automatic startup off.** On first start, transparent LAN routing and Rule mode are enabled. The initial profile offers `DIRECT` and `REJECT` and defaults to `DIRECT`. Import a trusted profile to use a remote proxy.
- **Review your firewall policy before starting.** [pfSense processes inbound NAT before filtering](https://docs.netgate.com/pfsense/en/latest/nat/process-order.html). For redirected connections the filter sees `127.0.0.1:17893` as the destination. Rules that block or route by the original destination IP or port may stop matching. pfClash adds no pass rules. A default LAN-to-any policy usually needs no extra rule. Check access controls and return paths on isolated networks, guest LANs, policy routes, VPNs and multi-WAN setups. Avoid blanket allow rules.
- Installing the package reloads the pfSense filter. Resolve any pending firewall changes first, as they may also take effect during the reload.

## Install

Run `uname -m` in the pfSense shell and download the matching archive.

| Output | Package |
| --- | --- |
| `amd64` (64-bit Intel or AMD) | [pfclash-0.1.1-amd64.tar.gz](https://github.com/joch666/pfClash/releases/download/v0.1.1/pfclash-0.1.1-amd64.tar.gz) |
| `arm64` or `aarch64` (64-bit ARM) | [pfclash-0.1.1-arm64.tar.gz](https://github.com/joch666/pfClash/releases/download/v0.1.1/pfclash-0.1.1-arm64.tar.gz) |

32-bit ARM is unsupported. Upload the archive to `/tmp` on the firewall. Allow at least 300 MiB of free space. If `/tmp` is a small RAM disk, use a larger writable directory and adjust the paths below.

Run the following commands as root. For ARM, replace `amd64` with `arm64`. Compare the output with [SHA256SUMS](https://github.com/joch666/pfClash/releases/download/v0.1.1/SHA256SUMS) before extracting.

```sh
cd /tmp
sha256 -q pfclash-0.1.1-amd64.tar.gz
```

If the checksum matches, install the package.

```sh
work=$(mktemp -d /tmp/pfclash.XXXXXXXX)
tar -xzf /tmp/pfclash-0.1.1-amd64.tar.gz -C "$work"
cd "$work/pfclash"
sh install.sh
```

The archive contains the Rust manager, Mihomo v1.19.36, the WebUI, a package manifest and the matching Mihomo source. The installer runs `pkg create` and `pkg add` locally to install `pfSense-pkg-Clash`. You can install offline without adding package repositories or a Rust toolchain to the firewall.

## First run

1. Sign in to pfSense and open **Services → Clash** or `/pfclash.php`. Access requires an administrator or an account with full page privileges and write access. The UI starts in Simplified Chinese for Chinese browser locales and English for other locales. Choose **English** or **简体中文** in the sidebar or mobile header to switch. The browser remembers your choice. Profile names, proxy names and rules stay intact.
2. Open **Profiles → Add profile**. Paste or upload a trusted Clash YAML file, or enter an HTTPS subscription URL. Subscriptions become `proxy-providers` with hourly updates and an automatically created proxy group. Import the full YAML to keep the provider’s routing rules.
3. Check **Activate this profile after saving** and select **Validate and save**. You can store up to 24 profiles, with a limit of 1 MiB per YAML file and 8 MiB total. If `mihomo -t` rejects the profile, the current configuration stays in place. Applying an active profile restarts a running service. If startup fails, pfClash tries to restore the previous configuration and service.
4. Review **Settings → Transparent LAN routing** and the bypass networks. Select **Start service**, then choose an outbound proxy under **Proxies**. Change modes live from **Overview**. Global mode uses the `GLOBAL` group. Direct mode still sends redirected traffic through Mihomo. To remove the redirect, turn off transparent routing or stop the service.
5. Open a new connection from a LAN client that uses pfSense as its default gateway. Check **Connections**, **Logs** and **Rules** for the selected route and rule hits. Enable **Start on boot** once the network behaves as expected. The screenshots show a Windows loopback test with transparent routing disabled.

## What gets routed

| Traffic | Behavior |
| --- | --- |
| New TCP and UDP connections from the current LAN subnet to public IPv4 addresses | PF redirects them to the Rust bridge, which recovers the original destination with `DIOCNATLOOK` and forwards them to Mihomo over local SOCKS5. |
| Firewall addresses, LAN subnet, RFC 1918, shared, link-local and reserved ranges, and configured IPv4 bypass networks | Bypass the bridge. |
| TCP and UDP port 53, IPv6, ICMP, traffic from other interfaces and connections initiated by the firewall | Follow the existing route. DoH and DoT on other ports can still be redirected. |
| Existing PF states | Stay in place. Test changes with new connections. |

- Profiles retain `proxies`, `proxy-groups`, `proxy-providers`, `rules`, `sub-rules`, `rule-providers` and `hosts`. HTTP providers must use HTTPS. Mihomo chooses cache paths. Inline providers are supported. Imported listeners, DNS, TUN and external controllers are ignored. Validation or first use may require downloads for GeoIP, GeoSite and remote rule sets.
- Mihomo uses HTTP Host, TLS SNI and QUIC sniffing to identify domains. Add IP or `MATCH` fallback rules for encrypted names, unusual ports and unrecognized traffic. Mihomo sees `127.0.0.1` as the source, so its source-IP rules cannot distinguish individual LAN clients.
- The default HTTP/SOCKS mixed port is `127.0.0.1:7890`. The controller listens on `127.0.0.1:19090` with a fresh token at each start. The bridge listens on `127.0.0.1:17893`. Keep all three ports off the WAN. The Rust manager has the system privileges needed to control PF. Mihomo runs under the dedicated `pfclash` account with login disabled.
- Rust manages only the `pfclash` anchor and checks rules with `pfctl -n`. Stopping the service or detecting a core exit removes the redirect. **New connections may go directly to the internet** under the normal pfSense policy. There is no kill switch. Recheck bypass networks and restart the service after changing interface assignments, addresses or VPN routes.

## Troubleshooting, backup and removal

```sh
/usr/local/etc/rc.d/pfclash.sh status
/usr/local/etc/rc.d/pfclash.sh restart
pfctl -sn | grep pfclash
pfctl -a pfclash -sn
tail -n 40 /var/run/pfclash/core.log
tail -n 20 /var/run/pfclash/worker.log
```

If connectivity breaks, run `/usr/local/etc/rc.d/pfclash.sh stop` first. If the manager was forcibly terminated and its anchor still contains rules after stopping, clear only that anchor from the console with `pfctl -a pfclash -f /dev/null`. Never flush the entire firewall ruleset. If `rdr-anchor "pfclash"` is missing from the main ruleset, check package registration and system logs, reload the pfSense filter and check again.

**Back up `/conf/pfclash/profiles.json` separately and encrypt the backup.** The file is created on first save and may contain plaintext passwords, private keys and subscription tokens. The normal `config.xml` backup excludes it. Runtime files live in `/var/run/pfclash`. Provider caches and proxy selections live in `/var/db/pfclash`. Keep profiles, logs and caches private.

Run `sh uninstall.sh` from the extracted directory. The script stops the service, removes the menu and service registrations, and reloads the filter. It retains your profiles, service account and cache. If needed, extract the same version again to recover the script.

**To upgrade**, back up your settings, uninstall the existing version, then install the new archive. A pfSense firmware upgrade may require reinstalling third-party packages.

## Build and test

The Rust code in `src/` manages the service, validates and renders profiles, talks to the Mihomo API and forwards PF traffic. The HTML, CSS and JavaScript in `web/` use no external resources. The PHP integration in `pfsense/` connects the UI to pfSense authentication, CSRF protection, menus and services. `tools/package.py` bundles these components with the upstream FreeBSD Mihomo binary.

The cross-build was tested on Windows x64 with Rust 1.99.1 (MSVC), Python 3.10, curl and FreeBSD 14.4 system libraries. From the repository root, run the following commands.

```sh
rustup target add x86_64-unknown-freebsd aarch64-unknown-freebsd
cargo test --locked
python tools/cross.py
python tools/package.py
```

For a single architecture, append `amd64` or `arm64` to both Python commands. The scripts verify pinned downloads with SHA-256 and use `Cargo.lock` for Rust dependencies. The build cache goes in `.work/`. Archives and checksums go in `dist/`.

- **Browser integration** runs locally on Windows with Playwright, PHP CLI and a real Mihomo process. Run `cargo build --locked`, put PHP at `.work/php/php.exe` and Mihomo at `.work/core-win/mihomo-windows-amd64-v1.exe`, install Playwright and Chromium, then run `node tests/ui.cjs`. It tests language selection and persistence, profiles, proxy selection, service controls and live traffic. The pfSense login, session and LAN helpers are stubbed.
- **FreeBSD integration** runs with `python tests/freebsd_vm.py`. Put the FreeBSD 14.4 amd64 bootonly ISO at `.work/boot.iso` and the matching official `pkg-static` at `.work/usr/local/sbin/pkg-static`. Set `QEMU` to the emulator executable. This Windows test needs bsdtar with ISO support. The guest uses VNET jails with no external NIC to check package installation and removal, PF forwarding, domain and port rules, and redirect cleanup after core exit. The pfSense registration and filter reload hooks use test doubles. Run `tests/guest.sh.in` only inside the disposable guest.
- See the [pfSense package development guide](https://docs.netgate.com/pfsense/en/latest/development/develop-packages.html), [Mihomo API](https://wiki.metacubex.one/api/) and [Mihomo release assets](https://github.com/MetaCubeX/mihomo/releases/expanded_assets/v1.19.36).

## License

Original pfClash code is licensed under [GNU GPL version 3 only](LICENSE) (`GPL-3.0-only`). Distribute modified versions of this code under the same license. Mihomo and other third-party components retain their own licenses. Each archive includes the corresponding Mihomo source and license and the Rust dependency notices.

pfClash is an independent community project unaffiliated with Netgate or MetaCubeX.
