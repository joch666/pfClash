# pfClash 0.4.0

[English](README.md) · **简体中文**

pfSense 的第三方本地软件包。Rust 负责服务控制、配置校验与生成、内核 API 和 PF 透明转发。代理内核是独立运行的 [Mihomo v1.19.36](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36)，使用上游发布的 FreeBSD 二进制。管理页用 HTML、CSS 和 JavaScript 实现，PHP 接入 pfSense 登录、CSRF、菜单和服务框架。无外部前端资源。

[下载 v0.4.0 测试版](https://github.com/joch666/pfClash/releases/tag/v0.4.0) · [手机预览](docs/mobile.png) · [SHA-256 校验值](https://github.com/joch666/pfClash/releases/download/v0.4.0/SHA256SUMS) · [反馈问题](https://github.com/joch666/pfClash/issues)

![pfClash 中文管理页，显示实时流量、代理模式和当前连接](docs/overview.png)

## 开始前

- 目标为带 PHP CLI、`pkg-static`、`config_path_enabled` 和软件包 PF 挂钩的现代 pfSense CE / Plus。只提供 amd64 和 arm64。FreeBSD 14.4 amd64 虚拟机已验证打包、双向转发和规则匹配。**尚未在真实 pfSense 或 ARM 设备上完成安装验收。** 建议先在测试设备上验证并备份防火墙配置，首次启用时保留控制台访问。
- **安装后服务停止，开机启动默认关闭。** 手动启动时，默认开启 LAN 透明分流和规则模式。初始配置只有直连和拒绝，默认直连。需要先导入可信节点或配置，才会产生远程代理流量。
- **防火墙策略影响**　[pfSense 先执行入站 NAT，再执行过滤](https://docs.netgate.com/pfsense/en/latest/nat/process-order.html)。启用后，被接管的新连接在过滤阶段的目的地址变为 `127.0.0.1:17893`。原来按公网目标 IP、端口、网关分流或阻断的规则可能不再命中。Rust 不添加放行规则。默认允许 LAN 访问任意地址的环境通常不需再放行，严格隔离、策略路由、VPN、多 WAN 或访客网环境应先验证访问控制和回程路径。请勿直接添加全网放行规则。
- 安装脚本会注册软件包并调用 pfSense 的过滤规则重载，现有未应用的配置也可能一并生效。请先处理待应用变更。

## 上传和安装

在 pfSense 的 Shell 执行 `uname -m`。Intel / AMD 64 位使用 [amd64 包](https://github.com/joch666/pfClash/releases/download/v0.4.0/pfclash-0.4.0-amd64.tar.gz)，`arm64` 或 `aarch64` 使用 [arm64 包](https://github.com/joch666/pfClash/releases/download/v0.4.0/pfclash-0.4.0-arm64.tar.gz)。32 位 ARM 不适用。

将对应归档上传到防火墙的 `/tmp`，使用 root Shell 执行以下命令。示例为 amd64，ARM 设备将文件名里的 `amd64` 换成 `arm64`。先对比 `sha256` 输出与发布页的 [SHA256SUMS](https://github.com/joch666/pfClash/releases/download/v0.4.0/SHA256SUMS)，一致后再解压。

```sh
cd /tmp
sha256 -q pfclash-0.4.0-amd64.tar.gz
```

```sh
work=$(mktemp -d /tmp/pfclash.XXXXXXXX)
tar -xzf /tmp/pfclash-0.4.0-amd64.tar.gz -C "$work"
cd "$work/pfclash"
sh install.sh
```

归档内有内核、管理程序、静态页面、软件包清单和上游内核源码。安装器使用本机 `pkg create` 和 `pkg add`，软件包名为 `pfSense-pkg-Clash`。不需在防火墙安装 Rust、启用额外软件仓库或联网下载内核。若 `/tmp` 是小容量 RAM 盘，请选择有足够空间的可写位置，建议预留 300 MiB 以上。

## 首次使用

1. 以 pfSense 管理员登录，进入 **Services → Clash**，也可在管理地址后加 `/pfclash.php`。页面要求管理员或具有全部页面权限的非只读账号。首次打开时，中文浏览器显示简体中文，其他浏览器显示英文。点击侧栏或顶部的语言按钮可切换，选择保存在当前浏览器。切换语言不会修改已有配置、节点或规则名称。
2. 打开 **配置文件 → 添加配置**。可粘贴或上传 Clash YAML，也可添加 HTTPS 节点订阅。只导入可信来源。订阅作为 `proxy-providers` 使用，每小时刷新，自动创建节点选择组。要保留供应商自己的规则，请导入完整 YAML。
3. 选择「保存后启用此配置」，点击「校验并保存」。配置最多 24 份，每份 YAML 不超过 1 MiB，总存储上限 8 MiB。Mihomo `-t` 校验失败时保留原配置。应用新配置需要重启运行中的内核，启动失败会尝试恢复旧配置和服务。
4. 在 **设置** 确认 LAN 分流及额外绕过网段，再点击 **启动服务**。到 **代理组** 选择实际出口。模式可在概览热切换。全局模式使用 `GLOBAL` 组，直连模式仍由内核处理已接管的流量。要停用接管，请关闭 LAN 分流或停止服务。
5. 用默认网关指向 pfSense 的 LAN 客户端建立新连接，查看「连接」「日志」「规则」的策略和命中记录。确认网络正常后，按需启用「开机启动」。截图来自 Windows 本机回环联调，截图中 LAN 分流关闭。

## v0.4.0 内核管理

打开「升级」，或点击「概览」中的内核版本。两种内核均基于 Mihomo，沿用同一套 Clash 配置。停服后仍可查看已安装版本和当前选择。

![内核升级页，已安装自有内核，当前选用官方内核](docs/cores.png)

| 运行方式 | 平台 | 透明分流的 IPv4 TCP 和 UDP 流量 |
| --- | --- | --- |
| 官方 Mihomo（默认） | FreeBSD amd64 和 arm64 | 经 Rust 转发，支持设备策略 |
| pfClash Core 配合 Rust 转发 | FreeBSD amd64，仅供隔离测试 | 沿用 Rust 转发和设备策略 |
| pfClash Core 配合原生 PF | FreeBSD amd64，仅供隔离测试 | 内核直接接收 PF 重定向流量，可按真实客户端 IP 匹配规则 |

1. 在「Mihomo 内核」中点击「检查内核更新」获取[官方稳定版](https://github.com/MetaCubeX/mihomo/releases/latest)。在「pfClash Core」中点击「检查自有内核更新」查看[自有分支的发布版](https://github.com/joch666/pfClash-core/releases)。两者独立比较版本，实验版从 `pf-1.19.36-alpha.1` 开始。只检查已发布且有 GitHub SHA-256 摘要的匹配架构安装包，不直接运行分支代码。
2. 备份配置、核对版本与摘要，停止服务后确认安装。两个内核分别保存，首次安装自有内核不会改变当前选择。**停服期间新的内网连接可能直连。**
3. 停服时在自有内核卡片选择「使用 Rust 转发」或「使用原生 PF」，确认切换后手动启动。切回官方版时，停服后点击「使用官方内核」。每次切换前都会用目标内核校验当前配置。

**原生 PF 仅供实验。** 使用前请开启透明分流，清空设备策略。如果需要使用设备策略编辑器，请保留 Rust 转发。启动器以只读方式打开 `/dev/pf`，把 ioctl 限制为 `DIOCNATLOOK`，将文件描述符 3 传给非特权内核进程。确认回环监听端口就绪后才加载重定向规则。在规则模式下可以使用 `SRC-IP-CIDR,192.168.8.2/32,REJECT` 等规则。已在虚拟机中验证 TCP 和 UDP 的直连与拒绝，尚未验证原生 PF 下的远程代理、Fake-IP、同源端口并发访问多个 UDP 目标、持续负载或真实 pfSense 硬件。

## v0.3.0 内外接口与策略库

[网络设置预览](docs/network.png) · [策略库预览](docs/databases.png) · [版本升级](#版本升级)

**网络 → 内网接口** 选择进入透明代理的 LAN 和 OPT 子网，可多选。**外网接口** 指定一个 Mihomo 出站源接口，默认「自动 · 使用系统路由」。候选包括 WAN 和已启用的 OPT，可使用已分配的 VLAN 或 VPN 接口。同一设备不能同时用作内网和外网。防火墙负责将逻辑接口解析为实际设备，指定接口不可用时会拒绝校验或启动。重新分配网卡或更改地址后，请复核选择并重启服务。

FreeBSD 上的 [Mihomo 接口选项](https://wiki.metacubex.one/config/general/)会绑定出站连接的[源地址](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/component/dialer/bind.go)，实际下一跳仍由防火墙路由决定。pfClash 保留现有系统网关和 [pfSense 多 WAN 策略](https://docs.netgate.com/pfsense/en/latest/multiwan/policy-route.html)。多 WAN 环境请分别确认路由和实际出口 IP。单独运行的软件及数据库下载任务使用系统网络。

### 策略库

| 数据库 | 用途 |
| --- | --- |
| GeoIP · MetaDB / MMDB | 默认国家和地区查询，兼容已有的 `Country.mmdb` |
| GeoIP · DAT | 用 `GeoIP.dat` 处理 `GEOIP` 规则，可与 MetaDB 二选一 |
| GeoSite | 域名集合，例如 `geosite:cn` |
| ASN · MMDB | `IP-ASN` 自治系统匹配 |
| 规则提供者 | 当前配置中的域名、IP 和经典规则集 |

- 在「策略库」中可以单独更新或一次更新四个基础库，主服务停止时也可操作。Mihomo 使用内置默认来源下载，先在独立临时目录校验，再禁止下载并重新解析。手动替换前保留一份原文件，下载失败时保持该文件不变。页面显示进度、文件大小、修改时间和各项结果。**手动更新或恢复后请重启服务**，让内存中的规则使用新数据。恢复后该份备份会被消耗。
- 可选择当前 GeoIP 格式。地理库自动更新默认关闭，开启时使用 [Mihomo 自带的定时任务](https://github.com/MetaCubeX/mihomo/blob/v1.19.36/component/updater/update_geo.go)，运行期间更新当前配置用到的地理库，默认每 24 小时，可设为 1–720 小时。自动更新不经过手动备份流程。
- 服务运行时，可单独刷新远程规则或点击「刷新全部远程规则」，刷新后立即生效。设置远程规则周期会覆盖所有 HTTP 规则提供者的更新间隔，设为 `0` 沿用配置文件中的周期。内联规则在配置内编辑，节点订阅仍在「配置文件」中刷新。
- 从 v0.2.0 升级时，保留原内网选择和规则集更新周期，外网默认使用系统路由，不额外开启地理库定时下载。

## 局域网、DNS 和设备策略

新安装和从 v0.1.x 迁移的配置默认只选 LAN，DNS 接管关闭，无设备策略。升级前请单独备份 `/conf/pfclash/profiles.json`。改动接管范围后请从每个已选子网的客户端检查新连接。

### 网络

- **内网接口**　在「网络」中勾选一个或多个 LAN、OPT，包括已分配的 VLAN。页面同时显示逻辑接口和实际设备名。排除 WAN、回环、禁用接口、与 WAN 共用的设备、已配置网关和使用动态 IPv4 的接口。请确认每个已选接口都属于内网。各接口共用当前配置。已选接口消失时，需修正选择才能重新启动。
- **DNS 接管**　Redir-Host 返回实际地址，Fake-IP 使用合成地址。启用透明分流并选用任一 DNS 模式后，会把所选 IPv4 子网新建的 TCP 和 UDP 53 端口查询转发到 `127.0.0.1:1053`，**包括发往 pfSense 的查询**。请检查相应的 PF 访问限制。原解析器中的域名覆盖、DHCP 主机名及 DNS 过滤可能失效。DoH、DoT 和 IPv6 仍可走其他路径，无法单靠此功能阻止所有 DNS 泄漏。
- **国内外 DNS 分流**　初始仅将 `+.cn` 交给 `223.5.5.5`，其他域名交给 `1.1.1.1`。启用前可改成自己的 IPv4、HTTPS 或 TLS 上游。多个匹配条件用逗号分隔，添加 `geosite:cn` 可匹配中国域名库，首次可能需要下载。Fake-IP 占用 `198.18.0.0/16`，此段的重定向优先于额外的目标绕过列表。请避免地址冲突，切换模式或停服后清理客户端 DNS 缓存。
- **设备策略**　从 DHCP 租约选设备，或手动填写 IPv4，指定代理组、配置中具名节点、`GLOBAL`、`DIRECT` 或 `REJECT`。请先固定 DHCP 地址，IP 被其他设备获取后策略也会转移。MAC 仅供辨认。Rust 桥接服务会按源 IPv4 将已接管连接交给对应的本机 SOCKS 监听器，指定出口优先于当前模式和分流规则。代理组本身仍可选择直连。未指定设备遵循原配置，DNS 查询共用 DNS 设置。最多支持 256 个地址和 32 种不同的策略，`19100–19131` 端口仅供本机使用。若新配置缺少所引用的策略，需先调整设备分配再切换配置。

### 订阅和规则

「配置文件」下方显示当前运行配置的订阅，HTTP 类型支持「立即更新」。剩余流量和到期日依赖供应商返回的 `subscription-userinfo` 响应头，缺少时显示未知。此视图从本机内核读取数据，无需向浏览器发送订阅链接。

在任意配置卡片点击「编辑规则」，或从「规则」页面编辑当前配置。可选择类型、匹配条件和策略添加规则，也可编辑行内容、用箭头排序或移除。按顺序匹配，请将 `MATCH` 放在最后。保存前由 Mihomo 校验。可视化编辑会重新排版 YAML、展开合并项并移除注释，如需保留原格式请先导出。编辑期间配置被其他人改动时需要重新载入。

### 版本升级

**从 v0.1.x 升级**　先备份配置、停止服务，在旧版解压目录执行 `sh uninstall.sh`，然后按上面的步骤安装新包。旧版没有在线更新入口。若需降级，请保留升级前的配置备份。

**从 v0.2.0 起**　可在「升级」中检查 pfClash 的最近十个公开版本，包含预发布版。官方 Mihomo 检查最新稳定版。v0.4.0 加入的自有内核渠道从该仓库最近十个发布版中查找 `pf-X.Y.Z-alpha.N` 预发布版。确认版本和摘要后手动停服，再确认安装。请给 `/var/tmp` 预留备份、解压和打包空间，并保留控制台访问。升级信任 GitHub 和选定仓库，文件摘要用于校验完整性，没有独立的发布者签名。

软件升级会替换本地包、重载过滤规则并换回随包内核。单独升级的内核以本地覆盖文件保留到下次替换软件包。升级程序会验证当前配置，安装失败时尝试恢复原版本。请在「升级」查看结果，刷新页面后手动启动服务。若自动恢复失败，请从控制台查看 `/var/run/pfclash/recovery-path`。停服期间新连接可能直接访问互联网。

## 接管范围

| 流量 | 行为 |
| --- | --- |
| 从所选 LAN 或 OPT 当前 IPv4 子网进入的公网 TCP / UDP 新连接 | 默认重定向到 Rust，使用 `DIOCNATLOOK` 还原目标，通过本机 SOCKS5 交给 Mihomo。原生 PF 模式下由自有内核直接接收 |
| 防火墙自身地址、LAN 子网、RFC 1918、共享地址段、链路本地、保留地址和额外绕过的 IPv4 CIDR | 不接管 |
| 未启用 DNS 接管时的 TCP / UDP 53、IPv6、ICMP、其他接口及防火墙自身发起的流量 | 沿用原路由。DoH、DoT 等使用其他端口的流量仍可能被接管 |
| 已有 PF 状态 | 不强制清理。变更后请用新连接验证 |

- 配置保留 `proxies`、`proxy-groups`、`proxy-providers`、`rules`、`sub-rules`、`rule-providers` 和 `hosts`。HTTP 类型提供者只允许 HTTPS 地址，缓存路径由内核生成。支持 inline 提供者。不启用导入配置里的监听器、DNS、TUN 或外部控制器。GeoIP、GeoSite 和远程规则库可能在校验或首次运行时需要下载。
- 内核通过 HTTP Host、TLS SNI 和 QUIC 嗅探辅助匹配域名。加密域名、非标准端口和不可识别流量应设置 IP 或 `MATCH` 兜底规则。桥接后内核看到的源地址为 `127.0.0.1`，不能用 Mihomo 的源 IP 规则区分 LAN 客户端。
- 混合端口默认 `127.0.0.1:7890`，控制器 `127.0.0.1:19090`，每次启动随机生成控制令牌。透明转发监听 `127.0.0.1:17893`。不要将这些端口映射到 WAN。Rust 管理进程使用系统权限操作 PF，Mihomo 以独立无登录用户 `pfclash` 运行。
- Rust 仅管理独立的 `pfclash` 锚点，规则先经 `pfctl -n` 校验。停止服务或检测到内核退出时撤回分流，后续新连接按原 pfSense 策略走，可能直接访问互联网。这里没有断网保护。修改接口分配、接口地址或 VPN 路由后，请复核绕过列表并重启服务。

## 排查、备份和卸载

```sh
/usr/local/etc/rc.d/pfclash.sh status
/usr/local/etc/rc.d/pfclash.sh restart
pfctl -sn | grep pfclash
pfctl -a pfclash -sn
tail -n 40 /var/run/pfclash/core.log
tail -n 20 /var/run/pfclash/worker.log
```

若网络异常，请先执行 `/usr/local/etc/rc.d/pfclash.sh stop`。若管理进程被强制终止，且停止后专用锚点仍有规则，可在控制台单独执行 `pfctl -a pfclash -f /dev/null`。不要清空整个防火墙规则集。若安装后主规则集缺少 `rdr-anchor "pfclash"`，检查包注册和系统日志，再用 pfSense 的过滤规则重载功能复核。

配置文件单独存放在 `/conf/pfclash/profiles.json`，首次保存后生成。文件可能包含明文节点密码、私钥和订阅令牌，需独立加密备份，常规 `config.xml` 备份不包含它。运行数据位于 `/var/run/pfclash`，提供者缓存及节点选择在 `/var/db/pfclash`。不要公开分享配置、日志或缓存。

在解压目录执行 `sh uninstall.sh` 即可卸载。脚本会停止服务、解除菜单与服务注册并重载规则，保留配置、服务账号和缓存。若解压目录已清理，可重新解压同版本归档后执行卸载脚本。在线升级和手动升级请参阅[版本升级](#版本升级)。pfSense 固件升级后可能需要手动重装第三方包。

## 源码和验证

- `src/` 为 Rust 服务管理、配置、API 和 PF 转发代码。`web/` 为中英文 WebUI，`pfsense/` 为 pfSense 集成。`tools/package.py` 将三者打入归档。
- 已用 Windows x64、Rust 1.99.1、Python 3.10 和 FreeBSD 14.4 系统库交叉编译。需要 Rust MSVC 工具链、Python、curl。下列命令在仓库根目录运行，网络下载都有版本及 SHA-256 校验或 Cargo.lock 约束。

```sh
rustup target add x86_64-unknown-freebsd aarch64-unknown-freebsd
cargo test --locked
python tools/cross.py
python tools/package.py
```

只构建一个架构时，可在两个 Python 命令后均加 `amd64` 或 `arm64`。交叉构建缓存位于 `.work/`，发布归档和校验值位于 `dist/`。

- `tests/ui.cjs` 通过 Playwright、PHP CLI 和真实的 Windows Mihomo 在本机测试。先运行 `cargo build --locked`，提供 `.work/php/php.exe` 和 `.work/core-win/mihomo-windows-amd64-v1.exe`，安装 Playwright 和 Chromium 后运行 `node tests/ui.cjs`。覆盖接口选择、策略库设置、规则编辑和本地测试订阅及规则集刷新。在 `.work/geotest/` 放入四种有效的库文件并设置 `PFCLASH_TEST_GEO=1` 可验证在线下载与恢复。登录、会话、租约和接口使用桩函数。
- `python tests/freebsd_vm.py` 在无外部网卡的 QEMU 中启动 FreeBSD，使用 VNET jail 创建客户端和服务端，检查包生命周期、PF 转发、域名与端口规则、设备策略、外网实际源地址、Fake-IP 回程以及内核退出后的撤销行为。升级测试以本地文件代替 GitHub 下载，覆盖校验失败、内核回退和包替换。提供 FreeBSD 14.4 amd64 bootonly ISO 到 `.work/boot.iso`、对应的官方 `pkg-static` 到 `.work/usr/local/sbin/pkg-static`，设置 `QEMU` 为可执行文件路径。该测试在 Windows 上使用支持 ISO 的 bsdtar。`tests/guest.sh.in` 只供临时虚拟机内部使用。虚拟机中的 pfSense 注册和过滤重载入口由测试替身提供。
- 参考 [pfSense DHCP 租约实现](https://github.com/pfsense/pfsense/blob/master/src/usr/local/www/status_dhcp_leases.php)、[Mihomo DNS](https://wiki.metacubex.one/config/dns/)、[入站监听器](https://wiki.metacubex.one/config/inbound/listeners/)、[GitHub 发布文件元数据](https://docs.github.com/en/rest/releases/assets)、[pfSense 软件包开发文档](https://docs.netgate.com/pfsense/en/latest/development/develop-packages.html)、[Mihomo API](https://wiki.metacubex.one/api/) 和 [上游发布文件](https://github.com/MetaCubeX/mihomo/releases/expanded_assets/v1.19.36)。归档附带 Mihomo 上游许可证与对应版本源码。

### 扩展内核测试

构建 amd64 包后保留 `.work/` 中下载的 Mihomo v1.19.36，将 [Mihomo v1.19.35](https://github.com/MetaCubeX/mihomo/releases/download/v1.19.35/mihomo-freebsd-amd64-v1-v1.19.35.gz) 和 [pfClash Core Alpha 1](https://github.com/joch666/pfClash-core/releases/download/pf-1.19.36-alpha.1/pfclash-core-1.19.36-alpha.1-freebsd-amd64.tar.gz) 分别保存到 `.work/core-previous.gz` 和 `.work/pf-alpha.tar.gz`。设置 `PFCLASH_TEST_CORES=1` 后运行 `python tests/freebsd_vm.py`。测试会校验三份文件的摘要，在隔离虚拟机内用本地文件模拟 GitHub 下载，验证升级请求、失败回退、内核选择、原生 TCP 和 UDP、源地址规则与切回官方版。Windows 浏览器测试对自有内核卡片使用模拟的 FreeBSD 接口响应。

## 许可证

pfClash 自研代码按 [GNU GPL 第 3 版](LICENSE) 发布（`GPL-3.0-only`）。Mihomo 和其他第三方组件保留各自的许可证。pfClash 是独立的社区项目，与 Netgate 和 MetaCubeX 没有隶属关系。
