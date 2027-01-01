# pfClash 0.1.1

[English](README.md) · **简体中文**

pfSense 的第三方本地软件包。Rust 负责服务控制、配置校验与生成、内核 API 和 PF 透明转发。代理内核是独立运行的 [Mihomo v1.19.36](https://github.com/MetaCubeX/mihomo/releases/tag/v1.19.36)，使用上游发布的 FreeBSD 二进制。管理页用 HTML、CSS 和 JavaScript 实现，PHP 接入 pfSense 登录、CSRF、菜单和服务框架。无外部前端资源。

[下载 v0.1.1 测试版](https://github.com/joch666/pfClash/releases/tag/v0.1.1) · [手机预览](docs/mobile.png) · [SHA-256 校验值](https://github.com/joch666/pfClash/releases/download/v0.1.1/SHA256SUMS) · [反馈问题](https://github.com/joch666/pfClash/issues)

![pfClash 中文管理页，显示实时流量、代理模式和当前连接](docs/overview.png)

## 开始前

- 目标为带 PHP CLI、`pkg-static`、`config_path_enabled` 和软件包 PF 挂钩的现代 pfSense CE / Plus。只提供 amd64 和 arm64。FreeBSD 14.4 amd64 虚拟机已验证打包、双向转发和规则匹配。**尚未在真实 pfSense 或 ARM 设备上完成安装验收。** 建议先在测试设备上验证并备份防火墙配置，首次启用时保留控制台访问。
- **安装后服务停止，开机启动默认关闭。** 手动启动时，默认开启 LAN 透明分流和规则模式。初始配置只有直连和拒绝，默认直连。需要先导入可信节点或配置，才会产生远程代理流量。
- **防火墙策略影响**　[pfSense 先执行入站 NAT，再执行过滤](https://docs.netgate.com/pfsense/en/latest/nat/process-order.html)。启用后，被接管的新连接在过滤阶段的目的地址变为 `127.0.0.1:17893`。原来按公网目标 IP、端口、网关分流或阻断的规则可能不再命中。Rust 不添加放行规则。默认允许 LAN 访问任意地址的环境通常不需再放行，严格隔离、策略路由、VPN、多 WAN 或访客网环境应先验证访问控制和回程路径。请勿直接添加全网放行规则。
- 安装脚本会注册软件包并调用 pfSense 的过滤规则重载，现有未应用的配置也可能一并生效。请先处理待应用变更。

## 上传和安装

在 pfSense 的 Shell 执行 `uname -m`。Intel / AMD 64 位使用 [amd64 包](https://github.com/joch666/pfClash/releases/download/v0.1.1/pfclash-0.1.1-amd64.tar.gz)，`arm64` 或 `aarch64` 使用 [arm64 包](https://github.com/joch666/pfClash/releases/download/v0.1.1/pfclash-0.1.1-arm64.tar.gz)。32 位 ARM 不适用。

将对应归档上传到防火墙的 `/tmp`，使用 root Shell 执行以下命令。示例为 amd64，ARM 设备将文件名里的 `amd64` 换成 `arm64`。先对比 `sha256` 输出与发布页的 [SHA256SUMS](https://github.com/joch666/pfClash/releases/download/v0.1.1/SHA256SUMS)，一致后再解压。

```sh
cd /tmp
sha256 -q pfclash-0.1.1-amd64.tar.gz
```

```sh
work=$(mktemp -d /tmp/pfclash.XXXXXXXX)
tar -xzf /tmp/pfclash-0.1.1-amd64.tar.gz -C "$work"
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

## 接管范围

| 流量 | 行为 |
| --- | --- |
| 从逻辑 LAN 当前 IPv4 子网进入的公网 TCP / UDP 新连接 | PF 重定向到 Rust，使用 `DIOCNATLOOK` 还原目标，通过本机 SOCKS5 交给 Mihomo |
| 防火墙自身地址、LAN 子网、RFC 1918、共享地址段、链路本地、保留地址和额外绕过的 IPv4 CIDR | 不接管 |
| TCP / UDP 53、IPv6、ICMP、其他接口及防火墙自身发起的流量 | 沿用原路由。DoH、DoT 等使用其他端口的流量仍可能被接管 |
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

在解压目录执行 `sh uninstall.sh` 即可卸载。脚本会停止服务、解除菜单与服务注册并重载规则，保留配置、服务账号和缓存。若解压目录已清理，可重新解压同版本归档后执行卸载脚本。升级请先备份、卸载再安装新包。pfSense 固件升级后可能需要手动重装第三方包。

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

- `tests/ui.cjs` 通过 Playwright、PHP CLI 和真实的 Windows Mihomo 在本机测试。先运行 `cargo build --locked`，提供 `.work/php/php.exe` 和 `.work/core-win/mihomo-windows-amd64-v1.exe`，安装 Playwright 和 Chromium 后运行 `node tests/ui.cjs`。登录、会话和 LAN 接口使用桩函数。
- `python tests/freebsd_vm.py` 在无外部网卡的 QEMU 中启动 FreeBSD，使用 VNET jail 创建客户端和服务端，检查包生命周期、PF 转发、域名与端口规则，以及内核退出后的撤销行为。提供 FreeBSD 14.4 amd64 bootonly ISO 到 `.work/boot.iso`、对应的官方 `pkg-static` 到 `.work/usr/local/sbin/pkg-static`，设置 `QEMU` 为可执行文件路径。该测试在 Windows 上使用支持 ISO 的 bsdtar。`tests/guest.sh.in` 只供临时虚拟机内部使用。虚拟机中的 pfSense 注册和过滤重载入口由测试替身提供。
- 参考 [pfSense 软件包开发文档](https://docs.netgate.com/pfsense/en/latest/development/develop-packages.html)、[Mihomo API](https://wiki.metacubex.one/api/) 和 [上游发布文件](https://github.com/MetaCubeX/mihomo/releases/expanded_assets/v1.19.36)。归档附带 Mihomo 上游许可证与对应版本源码。

## 许可证

pfClash 自研代码按 [GNU GPL 第 3 版](LICENSE) 发布（`GPL-3.0-only`）。Mihomo 和其他第三方组件保留各自的许可证。pfClash 是独立的社区项目，与 Netgate 和 MetaCubeX 没有隶属关系。
