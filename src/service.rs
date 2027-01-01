use crate::{
    api::Api,
    config::{CONTROL, State},
};
use anyhow::{Context, Result, bail, ensure};
use rand::{Rng, distributions::Alphanumeric};
use serde_json::{Value, json};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream, UdpSocket},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

static TERMINATING: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "freebsd")]
extern "C" fn terminate(_: libc::c_int) {
    TERMINATING.store(true, Ordering::Relaxed);
}

#[derive(Clone)]
pub struct Service {
    pub run: PathBuf,
    state: PathBuf,
    pub(crate) cache: PathBuf,
    core: PathBuf,
    mode: String,
}

const LIB: &str = "/usr/local/libexec/pfclash";
const MODE: &str = "/usr/local/libexec/pfclash/core-mode";
const FORK: &str = "/usr/local/libexec/pfclash/pf-core";

pub(crate) fn atomic(path: &Path, data: &[u8]) -> Result<()> {
    let tmp = path.with_extension("new");
    let mut f = File::create(&tmp)?;
    f.write_all(data)?;
    f.sync_all()?;
    drop(f);
    fs::rename(tmp, path)?;
    Ok(())
}

fn tail(path: &Path, size: usize) -> String {
    use std::io::{Seek, SeekFrom};
    let Ok(mut file) = File::open(path) else {
        return String::new();
    };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let _ = file.seek(SeekFrom::Start(len.saturating_sub(size as u64)));
    let mut data = vec![];
    let _ = file.take(size as u64).read_to_end(&mut data);
    String::from_utf8_lossy(&data).into_owned()
}

fn log_stream(mut data: impl Read, path: PathBuf) -> Result<()> {
    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    let mut bytes = [0; 8192];
    loop {
        let n = data.read(&mut bytes)?;
        if n == 0 {
            break;
        }
        if file.metadata()?.len() > 1024 * 1024 {
            file.set_len(0)?;
        }
        file.write_all(&bytes[..n])?;
    }
    Ok(())
}

impl Service {
    pub fn open() -> Result<Self> {
        #[cfg(target_os = "freebsd")]
        let mut svc = Self {
            run: "/var/run/pfclash".into(),
            state: "/conf/pfclash/profiles.json".into(),
            cache: "/var/db/pfclash".into(),
            core: Path::new(LIB).join("mihomo"),
            mode: "core".into(),
        };
        #[cfg(target_os = "freebsd")]
        {
            let mode = if Path::new(MODE).try_exists()? {
                fs::read_to_string(MODE)?
            } else {
                "core".into()
            };
            svc.use_core(mode.trim())?;
        }
        #[cfg(not(target_os = "freebsd"))]
        let svc = {
            let root = PathBuf::from(std::env::var_os("PFCLASH_LAB").context(crate::tr(
                "Set PFCLASH_LAB to a test directory on non-FreeBSD hosts",
                "非 FreeBSD 环境，请设置 PFCLASH_LAB 测试目录",
            ))?);
            ensure!(
                root.is_absolute(),
                crate::tr(
                    "The test directory must be an absolute path",
                    "测试目录必须是绝对路径"
                )
            );
            let cache = root.join("cache");
            fs::create_dir_all(&cache)?;
            Self {
                run: root.join("run"),
                state: root.join("profiles.json"),
                cache,
                core: root.join(format!("mihomo{}", std::env::consts::EXE_SUFFIX)),
                mode: "core".into(),
            }
        };
        fs::create_dir_all(&svc.run)?;
        Ok(svc)
    }

    pub fn use_core(&mut self, mode: &str) -> Result<()> {
        ensure!(
            cfg!(target_os = "freebsd"),
            "Core switching requires FreeBSD"
        );
        self.core = match mode {
            "core" => {
                let local = Path::new(LIB).join("mihomo.local");
                if local.is_file() {
                    local
                } else {
                    Path::new(LIB).join("mihomo")
                }
            }
            "pf" | "native" if crate::updates::FORK_SUPPORTED => {
                Path::new(FORK).join("pfclash-core")
            }
            _ => bail!(crate::tr(
                "Unsupported core or platform",
                "不支持该内核或平台"
            )),
        };
        self.mode = mode.into();
        Ok(())
    }

    pub fn fork_version(&self) -> Result<Option<String>> {
        let path = Path::new(FORK).join("tag");
        if !crate::updates::FORK_SUPPORTED || !path.try_exists()? {
            return Ok(None);
        }
        let tag = fs::read_to_string(path)?;
        let tag = tag.trim();
        ensure!(
            crate::updates::fork_version(tag).is_some(),
            "Invalid pfClash Core tag"
        );
        Ok(Some(tag.into()))
    }

    pub fn official_version(&self) -> Result<String> {
        let mut official = self.clone();
        if cfg!(target_os = "freebsd") {
            official.use_core("core")?;
        }
        let out = Command::new(&official.core).arg("-v").output()?;
        ensure!(out.status.success(), "Could not read Mihomo version");
        Ok(String::from_utf8(out.stdout)?
            .split_whitespace()
            .find(|s| s.starts_with('v'))
            .context("Invalid Mihomo version")?
            .to_string())
    }

    pub fn core_info(&self) -> Result<Value> {
        Ok(
            json!({"mode":self.mode, "core": self.official_version().ok(),
            "pf":self.fork_version().ok().flatten(), "supported":crate::updates::FORK_SUPPORTED}),
        )
    }

    pub fn select_core(&self, target: &str, state: &State, lan: &str) -> Result<()> {
        ensure!(
            !self.running()?,
            crate::tr(
                "Stop the service before switching cores",
                "切换内核前请停止服务"
            )
        );
        let mut next = self.clone();
        next.use_core(target)?;
        if target != "core" {
            ensure!(
                self.fork_version()?.is_some() && next.core.is_file(),
                crate::tr("Install pfClash Core first", "请先安装 pfClash Core")
            );
        }
        next.validate(state, state.active, Some(lan))?;
        atomic(Path::new(MODE), target.as_bytes())
    }

    fn native(&self, state: &State) -> bool {
        self.mode == "native" && state.settings.transparent
    }

    fn config(
        &self,
        state: &State,
        index: usize,
        token: &str,
        interfaces: Option<&str>,
    ) -> Result<Vec<u8>> {
        let raw = match interfaces {
            Some(arg) => state.runtime_config(index, token, arg)?,
            None => state.render(index, token)?,
        };
        if !self.native(state) {
            return Ok(raw);
        }
        ensure!(
            state.settings.network.clients.is_empty(),
            crate::tr(
                "Device policies require the Rust bridge. Switch back or remove the policies before enabling native PF.",
                "设备策略需要 Rust 转发。请切回 Rust 转发，或先移除设备策略再启用原生 PF。"
            )
        );
        let mut doc: Value = serde_json::from_slice(&raw)?;
        doc["redir-port"] = json!(crate::config::REDIRECT);
        Ok(serde_json::to_vec(&doc)?)
    }

    pub fn state(&self) -> Result<State> {
        if !self.state.try_exists()? {
            return Ok(State::default());
        }
        let s: State = serde_json::from_slice(&fs::read(&self.state)?).context(crate::tr(
            "Could not read the configuration",
            "读取配置失败",
        ))?;
        s.profile(s.active)?;
        s.settings.validate()?;
        Ok(s)
    }

    pub fn commit(&self, old: &State, next: &State, lan: &str, reload: bool) -> Result<()> {
        let data = serde_json::to_vec(next)?;
        ensure!(
            data.len() <= 8 * 1024 * 1024,
            crate::tr(
                "Total configuration size exceeds 8 MiB",
                "配置总大小超过 8 MiB"
            )
        );
        let running = reload && self.running()?;
        if running {
            self.stop()?;
        }
        let result =
            atomic(&self.state, &data).and_then(|_| if running { self.start(lan) } else { Ok(()) });
        if let Err(e) = result {
            atomic(&self.state, &serde_json::to_vec(old)?)?;
            if running {
                self.start(lan).with_context(|| {
                    format!(
                        "{} {e:#}",
                        crate::tr(
                            "Could not apply changes or restart the original service.",
                            "应用配置和恢复原服务均失败。"
                        )
                    )
                })?;
            }
            bail!(
                "{} {e:#}",
                crate::tr("Restored the previous configuration.", "已恢复原配置。")
            );
        }
        Ok(())
    }

    fn command(&self, doc: &[u8]) -> Result<Command> {
        self.command_in(doc, &self.cache, "input")
    }

    pub(crate) fn command_in(&self, doc: &[u8], dir: &Path, input_name: &str) -> Result<Command> {
        // Feed the config through an already-open descriptor. No secrets in argv or cache.
        let input = self.run.join(input_name);
        fs::write(&input, doc)?;
        let file = File::open(&input)?;
        fs::remove_file(input)?;
        let mut cmd = Command::new(&self.core);
        cmd.arg("-d")
            .arg(dir)
            .args(["-f", "-"])
            .current_dir(dir)
            .stdin(file)
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        #[cfg(target_os = "freebsd")]
        {
            use std::os::unix::process::CommandExt;
            // The dedicated account has no shell or access to /conf/pfclash.
            let user = unsafe { libc::getpwnam(c"pfclash".as_ptr()).as_ref() }.context(
                crate::tr("The pfclash user is missing", "缺少 pfclash 用户"),
            )?;
            ensure!(
                user.pw_uid != 0 && user.pw_gid != 0,
                crate::tr(
                    "The pfclash account must be unprivileged",
                    "pfclash 不能使用特权账号"
                )
            );
            for path in [self.cache.as_path(), dir] {
                if !path.try_exists()? {
                    fs::create_dir(path)?;
                    std::os::unix::fs::chown(path, Some(user.pw_uid), Some(user.pw_gid))?;
                }
            }
            cmd.env_clear()
                .env("HOME", dir)
                .env("PATH", "/usr/bin:/bin:/usr/local/bin")
                .uid(user.pw_uid)
                .gid(user.pw_gid);
        }
        Ok(cmd)
    }

    pub fn validate(&self, state: &State, index: usize, interfaces: Option<&str>) -> Result<()> {
        let doc = self.config(state, index, "test-only", interfaces)?;
        Self::check_config(self.command(&doc)?, 22)
    }

    pub(crate) fn check_config(mut command: Command, timeout: u64) -> Result<()> {
        let mut child = command.arg("-t").spawn()?;
        let output = child.stdout.take().unwrap();
        let collector = thread::spawn(move || {
            let mut bytes = vec![];
            let _ = output.take(65536).read_to_end(&mut bytes);
            bytes
        });
        let start = Instant::now();
        while child.try_wait()?.is_none() {
            if start.elapsed() > Duration::from_secs(timeout) {
                let _ = child.kill();
                let _ = child.wait();
                bail!(crate::tr(
                    "Validation timed out. Check rule downloads and network connectivity",
                    "校验超时，检查规则库下载或网络"
                ));
            }
            thread::sleep(Duration::from_millis(40));
        }
        let data = collector.join().unwrap_or_default();
        ensure!(
            child.wait()?.success(),
            "{} {}",
            crate::tr("Mihomo rejected the profile.", "内核拒绝该配置。"),
            String::from_utf8_lossy(&data)
        );
        Ok(())
    }

    pub fn lock(&self, name: &str) -> Result<File> {
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.run.join(name))?;
        Ok(lock)
    }
    pub fn running(&self) -> Result<bool> {
        match self.lock("worker.lock")?.try_lock() {
            Ok(()) => Ok(false),
            Err(fs::TryLockError::WouldBlock) => Ok(true),
            Err(e) => Err(e.into()),
        }
    }
    pub fn api(&self) -> Result<Api> {
        ensure!(
            self.running()? && self.run.join("ready").exists(),
            crate::tr("The service is stopped", "服务尚未启动")
        );
        Ok(Api::new(&fs::read_to_string(self.run.join("secret"))?))
    }
    pub fn logs(&self) -> String {
        format!(
            "{}{}",
            tail(&self.run.join("core.log"), 49152),
            tail(&self.run.join("worker.log"), 4096)
        )
    }
    pub fn start(&self, lan: &str) -> Result<()> {
        if self.running()? {
            ensure!(
                self.run.join("ready").exists(),
                crate::tr("The service is starting", "服务正在启动")
            );
            return Ok(());
        }
        for f in ["ready", "stop"] {
            let _ = fs::remove_file(self.run.join(f));
        }
        let mut cmd = Command::new(std::env::current_exe()?);
        cmd.args(["worker", lan])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(File::create(self.run.join("worker.log"))?);
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // SAFETY: setsid is async-signal-safe. Do not retain the PHP session's process group.
            unsafe {
                cmd.pre_exec(|| {
                    if libc::setsid() < 0 {
                        Err(std::io::Error::last_os_error())
                    } else {
                        Ok(())
                    }
                });
            }
        }
        let mut worker = cmd.spawn()?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(32) {
            if worker.try_wait()?.is_some() {
                bail!("{}", tail(&self.run.join("worker.log"), 2048))
            }
            if self.run.join("ready").exists() {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(80));
        }
        self.stop()?;
        bail!(crate::tr(
            "Startup timed out. Check the logs",
            "启动超时，请检查日志"
        ))
    }

    pub fn stop(&self) -> Result<()> {
        fs::write(self.run.join("stop"), b"stop")?;
        let start = Instant::now();
        while self.running()? {
            ensure!(
                start.elapsed() < Duration::from_secs(8),
                crate::tr("Timed out while stopping the service", "停止超时")
            );
            thread::sleep(Duration::from_millis(80));
        }
        #[cfg(target_os = "freebsd")]
        if self.run.join("redirect").exists() {
            crate::bridge::clear()?;
            fs::remove_file(self.run.join("redirect"))?;
        }
        Ok(())
    }

    pub fn worker(&self, lan: &str) -> Result<()> {
        let guard = self.lock("worker.lock")?;
        guard
            .try_lock()
            .context(crate::tr("Service already running", "已有服务在运行"))?;
        #[cfg(target_os = "freebsd")]
        unsafe {
            // The signal handler only sets a flag. PF cleanup runs in the supervisor.
            for sig in [libc::SIGINT, libc::SIGTERM, libc::SIGHUP] {
                libc::signal(sig, terminate as *const () as libc::sighandler_t);
            }
        }
        let state = self.state()?;
        let settings = &state.settings;
        #[cfg(not(target_os = "freebsd"))]
        ensure!(
            !settings.transparent,
            crate::tr(
                "Transparent routing requires FreeBSD PF",
                "透明分流需要 FreeBSD PF"
            )
        );
        let token: String = rand::thread_rng()
            .sample_iter(Alphanumeric)
            .take(48)
            .map(char::from)
            .collect();
        atomic(&self.run.join("secret"), token.as_bytes())?;
        let doc = self.config(&state, state.active, &token, Some(lan))?;
        let mut cmd = self.command(&doc)?;
        #[cfg(target_os = "freebsd")]
        if self.native(&state) {
            crate::bridge::prepare_native(&mut cmd)?;
        }
        let _ = TcpListener::bind(CONTROL).context(crate::tr(
            "Controller port 19090 is in use",
            "控制端口 19090 已占用",
        ))?;
        let addr = (Ipv4Addr::LOCALHOST, settings.port);
        let _ = TcpListener::bind(addr)
            .context(crate::tr("TCP proxy port is in use", "TCP 代理端口已占用"))?;
        let _ = UdpSocket::bind(addr)
            .context(crate::tr("UDP proxy port is in use", "UDP 代理端口已占用"))?;
        for port in settings.network.extra_ports() {
            let addr = (Ipv4Addr::LOCALHOST, port);
            let _ = TcpListener::bind(addr).with_context(|| format!("TCP port {port}"))?;
            let _ = UdpSocket::bind(addr).with_context(|| format!("UDP port {port}"))?;
        }
        let mut child = cmd
            .spawn()
            .context(crate::tr("Could not start Mihomo", "无法启动 Mihomo"))?;
        let output = child.stdout.take().unwrap();
        let path = self.run.join("core.log");
        thread::spawn(move || {
            let _ = log_stream(output, path);
        });
        let result = self.supervise(&mut child, lan, &state, &Api::new(&token));
        let _ = fs::remove_file(self.run.join("ready"));
        #[cfg(target_os = "freebsd")]
        if settings.transparent {
            match crate::bridge::clear() {
                Ok(()) => {
                    let _ = fs::remove_file(self.run.join("redirect"));
                }
                Err(e) => {
                    eprintln!("Failed to clear PF rules. Clear the pfclash anchor manually. {e}")
                }
            }
        }
        let _ = child.kill();
        let _ = child.wait();
        let _ = fs::remove_file(self.run.join("secret"));
        result
    }

    fn supervise(&self, child: &mut Child, lan: &str, state: &State, api: &Api) -> Result<()> {
        let settings = &state.settings;
        let stop = self.run.join("stop");
        let start = Instant::now();
        let version = loop {
            if stop.exists() || TERMINATING.load(Ordering::Relaxed) {
                return Ok(());
            }
            ensure!(
                child.try_wait()?.is_none(),
                crate::tr(
                    "Mihomo failed to start. Check the logs",
                    "内核启动失败，请查看运行日志"
                )
            );
            ensure!(
                start.elapsed() < Duration::from_secs(24),
                crate::tr(
                    "Mihomo startup timed out. Check the network and configuration",
                    "内核启动超时，请检查网络或配置"
                )
            );
            if std::iter::once(settings.port)
                .chain(self.native(state).then_some(crate::config::REDIRECT))
                .chain(settings.network.extra_ports())
                .all(|p| TcpStream::connect((Ipv4Addr::LOCALHOST, p)).is_ok())
                && let Ok(version) = api.get("/version")
            {
                break if self.mode == "core" {
                    version["version"].clone()
                } else {
                    json!(
                        self.fork_version()?
                            .context("Missing pfClash Core version")?
                    )
                };
            }
            thread::sleep(Duration::from_millis(100));
        };
        let ready = || -> Result<()> {
            let names = settings
                .network
                .selected(lan)
                .unwrap_or_default()
                .join(", ");
            let info = json!({"external":settings.network.outbound(lan)?,"version":version,"core_mode":self.mode,"native":self.native(state),"lan":names,"transparent":settings.transparent,
                "since":SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs()});
            atomic(&self.run.join("ready"), &serde_json::to_vec(&info)?)
        };
        let monitor = async {
            while !stop.exists() && !TERMINATING.load(Ordering::Relaxed) {
                ensure!(
                    child.try_wait()?.is_none(),
                    crate::tr("Mihomo exited unexpectedly", "内核意外退出")
                );
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            Ok(())
        };
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()?
            .block_on(async {
                #[cfg(target_os = "freebsd")]
                if settings.transparent {
                    fs::write(self.run.join("redirect"), b"active")?;
                    if self.native(state) {
                        crate::bridge::install_native(lan, settings)?;
                        ready()?;
                        return monitor.await;
                    }
                    return tokio::select! {
                        v=crate::bridge::run(lan,settings,ready)=>v,
                        v=monitor=>v,
                    };
                }
                ready()?;
                monitor.await
            })
    }

    pub fn status(&self, state: &State, lan: &str) -> Result<Value> {
        let names = state
            .settings
            .network
            .selected(lan)
            .unwrap_or_default()
            .join(", ");
        let mut result = json!({"running":self.running()?,"lan":names,"interfaces":crate::network::interfaces(lan),"external_interfaces":crate::network::external_interfaces(lan),"settings":state.settings,
            "active":state.active,"profiles":state.profiles.iter().map(|p|&p.name).collect::<Vec<_>>(),
            "upgrade":crate::updates::status(self),"manager":env!("CARGO_PKG_VERSION")});
        if let Ok(api) = self.api() {
            result["info"] = serde_json::from_slice(&fs::read(self.run.join("ready"))?)?;
            if let Ok(mut snapshot) = api.get("/connections") {
                result["traffic"] = json!({"up":snapshot["uploadTotal"],"down":snapshot["downloadTotal"],
                    "count":snapshot["connections"].as_array().map_or(0,Vec::len)});
                if let Some(conns) = snapshot["connections"].as_array_mut() {
                    conns.sort_unstable_by(|a, b| b["start"].as_str().cmp(&a["start"].as_str()));
                    conns.truncate(4);
                    result["connections"] = snapshot["connections"].take();
                }
            }
        }
        Ok(result)
    }
}
