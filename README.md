# pfClash 0.4.0

**English** · [简体中文](README.zh-CN.md)

Manage [Mihomo (Clash)](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36) from **Services → Clash** in pfSense. Import a profile, choose a proxy, and see which rules handle live LAN connections. The English and Simplified Chinese WebUI runs locally and uses your pfSense login.

[Download v0.4.0 preview](https://github.com/joch666/pfClash/releases/tag/v0.4.0) · [Mobile preview](docs/mobile-en.png) · [SHA-256 checksums](https://github.com/joch666/pfClash/releases/download/v0.4.0/SHA256SUMS) · [Report an issue](https://github.com/joch666/pfClash/issues)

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
| `amd64` (64-bit Intel or AMD) | [pfclash-0.4.0-amd64.tar.gz](https://github.com/joch666/pfClash/releases/download/v0.4.0/pfclash-0.4.0-amd64.tar.gz) |
| `arm64` or `aarch64` (64-bit ARM) | [pfclash-0.4.0-arm64.tar.gz](https://github.com/joch666/pfClash/releases/download/v0.4.0/pfclash-0.4.0-arm64.tar.gz) |

32-bit ARM is unsupported. Upload the archive to `/tmp` on the firewall. Allow at least 300 MiB of free space. If `/tmp` is a small RAM disk, use a larger writable directory and adjust the paths below.

Run the following commands as root. For ARM, replace `amd64` with `arm64`. Compare the output with [SHA256SUMS](https://github.com/joch666/pfClash/releases/download/v0.4.0/SHA256SUMS) before extracting.

```sh
cd /tmp
sha256 -q pfclash-0.4.0-amd64.tar.gz
```

If the checksum matches, install the package.

```sh
work=$(mktemp -d /tmp/pfclash.XXXXXXXX)
tar -xzf /tmp/pfclash-0.4.0-amd64.tar.gz -C "$work"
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

## Core management in v0.4.0

Open **Updates** or follow the core link on **Overview**. Both builds use Mihomo and accept the same Clash profiles. The manager displays the installed versions and selected mode even while stopped.

![Core updates with the optional fork installed and the official core selected](docs/cores-en.png)

| Selection | Platform | Transparent IPv4 TCP and UDP |
| --- | --- | --- |
| Official Mihomo (default) | FreeBSD amd64 and arm64 | Rust bridge with device policies |
| pfClash Core with Rust bridge | FreeBSD amd64, isolated tests only | Same bridge and device policies |
| pfClash Core with native PF | FreeBSD amd64, isolated tests only | Direct redirect to the fork, with the original client IP available to profile rules |

1. Choose **Check core updates** for [official stable releases](https://github.com/MetaCubeX/mihomo/releases/latest). For the optional [pfClash Core fork](https://github.com/joch666/pfClash-core/releases), choose **Check fork updates**. The fork uses its own release sequence, starting with `pf-1.19.36-alpha.1`. The manager checks published GitHub assets, never branch snapshots. Both channels require a matching FreeBSD archive and GitHub SHA-256 digest.
2. Back up your profiles, review the version and checksum, stop the service and confirm installation. The two builds are stored separately. Installing the fork for the first time keeps the official core selected. **New LAN connections may go direct while stopped.**
3. With the service stopped, choose **Use Rust bridge** or **Use native PF** on the fork card. Confirm the switch and start the service. To return, stop the service and choose **Use stable core**. The manager tests the current profile before saving a selection.

**Native PF is experimental.** Enable transparent routing and remove device overrides before using it. Keep the Rust bridge if you rely on the device policy editor. The manager opens `/dev/pf` read-only, limits ioctls to `DIOCNATLOOK` and passes descriptor 3 to the unprivileged fork. It checks the loopback listeners before loading the redirect anchor. The fork can match rules such as `SRC-IP-CIDR,192.168.8.2/32,REJECT` in Rule mode. The VM covered direct connections and rejections on both protocols. Remote proxy paths, Fake-IP in native mode, simultaneous UDP targets sharing a source port, sustained load and pfSense hardware remain untested.

## Interfaces and policy databases in v0.3.0

[Network settings](docs/network-en.png) · [Database manager](docs/databases-en.png) · [Upgrade instructions](#upgrading)

**Network → Internal interfaces** controls which LAN and OPT subnets feed the transparent bridge. **External interface** selects one source interface for Mihomo. The default is **Automatic · System routing**. WAN and enabled OPT assignments are available, including assigned VLANs or VPN interfaces. A physical device cannot be selected for both roles. pfClash resolves logical assignments on the firewall. An unavailable explicit assignment fails validation or startup. After reassigning hardware or changing addresses, review your selections and restart the service.

On FreeBSD, [Mihomo's interface setting](https://wiki.metacubex.one/en/config/general/) binds the [source address](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/component/dialer/bind.go) for outbound connections. The actual next hop still depends on the firewall’s routes. pfClash leaves system gateways and [pfSense multi-WAN policies](https://docs.netgate.com/pfsense/en/latest/multiwan/policy-route.html) unchanged. Review the route and observed source IP for each uplink. The external selector does not control the separate software or database downloader.

### Databases

| Dataset | Used for |
| --- | --- |
| GeoIP · MetaDB / MMDB | Default country and region lookup, including existing `Country.mmdb` installations |
| GeoIP · DAT | Alternative `GeoIP.dat` backend for `GEOIP` rules |
| GeoSite | Domain lists such as `geosite:cn` |
| ASN · MMDB | Autonomous system lookups for `IP-ASN` |
| Rule providers | Named domain, IP and classical rule sets from the active profile |

- Under **Databases**, update an individual file or all four geographic databases, even while the main service is stopped. Each file is downloaded by Mihomo using its default sources, checked separately in a temporary directory and parsed again with downloads disabled. Successful replacements keep the previous file when one exists. A failed download leaves that file untouched. The dashboard shows progress, file sizes, modification times and the result per file. **Restart the service after a manual update or restore** to reload in-memory matchers. Restoring consumes the manual backup.
- Choose one active GeoIP format. Automatic Geo updates are opt-in and use [Mihomo’s built-in scheduler](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/component/updater/update_geo.go) for databases actually used by the running profile. The default interval is 24 hours, configurable from 1 to 720 hours. The manual backup step applies to manual updates only.
- While running, refresh individual remote rule providers or use **Refresh remote rules**. They take effect without restarting. The remote rule interval overrides the schedule of every HTTP rule provider. Set it to `0` to keep the intervals in your profile. Edit inline rules in the profile. Proxy subscriptions still have their own refresh controls under **Profiles**.
- Upgrading from v0.2.0 keeps your internal selection, uses system routing and retains existing rule schedules. No additional database downloads are scheduled until enabled.

## LAN, DNS and device policies

New installations and profiles migrated from v0.1.x start with LAN selected, DNS interception off and no device overrides. Back up `/conf/pfclash/profiles.json` before upgrading. Test any new redirects from a client on each selected subnet.

### Network

- **Interfaces**. Under **Network**, select one or more internal LAN or OPT assignments. Assigned VLANs appear under their logical names with the OS device beside them. The pfSense adapter excludes WAN, loopback, disabled interfaces, devices shared with WAN, assignments with configured gateways and non-static IPv4 configurations. Review each assignment before enabling it. The selected interfaces share a profile. If a selected interface disappears, startup fails until the selection is corrected.
- **DNS**. Select Redir-Host for real addresses or Fake-IP for synthetic addresses. With transparent routing enabled, either mode redirects new TCP and UDP port 53 queries on selected IPv4 networks to `127.0.0.1:1053` **including queries sent to pfSense**. Check LAN filter access to this destination. This can bypass local resolver overrides, DHCP hostnames and DNS filtering. DoH, DoT and IPv6 can take other paths. This feature alone cannot prevent all DNS leaks.
- **Resolvers**. The initial domestic resolver is `223.5.5.5` for `+.cn` only. Other names use `1.1.1.1`. Set your preferred IPv4, HTTPS or TLS upstreams before enabling DNS. Separate domain patterns with commas. Add `geosite:cn` to match the China domain list, which may trigger a download. Fake-IP reserves `198.18.0.0/16` and redirects that pool ahead of destination bypass entries. Avoid overlaps and clear client DNS caches when switching modes or disabling the service.
- **Device policies**. Choose a DHCP lease or enter the client's IPv4 address. Pick a proxy group, named proxy, `GLOBAL`, `DIRECT` or `REJECT`. Reserve the address in DHCP. A policy follows the IP even if another device receives that lease. The MAC address is shown for identification only. The Rust bridge picks a loopback SOCKS listener **before** sending a redirected connection to Mihomo. That listener forces the assigned outbound ahead of the current mode and profile rules. A group can itself select DIRECT. Unassigned clients follow the normal profile. DNS queries use the shared DNS settings. You can use up to 256 addresses and 32 different policies. Keep ports `19100–19131` private. Update assignments before activating a profile that lacks a referenced policy.

### Subscriptions and rules

**Profiles** shows providers from the running profile. HTTP providers have an **Update now** action. Remaining data and expiry depend on the provider's `subscription-userinfo` header. Missing values are shown as unknown. The manager reads metadata from the local core without sending subscription URLs to the browser for this view.

Select **Edit rules** on a profile or open **Rules** to edit the active profile. Add rules with the type, value and policy controls, edit individual rows, reorder with the arrows or delete a row. The first match wins, so keep `MATCH` last. Save to validate with Mihomo and apply. The editor rewrites the YAML document, expands merges and removes comments. Export the original first if formatting matters. A concurrent profile change requires reloading the editor.

### Upgrading

**From v0.1.x**, back up the profiles file, stop the service, run `sh uninstall.sh` from the old archive and install the new one using the steps above. The old version has no online updater. Keep a backup from before the migration if you plan to downgrade.

**From v0.2.0 onward**, open **Updates** and check for a pfClash package update. The manager checks the ten most recent public GitHub releases including previews. The optional fork channel in v0.4.0 checks its own ten most recent releases for `pf-X.Y.Z-alpha.N` prereleases. Official Mihomo checks the latest stable version. Check the proposed version and digest, stop the service and confirm installation. Allow free space for a backup, extraction and repacking in `/var/tmp`. Keep console access throughout. The updater trusts GitHub and the selected repository. The digest checks file integrity and is not a separate publisher signature.

A software update replaces the local package, reloads the filter and uses the bundled core. A core-only update uses a local override until the next package replacement. The installer validates the active profile and attempts to restore the old version if installation fails. Check **Updates** for the result, reload the page and start the service manually. If automatic recovery fails, check `/var/run/pfclash/recovery-path` on the console. Do not rely on transparent routing while the service is stopped.

## What gets routed

| Traffic | Behavior |
| --- | --- |
| New TCP and UDP connections from selected LAN or OPT subnets to public IPv4 addresses | By default PF redirects them to the Rust bridge, which recovers the original destination with `DIOCNATLOOK` and forwards them to Mihomo over local SOCKS5. In native PF mode the fork receives them directly. |
| Firewall addresses, LAN subnet, RFC 1918, shared, link-local and reserved ranges, and configured IPv4 bypass networks | Bypass the bridge. |
| TCP and UDP port 53 with DNS interception off, IPv6, ICMP, traffic from other interfaces and connections initiated by the firewall | Follow the existing route. DoH and DoT on other ports can still be redirected. |
| Existing PF states | Stay in place. Test changes with new connections. |

- Profiles retain `proxies`, `proxy-groups`, `proxy-providers`, `rules`, `sub-rules`, `rule-providers` and `hosts`. HTTP providers must use HTTPS. Mihomo chooses cache paths. Inline providers are supported. Imported listeners, DNS, TUN and external controllers are ignored. Validation or first use may require downloads for GeoIP, GeoSite and remote rule sets.
- Mihomo uses HTTP Host, TLS SNI and QUIC sniffing to identify domains. Add IP or `MATCH` fallback rules for encrypted names, unusual ports and unrecognized traffic. With the Rust bridge, Mihomo sees `127.0.0.1` as the source, so its source-IP rules cannot distinguish individual LAN clients.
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

See [Upgrading](#upgrading) for online and manual upgrades. A pfSense firmware upgrade may require reinstalling third-party packages.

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

- **Browser integration** runs locally on Windows with Playwright, PHP CLI and a real Mihomo process. Run `cargo build --locked`, put PHP at `.work/php/php.exe` and Mihomo at `.work/core-win/mihomo-windows-amd64-v1.exe`, install Playwright and Chromium, then run `node tests/ui.cjs`. It tests language selection and persistence, profiles, proxy selection, service controls, live traffic, the rule editor, interface selection, database settings and provider refresh with loopback fixtures. To exercise live Geo downloads and rollback, put known-good copies of the four files in `.work/geotest/` and set `PFCLASH_TEST_GEO=1`. The pfSense login, session and LAN helpers are stubbed.
- **FreeBSD integration** runs with `python tests/freebsd_vm.py`. Put the FreeBSD 14.4 amd64 bootonly ISO at `.work/boot.iso` and the matching official `pkg-static` at `.work/usr/local/sbin/pkg-static`. Set `QEMU` to the emulator executable. This Windows test needs bsdtar with ISO support. The guest uses VNET jails with no external NIC to check package installation and removal, PF forwarding, domain and port rules, device policies, observed external source IP, Fake-IP return routing and redirect cleanup after core exit. Update tests use local files instead of GitHub downloads and exercise integrity failure, core recovery and package replacement. The pfSense registration and filter reload hooks use test doubles. Run `tests/guest.sh.in` only inside the disposable guest.
- See the [pfSense DHCP lease view](https://github.com/pfsense/pfsense/blob/master/src/usr/local/www/status_dhcp_leases.php), [Mihomo DNS](https://wiki.metacubex.one/en/config/dns/), [listener settings](https://wiki.metacubex.one/en/config/inbound/listeners/), [GitHub release metadata](https://docs.github.com/en/rest/releases/assets) and the [pfSense package development guide](https://docs.netgate.com/pfsense/en/latest/development/develop-packages.html), [Mihomo API](https://wiki.metacubex.one/api/) and [Mihomo release assets](https://github.com/MetaCubeX/mihomo/releases/expanded_assets/v1.19.36).

### Extended core tests

For the optional VM suite, build the amd64 package and leave the downloaded Mihomo v1.19.36 archive in `.work/`. Save [Mihomo v1.19.35](https://github.com/MetaCubeX/mihomo/releases/download/v1.19.35/mihomo-freebsd-amd64-v1-v1.19.35.gz) as `.work/core-previous.gz` and [pfClash Core Alpha 1](https://github.com/joch666/pfClash-core/releases/download/pf-1.19.36-alpha.1/pfclash-core-1.19.36-alpha.1-freebsd-amd64.tar.gz) as `.work/pf-alpha.tar.gz`. Set `PFCLASH_TEST_CORES=1` and run `python tests/freebsd_vm.py`. The test checks all three hashes, substitutes local files for GitHub transport in the guest and exercises the manager's upgrade requests, rollback, core selection, native TCP and UDP, source-IP rules and return to Mihomo. The Windows browser suite uses simulated FreeBSD responses for the fork cards.

## License

Original pfClash code is licensed under [GNU GPL version 3 only](LICENSE) (`GPL-3.0-only`). Distribute modified versions of this code under the same license. Mihomo and other third-party components retain their own licenses. Each archive includes the corresponding Mihomo source and license and the Rust dependency notices.

pfClash is an independent community project unaffiliated with Netgate or MetaCubeX.
