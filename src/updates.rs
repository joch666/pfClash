//! Only allowlisted, architecture-specific release assets can be installed. Recheck the
//! release and its digest on confirmation. Never take a download URL from the client.
use crate::{service::Service, tr};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::Read,
    process::{Command, Stdio},
    time::Duration,
};

fn version(tag: &str) -> Option<[u32; 3]> {
    let mut parts = tag.strip_prefix('v')?.split('.');
    let mut v = [0; 3];
    for n in &mut v {
        let s = parts.next()?;
        *n = s.parse().ok()?;
        if n.to_string() != s {
            return None;
        }
    }
    parts.next().is_none().then_some(v)
}

pub const FORK_SUPPORTED: bool = cfg!(all(target_os = "freebsd", target_arch = "x86_64"));

pub fn fork_version(tag: &str) -> Option<([u32; 3], u32)> {
    let (base, alpha) = tag.strip_prefix("pf-")?.split_once("-alpha.")?;
    let n = alpha.parse::<u32>().ok()?;
    if n == 0 || n.to_string() != alpha {
        return None;
    }
    Some((version(&format!("v{base}"))?, n))
}

fn asset(component: &str, arch: &str, tag: &str) -> String {
    match component {
        "pf" => format!("pfclash-core-{}-freebsd-{arch}.tar.gz", &tag[3..]),
        "app" => format!("pfclash-{}-{arch}.tar.gz", &tag[1..]),
        _ if arch == "amd64" => format!("mihomo-freebsd-amd64-v1-{tag}.gz"),
        _ => format!("mihomo-freebsd-arm64-{tag}.gz"),
    }
}

fn candidate(list: &[Value], component: &str, arch: &str, current: &str) -> Result<Value> {
    let parse = |tag: &str| {
        if component == "pf" {
            fork_version(tag)
        } else {
            version(tag).map(|v| (v, 0))
        }
    };
    let current_v = if component == "pf" && current.is_empty() {
        ([0; 3], 0)
    } else {
        parse(current).context("Unknown installed version")?
    };
    let mut selected = None;
    for release in list {
        let tag = release["tag_name"].as_str().unwrap_or("");
        let Some(v) = parse(tag) else { continue };
        if release["draft"] != false
            || (component == "core" && release["prerelease"] != false)
            || (component == "pf" && (arch != "amd64" || release["prerelease"] != true))
            || v <= current_v
        {
            continue;
        }
        if selected.as_ref().is_some_and(|(prev, _)| *prev >= v) {
            continue;
        }
        let filename = asset(component, arch, tag);
        let Some(item) = release["assets"].as_array().and_then(|items| {
            items
                .iter()
                .find(|a| a["name"] == filename && a["state"] == "uploaded")
        }) else {
            continue;
        };
        let Some(hash) = item["digest"]
            .as_str()
            .and_then(|s| s.strip_prefix("sha256:"))
        else {
            continue;
        };
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        selected = Some((
            v,
            json!({"tag":tag,"file":filename,"sha256":hash,"preview":release["prerelease"]==true}),
        ));
    }
    Ok(json!({"current":current,"update":selected.map(|(_,data)|data)}))
}

fn repo(component: &str) -> Result<&'static str> {
    match component {
        "app" => Ok("joch666/pfClash"),
        "core" => Ok("MetaCubeX/mihomo"),
        "pf" => Ok("joch666/pfClash-core"),
        _ => anyhow::bail!("Unsupported component"),
    }
}

pub fn available(svc: &Service, component: &str) -> Result<Value> {
    let repository = repo(component)?;
    let current = match component {
        "app" => format!("v{}", env!("CARGO_PKG_VERSION")),
        "pf" => {
            ensure!(
                FORK_SUPPORTED,
                tr(
                    "pfClash Core requires FreeBSD amd64",
                    "自有内核仅支持 FreeBSD amd64"
                )
            );
            svc.fork_version()?.unwrap_or_default()
        }
        _ => svc.official_version()?,
    };
    ensure!(
        cfg!(target_os = "freebsd"),
        tr("Online updates require FreeBSD", "在线升级需要 FreeBSD")
    );
    let endpoint = if component != "core" {
        "releases?per_page=10"
    } else {
        "releases/latest"
    };
    let mut child = Command::new("/usr/bin/fetch")
        .args([
            "-T",
            "12",
            "-qo",
            "-",
            &format!("https://api.github.com/repos/{repository}/{endpoint}"),
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let mut buf = vec![];
    let result = child
        .stdout
        .take()
        .unwrap()
        .take(8 * 1024 * 1024)
        .read_to_end(&mut buf);
    result?;
    ensure!(
        child.wait()?.success(),
        tr("GitHub release check failed", "无法获取 GitHub 版本信息")
    );
    let body: Value = serde_json::from_slice(&buf)?;
    let list = if component != "core" {
        body.as_array().context("Expected releases")?.as_slice()
    } else {
        std::slice::from_ref(&body)
    };
    let arch = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "amd64"
    };
    candidate(list, component, arch, &current)
}

pub fn busy(svc: &Service) -> bool {
    svc.run
        .join("upgrade.running")
        .metadata()
        .and_then(|m| m.modified())
        .is_ok_and(|t| t.elapsed().unwrap_or_default() < Duration::from_secs(1800))
}

pub fn status(svc: &Service) -> Value {
    let result = fs::read_to_string(svc.run.join("upgrade.result")).unwrap_or_default();
    json!({"running":busy(svc),"result":result.trim()})
}

pub fn install(svc: &Service, component: &str, tag: &str, sha256: &str) -> Result<()> {
    ensure!(
        !svc.running()?,
        tr("Stop the service before installing", "安装升级前请停止服务")
    );
    let release = available(svc, component)?;
    let selected = &release["update"];
    ensure!(
        selected["tag"] == tag && selected["sha256"] == sha256,
        tr(
            "Release changed. Check for updates again.",
            "版本信息已改变，请重新检查更新。"
        )
    );
    let url = format!(
        "https://github.com/{}/releases/download/{tag}/{}",
        repo(component)?,
        selected["file"].as_str().context("Missing asset")?
    );
    let script = svc.run.join("upgrade.sh");
    fs::write(&script, include_str!("../pfsense/upgrade.sh"))?;
    fs::write(svc.run.join("upgrade.result"), "")?;
    let mut cmd = Command::new("/bin/sh");
    cmd.arg(script)
        .args([component, &url, sha256, tag])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "freebsd")]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            cmd.pre_exec(|| {
                libc::closefrom(3);
                if libc::setsid() < 0 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    let marker = svc.run.join("upgrade.running");
    fs::write(&marker, component)?;
    if let Err(err) = cmd.spawn() {
        fs::remove_file(&marker)?;
        return Err(err.into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fork_has_its_own_tags_architecture_and_release_order() {
        let release = |n: &str| {
            json!({
                "tag_name":format!("pf-1.19.36-alpha.{n}"), "draft":false,"prerelease":true,
                "assets":[{"name":format!("pfclash-core-1.19.36-alpha.{n}-freebsd-amd64.tar.gz"),"state":"uploaded",
                           "digest":format!("sha256:{}", "d".repeat(64))}]
            })
        };
        let list = [
            release("2"),
            release("10"),
            release("01"),
            release("2/../"),
            release("10.0"),
        ];
        let get =
            |arch: &str, old: &str| candidate(&list, "pf", arch, old).unwrap()["update"].clone();
        assert_eq!(get("amd64", "")["tag"], "pf-1.19.36-alpha.10");
        assert!(get("arm64", "").is_null());
        assert!(get("amd64", "pf-1.19.36-alpha.10").is_null());
        assert!(candidate(&list, "core", "amd64", "v1.19.35").unwrap()["update"].is_null());
        assert!(fork_version("pf-1.19.36-alpha.0").is_none());
        assert_eq!(repo("pf").unwrap(), "joch666/pfClash-core");
    }

    #[test]
    fn stable_core_must_match_the_target_and_be_newer() {
        let digest = format!("sha256:{}", "b".repeat(64));
        let mut release = json!({"tag_name":"v1.19.36","draft":false,"prerelease":false,"assets":[
            {"name":"mihomo-freebsd-amd64-v3-v1.19.36.gz","state":"uploaded","digest":digest},
            {"name":"mihomo-freebsd-amd64-v1-v1.19.36.gz","state":"uploaded","digest":digest},
            {"name":"mihomo-freebsd-arm64-v1.19.36.gz","state":"uploaded","digest":digest}
        ]});
        let get = |r: &Value, arch: &str, current: &str| {
            candidate(std::slice::from_ref(r), "core", arch, current).unwrap()["update"].clone()
        };
        assert_eq!(
            get(&release, "amd64", "v1.19.35")["file"],
            release["assets"][1]["name"]
        );
        assert_eq!(
            get(&release, "arm64", "v1.19.35")["file"],
            release["assets"][2]["name"]
        );
        assert!(get(&release, "amd64", "v1.19.36").is_null());
        release["prerelease"] = json!(true);
        assert!(get(&release, "amd64", "v1.19.35").is_null());
        release["prerelease"] = json!(false);
        release["assets"][1]["digest"] = Value::Null;
        assert!(get(&release, "amd64", "v1.19.35").is_null());
    }

    #[test]
    fn version_allowlist_and_verified_assets() {
        for tag in [
            "vx",
            "v2.0.0-rc1",
            "v1.2",
            "v+1.2.3",
            "v1.2.3/../../",
            "v1.2.4.5",
        ] {
            assert!(version(tag).is_none())
        }
        let mut release = json!({"tag_name":"v0.10.0","draft":false,"prerelease":true,"assets":[{"name":"pfclash-0.10.0-amd64.tar.gz","state":"uploaded","digest":format!("sha256:{}","a".repeat(64))}]});
        let get = |r: Value, arch: &str, old: &str| {
            candidate(&[r], "app", arch, old).unwrap()["update"].clone()
        };
        assert_eq!(get(release.clone(), "amd64", "v0.2.0")["tag"], "v0.10.0");
        assert!(get(release.clone(), "arm64", "v0.2.0").is_null());
        assert!(get(release.clone(), "amd64", "v0.11.0").is_null());
        release["assets"][0]["digest"] = json!("sha256:abc");
        assert!(get(release, "amd64", "v0.2.0").is_null());
        assert!(repo("unknown").is_err());
    }
}
