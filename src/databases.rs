//! Managed databases use fixed Mihomo sources. Download as the core user in
//! isolation, then parse again offline before replacing a live file.
use crate::{
    service::{Service, atomic},
    tr,
};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Serialize, Deserialize, Clone, PartialEq)]
#[serde(default, deny_unknown_fields)]
pub struct Preferences {
    pub use_dat: bool,
    pub automatic: bool,
    pub hours: u16,
    pub rule_hours: u16,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            use_dat: false,
            automatic: false,
            hours: 24,
            rule_hours: 0,
        }
    }
}

impl Preferences {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            (1..=720).contains(&self.hours) && self.rule_hours <= 720,
            tr(
                "Use 1–720 hours. Set rule updates to 0 to follow the profile.",
                "周期为 1–720 小时，规则更新设为 0 时沿用配置。"
            )
        );
        Ok(())
    }
    pub fn apply(&self, doc: &mut Value) {
        doc["geodata-mode"] = json!(self.use_dat);
        doc["geo-auto-update"] = json!(self.automatic);
        doc["geo-update-interval"] = json!(self.hours);
    }
}

struct Database {
    key: &'static str,
    file: &'static str,
    probe: &'static str,
}
const DBS: [Database; 4] = [
    Database {
        key: "mmdb",
        file: "geoip.metadb",
        probe: "GEOIP,CN,DIRECT",
    },
    Database {
        key: "geoip",
        file: "GeoIP.dat",
        probe: "GEOIP,CN,DIRECT",
    },
    Database {
        key: "geosite",
        file: "GeoSite.dat",
        probe: "GEOSITE,cn,DIRECT",
    },
    Database {
        key: "asn",
        file: "ASN.mmdb",
        probe: "IP-ASN,13335,DIRECT",
    },
];

fn database(key: &str) -> Result<&'static Database> {
    DBS.iter()
        .find(|db| db.key == key)
        .context(tr("Unknown database", "未知数据库"))
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
fn regular(path: &Path) -> bool {
    path.symlink_metadata()
        .is_ok_and(|m| m.is_file() && m.len() > 0)
}

impl Database {
    fn path(&self, cache: &Path) -> Result<PathBuf> {
        // Mihomo also recognizes old Country.mmdb and geoip.db installations.
        let mut found = None;
        if cache.try_exists()? {
            for item in fs::read_dir(cache)? {
                let entry = item?;
                let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if name.eq_ignore_ascii_case(self.file)
                    || (self.key == "mmdb" && matches!(name.as_str(), "country.mmdb" | "geoip.db"))
                {
                    ensure!(
                        entry.file_type()?.is_file() && found.is_none(),
                        tr(
                            "Duplicate or unsafe database path",
                            "数据库文件重名或路径不安全"
                        )
                    );
                    found = Some(entry.path());
                }
            }
        }
        Ok(found.unwrap_or_else(|| cache.join(self.file)))
    }
    fn backup(&self, svc: &Service) -> PathBuf {
        svc.cache.join(format!(".pfclash-{}.previous", self.key))
    }
    fn probe(&self, svc: &Service, stage: &Path, offline: bool) -> Result<()> {
        let mut doc = json!({"geodata-mode":self.key=="geoip","rules":[self.probe,"MATCH,DIRECT"],"ipv6":false});
        if offline {
            // Invalid files normally trigger a new network download. Reject them instead.
            doc["geox-url"] = json!({(self.key):"invalid://offline-check"});
        }
        let cmd = svc.command_in(&serde_json::to_vec(&doc)?, stage, "db-input")?;
        Service::check_config(cmd, if offline { 25 } else { 105 })?;
        ensure!(
            regular(&stage.join(self.file)),
            "Database missing after validation"
        );
        Ok(())
    }
    fn install(&self, svc: &Service, stage: &Path) -> Result<()> {
        let src = stage.join(self.file);
        ensure!(regular(&src), "Invalid database file");
        let dst = self.path(&svc.cache)?;
        if regular(&dst) {
            // Both directories are on the cache volume. A failed rename leaves the live file in place.
            let previous = stage.join("previous");
            fs::hard_link(&dst, &previous)?;
            fs::rename(previous, self.backup(svc))?;
        }
        fs::rename(src, dst)?;
        Ok(())
    }
    fn refresh(&self, svc: &Service) -> Result<()> {
        let stage = svc
            .cache
            .with_file_name(format!(".pfclash-{:032x}", rand::random::<u128>()));
        ensure!(!stage.try_exists()?, "Temporary directory exists");
        #[cfg(not(target_os = "freebsd"))]
        fs::create_dir(&stage)?;
        let result = (|| {
            self.probe(svc, &stage, false)?;
            self.probe(svc, &stage, true)?;
            self.install(svc, &stage)
        })();
        let _ = fs::remove_dir_all(stage);
        result
    }
}

#[derive(Serialize, Deserialize, Default)]
struct Job {
    started: u64,
    current: String,
    updated: Vec<String>,
    failed: Vec<String>,
}
impl Job {
    fn load(svc: &Service) -> Result<Self> {
        let path = svc.run.join("databases.json");
        if !path.try_exists()? {
            return Ok(Self::default());
        }
        Ok(serde_json::from_slice(&fs::read(path)?)?)
    }
    fn save(&self, svc: &Service) -> Result<()> {
        atomic(&svc.run.join("databases.json"), &serde_json::to_vec(self)?)
    }
    fn running(&self) -> bool {
        !self.current.is_empty() && now().saturating_sub(self.started) < 600
    }
}

pub fn ensure_idle(svc: &Service) -> Result<()> {
    ensure!(
        !Job::load(svc)?.running(),
        tr("Database update in progress", "策略库正在更新")
    );
    Ok(())
}

pub fn status(svc: &Service) -> Result<Value> {
    let job = Job::load(svc)?;
    let mut items = vec![];
    for db in &DBS {
        let path = db.path(&svc.cache)?;
        let meta = path.symlink_metadata().ok();
        let modified = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|v| v.as_secs());
        items.push(
            json!({"key":db.key,"file":path.file_name().and_then(|f|f.to_str()),"size":meta.map(|m|m.len()),
            "modified":modified,"backup":regular(&db.backup(svc))}),
        );
    }
    Ok(json!({"running":job.running(),"job":job,"files":items}))
}

pub fn start(svc: &Service, key: &str) -> Result<()> {
    if key != "all" {
        database(key)?;
    }
    ensure_idle(svc)?;
    let mut cmd = Command::new(std::env::current_exe()?);
    cmd.args(["refresh-data", key])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "freebsd")]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                if libc::setsid() < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    Job {
        started: now(),
        current: key.to_string(),
        ..Default::default()
    }
    .save(svc)?;
    if let Err(e) = cmd.spawn() {
        Job::default().save(svc)?;
        return Err(e.into());
    }
    Ok(())
}

pub fn worker(svc: &Service, key: &str) -> Result<()> {
    let lock = svc.lock("databases.lock")?;
    lock.try_lock()?;
    let mut job = Job {
        started: now(),
        ..Default::default()
    };
    for db in DBS.iter().filter(|db| key == "all" || db.key == key) {
        job.current = db.key.into();
        job.save(svc)?;
        match db.refresh(svc) {
            Ok(()) => job.updated.push(db.key.into()),
            Err(_) => job.failed.push(db.key.into()),
        }
    }
    job.current.clear();
    job.save(svc)
}

pub fn restore(svc: &Service, key: &str) -> Result<()> {
    ensure_idle(svc)?;
    let db = database(key)?;
    let src = db.backup(svc);
    ensure!(regular(&src), tr("No backup available", "没有可用备份"));
    fs::rename(src, db.path(&svc.cache)?)?;
    Job::default().save(svc)
}
