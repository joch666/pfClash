//! PF redirects LAN sessions to loopback. Recover the pre-NAT destination, then
//! use Mihomo's local SOCKS endpoint. A regular HTTP proxy cannot accept raw TLS.
use crate::config::{REDIRECT, Settings};
use anyhow::{Result, ensure};
use std::{
    net::{Ipv4Addr, SocketAddr, SocketAddrV4},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpStream, UdpSocket},
};

pub fn rules(lan: &str, config: &Settings) -> Result<String> {
    config.validate()?;
    let selected = config.network.selected(lan)?;
    let mut skip = "0.0.0.0/8, 10.0.0.0/8, 100.64.0.0/10, 127.0.0.0/8, 169.254.0.0/16, 172.16.0.0/12, 192.0.0.0/24, 192.0.2.0/24, 192.168.0.0/16, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 224.0.0.0/4, 240.0.0.0/4".to_string();
    for cidr in &config.bypass {
        skip.push_str(", ");
        skip.push_str(cidr);
    }
    // No 'pass' modifier. The local destination still needs permission under pfSense's filter policy.
    let mut out = format!("table <pfclash_skip> const {{ {skip} }}\n");
    for iface in &selected {
        let rdr = format!("rdr on {iface} inet proto {{ tcp udp }} from ({iface}:network)");
        if config.network.dns != "off" {
            out += &format!(
                "{rdr} to any port 53 -> 127.0.0.1 port {}\n",
                crate::network::DNS_PORT
            );
        }
        out += &format!("no rdr on {iface} inet from any to self\n");
        for subnet in &selected {
            out += &format!("no rdr on {iface} inet from any to ({subnet}:network)\n");
        }
        out += &format!("no rdr on {iface} inet proto {{ tcp udp }} from any to any port 53\n");
        if config.network.dns == "fake-ip" {
            // The synthetic pool is inside the normally bypassed benchmark range.
            out += &format!("{rdr} to 198.18.0.0/16 -> 127.0.0.1 port {REDIRECT}\n");
        }
        out += &format!("{rdr} to ! <pfclash_skip> -> 127.0.0.1 port {REDIRECT}\n");
    }
    Ok(out)
}

fn address(dst: SocketAddrV4) -> [u8; 7] {
    let mut bytes = [1; 7];
    bytes[1..5].copy_from_slice(&dst.ip().octets());
    bytes[5..].copy_from_slice(&dst.port().to_be_bytes());
    bytes
}

async fn connect(port: u16, dst: SocketAddrV4) -> Result<TcpStream> {
    let mut s = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await?;
    s.write_all(&[5, 1, 0]).await?;
    let mut reply = [0; 4];
    s.read_exact(&mut reply[..2]).await?;
    ensure!(
        reply[..2] == [5, 0],
        crate::tr("SOCKS handshake failed", "SOCKS 握手失败")
    );
    let mut packet = [5, 1, 0, 0, 0, 0, 0, 0, 0, 0];
    packet[3..].copy_from_slice(&address(dst));
    s.write_all(&packet).await?;
    s.read_exact(&mut reply).await?;
    ensure!(
        reply[..3] == [5, 0, 0],
        crate::tr("SOCKS connection failed", "SOCKS 连接失败")
    );
    let len = match reply[3] {
        1 => 4,
        4 => 16,
        3 => s.read_u8().await? as usize,
        _ => anyhow::bail!(crate::tr("Invalid SOCKS response", "无效的 SOCKS 应答")),
    };
    s.read_exact(&mut [0; 257][..len + 2]).await?;
    Ok(s)
}

fn payload(data: &[u8]) -> Option<&[u8]> {
    if data.get(..3)? != [0, 0, 0] {
        return None;
    }
    let offset = match data.get(3)? {
        1 => 10,
        4 => 22,
        3 => 7 + *data.get(4)? as usize,
        _ => return None,
    };
    data.get(offset..)
}

// Mihomo's mixed listener accepts SOCKS5 UDP frames directly on the same port.
// Keep a distinct local socket per flow so reply packets cannot cross sessions.
async fn relay_udp(
    local: std::sync::Arc<UdpSocket>,
    peer: SocketAddr,
    dst: SocketAddrV4,
    port: u16,
    mut input: tokio::sync::mpsc::Receiver<Vec<u8>>,
) -> Result<()> {
    let upstream = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    upstream.connect((Ipv4Addr::LOCALHOST, port)).await?;
    let mut buf = vec![0; 65535];
    loop {
        tokio::select! {
            data=input.recv()=> {
                let Some(mut packet)=data else {break};
                packet[3..10].copy_from_slice(&address(dst));
                upstream.send(&packet).await?;
            }
            n=upstream.recv(&mut buf)=> {
                if let Some(data)=payload(&buf[..n?]) {local.send_to(data,peer).await?;}
            }
            _=tokio::time::sleep(Duration::from_secs(45))=>break,
        }
    }
    Ok(())
}

#[cfg(target_os = "freebsd")]
mod pf {
    use super::*;
    use std::{
        fs::File,
        io::Write,
        os::fd::AsRawFd,
        process::{Command, Stdio},
    };

    // sys/net/pfvar.h (FreeBSD), not the Darwin pfioc_natlook layout.
    #[repr(C)]
    #[derive(Default)]
    struct NatLook {
        addr: [[u32; 4]; 4], // saddr, daddr, rsaddr, rdaddr
        ports: [u16; 4],
        af: u8,
        protocol: u8,
        direction: u8,
    }
    const _: () = assert!(size_of::<NatLook>() == 76);
    const DIOCNATLOOK: libc::c_ulong = 0xc0004417 | ((size_of::<NatLook>() as libc::c_ulong) << 16);

    pub fn prepare_native(cmd: &mut Command) -> Result<()> {
        use std::os::unix::process::CommandExt;
        let addr = (Ipv4Addr::LOCALHOST, REDIRECT);
        let _tcp = std::net::TcpListener::bind(addr)?;
        let _udp = std::net::UdpSocket::bind(addr)?;
        let fd = File::open("/dev/pf")?;
        // Restrict the read-only descriptor before the unprivileged process can see it.
        if unsafe { libc::cap_ioctls_limit(fd.as_raw_fd(), &DIOCNATLOOK, 1) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        cmd.env("PFCLASH_PF_FD", "3");
        // SAFETY: the closure owns fd through spawn and uses only async-signal-safe syscalls.
        unsafe {
            cmd.pre_exec(move || {
                let raw = fd.as_raw_fd();
                let result = if raw == 3 {
                    libc::fcntl(raw, libc::F_SETFD, 0)
                } else {
                    libc::dup2(raw, 3)
                };
                if result < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
        Ok(())
    }

    pub fn install_native(lan: &str, settings: &Settings) -> Result<()> {
        // The fork drops the TCP listener when the companion UDP listener fails.
        // Require both to be bound before redirecting any LAN traffic.
        match std::net::UdpSocket::bind((Ipv4Addr::LOCALHOST, REDIRECT)) {
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => (),
            _ => anyhow::bail!("Native PF UDP listener is unavailable"),
        }
        install(&rules(lan, settings)?)?;
        Ok(())
    }

    pub fn destination(fd: &File, peer: SocketAddr, protocol: u8) -> Result<SocketAddrV4> {
        let SocketAddr::V4(src) = peer else {
            anyhow::bail!(crate::tr("Expected an IPv4 connection", "非 IPv4 连接"))
        };
        let mut req = NatLook {
            af: libc::AF_INET as u8,
            protocol,
            direction: 2,
            ..Default::default()
        }; // PF_OUT: translated tuple -> wire tuple
        req.addr[0][0] = u32::from_ne_bytes(src.ip().octets());
        req.addr[1][0] = u32::from_ne_bytes(Ipv4Addr::LOCALHOST.octets());
        req.ports[0] = src.port().to_be();
        req.ports[1] = REDIRECT.to_be();
        // SAFETY: fd is a live /dev/pf descriptor. The ioctl reads/writes one 76 byte request.
        if unsafe { libc::ioctl(fd.as_raw_fd(), DIOCNATLOOK, &mut req) } < 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let ip = Ipv4Addr::from(req.addr[3][0].to_ne_bytes());
        let port = u16::from_be(req.ports[3]);
        ensure!(
            !ip.is_loopback() && !ip.is_unspecified() && !ip.is_private() && port != 0,
            crate::tr("Invalid original destination", "无效的原始目标")
        );
        Ok(SocketAddrV4::new(ip, port))
    }

    fn load(text: &str, check: bool) -> Result<()> {
        let mut cmd = Command::new("/sbin/pfctl");
        cmd.args(["-a", "pfclash"]);
        if check {
            cmd.arg("-n");
        }
        let mut child = cmd
            .args(["-f", "-"])
            .stdin(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        child.stdin.take().unwrap().write_all(text.as_bytes())?;
        let out = child.wait_with_output()?;
        ensure!(
            out.status.success(),
            "{} {}",
            crate::tr("Could not load PF rules.", "PF 加载失败。"),
            String::from_utf8_lossy(&out.stderr)
        );
        Ok(())
    }

    pub fn clear() -> Result<()> {
        load("", false)
    }

    pub fn install(text: &str) -> Result<File> {
        let fd = File::open("/dev/pf")?;
        let mut empty = NatLook::default();
        // An empty request must be rejected with EINVAL on a compatible kernel.
        let result = unsafe { libc::ioctl(fd.as_raw_fd(), DIOCNATLOOK, &mut empty) };
        ensure!(
            result < 0 && std::io::Error::last_os_error().raw_os_error() == Some(libc::EINVAL),
            crate::tr(
                "This system does not support PF NAT lookups",
                "系统不支持 PF NAT 查询"
            )
        );
        let out = Command::new("/sbin/pfctl").arg("-sn").output()?;
        ensure!(
            out.status.success()
                && String::from_utf8_lossy(&out.stdout).contains("rdr-anchor \"pfclash\""),
            crate::tr(
                "Missing pfclash redirect anchor. Reload the pfSense filter rules",
                "缺少 pfclash 转发锚点，请重新加载 pfSense 过滤规则"
            )
        );
        load(text, true)?;
        load(text, false)?;
        Ok(fd)
    }
}

#[cfg(target_os = "freebsd")]
pub use pf::{clear, install_native, prepare_native};

#[cfg(target_os = "freebsd")]
pub async fn run(lan: &str, settings: &Settings, ready: impl FnOnce() -> Result<()>) -> Result<()> {
    use std::{collections::HashMap, sync::Arc};
    use tokio::{
        net::TcpListener,
        sync::{Semaphore, mpsc},
    };
    let text = rules(lan, settings)?;
    let addr = (Ipv4Addr::LOCALHOST, REDIRECT);
    let tcp = TcpListener::bind(addr).await?;
    let udp = Arc::new(UdpSocket::bind(addr).await?);
    let pf = pf::install(&text)?;
    ready()?;
    let ports = settings.network.ports();
    let port_for = |peer: SocketAddr| ports.get(&peer.ip()).copied().unwrap_or(settings.port);
    let slots = Arc::new(Semaphore::new(4096));
    let mut flows: HashMap<_, mpsc::Sender<Vec<u8>>> = HashMap::new();
    let mut timer = tokio::time::interval(Duration::from_secs(10));
    let mut buf = vec![0; 65535];
    let mut last_warning = None;
    let mut lookup = |peer, proto| match pf::destination(&pf, peer, proto) {
        Ok(addr) => Some(addr),
        Err(e) => {
            if last_warning.is_none_or(|time: std::time::Instant| time.elapsed().as_secs() >= 10) {
                eprintln!("PF NAT lookup failed. {e}");
                last_warning = Some(std::time::Instant::now());
            }
            None
        }
    };
    loop {
        tokio::select! {
            incoming=tcp.accept()=>{
                let (mut socket,peer)=incoming?;
                let Ok(permit)=slots.clone().try_acquire_owned() else {continue};
                let port=port_for(peer);
                let Some(dst)=lookup(peer,6) else {continue};
                tokio::spawn(async move {
                    let _guard=permit;
                    if let Ok(Ok(mut out))=tokio::time::timeout(Duration::from_secs(15),connect(port,dst)).await {
                        let _=tokio::io::copy_bidirectional(&mut socket,&mut out).await;
                    }
                });
            }
            incoming=udp.recv_from(&mut buf[10..])=>{
                let (len,peer)=incoming?;
                let Some(dst)=lookup(peer,17) else {continue};
                let key=(peer,dst);
                if flows.get(&key).is_none_or(|tx|tx.is_closed()) {
                    if flows.len()>=1024 {continue}
                    let (tx,rx)=mpsc::channel(16);
                    flows.insert(key,tx);
                    tokio::spawn(relay_udp(udp.clone(),peer,dst,port_for(peer),rx));
                }
                let _=flows[&key].try_send(buf[..10+len].to_vec());
            }
            _=timer.tick()=>flows.retain(|_,tx|!tx.is_closed()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_lan_rdr() {
        let mut s = crate::config::State::default().settings;
        s.bypass = vec!["8.8.8.0/24".into()];
        let r = rules("igb1.20", &s).unwrap();
        assert!(
            r.contains("8.8.8.0/24")
                && r.contains("to self")
                && r.contains("port 53")
                && r.contains("from (igb1.20:network)")
                && !r.contains("pass ")
                && !r.contains("inet6")
        );
        for wrong in ["", "emu0\npass", "lo0;", "/etc/pf", "*"] {
            assert!(rules(wrong, &s).is_err());
        }
    }
    #[test]
    fn network_scopes_and_dns_precedence() {
        let mut state = crate::config::State::default();
        let settings = &mut state.settings;
        settings.network.interfaces = vec!["lan".into(), "opt3".into()];
        assert!(rules("lan=igb1", settings).is_err());
        assert!(rules("lan=igb1;opt3=lo0", settings).is_err());
        assert!(rules("lan=igb1;opt3=igb1", settings).is_err());
        let names = "wan=igb0;lan=igb1;opt3=igb2.30";
        let old = rules(names, settings).unwrap();
        assert!(!old.contains("igb0") && !old.contains("1053"));
        settings.network.dns = "fake-ip".into();
        let new = rules(names, settings).unwrap();
        assert!(new.contains("on igb2.30 inet from any to (igb1:network)"));
        assert!(new.find("port 1053").unwrap() < new.find("to self").unwrap());
        assert!(new.contains("to 198.18.0.0/16 -> 127.0.0.1 port 17893"));
        settings.network.interfaces = vec!["wan".into()];
        assert!(rules(names, settings).is_err());
    }
    #[test]
    fn socks_frames() {
        assert_eq!(
            address("1.2.3.4:443".parse().unwrap()),
            [1, 1, 2, 3, 4, 1, 187]
        );
        assert_eq!(
            payload(&[0, 0, 0, 1, 1, 2, 3, 4, 1, 187, 42]),
            Some(&[42][..])
        );
        assert_eq!(payload(&[0, 0, 0, 3, 1, 65, 0, 80, 42]), Some(&[42][..]));
        for short in [&[0, 0, 0, 1][..], &[0, 0, 1, 4], &[0, 0, 0, 3, 255]] {
            assert_eq!(payload(short), None);
        }
    }
}
