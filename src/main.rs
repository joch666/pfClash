mod api;
#[cfg(any(test, target_os = "freebsd"))]
#[cfg_attr(not(target_os = "freebsd"), allow(dead_code, unused_imports))]
mod bridge;
mod config;
mod databases;
mod network;
mod rules;
mod service;
mod updates;

use anyhow::{Result, bail, ensure};
use config::{Profile, Settings};
use serde::Deserialize;
use serde_json::{Value, json};
use service::Service;
use std::io::Read;

// PHP launches one process per request. CLI commands and worker logs default to English.
fn tr(en: &'static str, zh: &'static str) -> &'static str {
    static CHINESE: std::sync::LazyLock<bool> =
        std::sync::LazyLock::new(|| std::env::args_os().nth(3).is_some_and(|arg| arg == "zh-CN"));
    if *CHINESE { zh } else { en }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
enum Request {
    Status,
    Start,
    Stop,
    Restart,
    Logs,
    Groups,
    Connections,
    Rules,
    Providers,
    CoreInfo,
    SelectCore {
        target: String,
    },
    Databases,
    RuleProviders,
    UpdateRuleProvider {
        name: String,
    },
    RefreshDatabase {
        database: String,
    },
    RestoreDatabase {
        database: String,
    },
    CheckUpdate {
        component: String,
    },
    InstallUpdate {
        component: String,
        tag: String,
        sha256: String,
    },
    UpdateProvider {
        name: String,
    },
    RuleBook {
        index: usize,
    },
    SaveRules {
        index: usize,
        revision: String,
        rules: Vec<String>,
    },
    Select {
        group: String,
        name: String,
    },
    Delay {
        node: String,
    },
    Close {
        id: String,
    },
    Settings {
        settings: Settings,
    },
    Profile {
        index: usize,
    },
    Save {
        index: Option<usize>,
        profile: Profile,
        activate: bool,
    },
    Delete {
        index: usize,
    },
    Activate {
        index: usize,
    },
}

fn dispatch(svc: &Service, lan: &str, request: Request) -> Result<Value> {
    use Request::*;
    let _guard = match request {
        Status
        | Logs
        | Groups
        | Connections
        | Rules
        | RuleBook { .. }
        | CoreInfo
        | CheckUpdate { .. }
        | Databases
        | RuleProviders
        | Providers
        | Profile { .. }
        | Delay { .. } => None,
        _ => {
            let lock = svc.lock("action.lock")?;
            ensure!(
                lock.try_lock().is_ok(),
                tr(
                    "Another operation is in progress. Try again shortly",
                    "另一项操作正在进行，请稍后重试"
                )
            );
            Some(lock)
        }
    };
    if let Stop = request {
        svc.stop()?;
        return Ok(json!({}));
    }
    if _guard.is_some() {
        ensure!(!updates::busy(svc), tr("Update in progress", "正在升级"));
    }
    let state = svc.state()?;
    let mut next = state.clone();
    match request {
        Status => return svc.status(&state, lan),
        Logs => return Ok(json!({"log":svc.logs()})),
        Profile { index } => return Ok(serde_json::to_value(state.profile(index)?)?),
        Groups => return svc.api()?.groups(),
        Connections => return svc.api()?.get("/connections"),
        Rules => return svc.api()?.get("/rules"),
        Providers => return svc.api()?.providers(),
        CoreInfo => return svc.core_info(),
        SelectCore { target } => {
            databases::ensure_idle(svc)?;
            svc.select_core(&target, &state, lan)?;
        }
        CheckUpdate { component } => return updates::available(svc, &component),
        InstallUpdate {
            component,
            tag,
            sha256,
        } => {
            databases::ensure_idle(svc)?;
            updates::install(svc, &component, &tag, &sha256)?;
        }
        UpdateProvider { name } => svc.api()?.update_provider(&name, false)?,
        RuleProviders => return svc.api()?.rule_providers(),
        UpdateRuleProvider { name } => svc.api()?.update_provider(&name, true)?,
        Databases => return databases::status(svc),
        RefreshDatabase { database } => databases::start(svc, &database)?,
        RestoreDatabase { database } => databases::restore(svc, &database)?,
        RuleBook { index } => return rules::read(&state, index),
        SaveRules {
            index,
            revision,
            rules,
        } => {
            rules::edit(&mut next, index, &revision, rules)?;
            svc.validate(&next, index, Some(lan))?;
            svc.commit(&state, &next, lan, index == state.active)?;
        }
        Delay { node } => return svc.api()?.delay(&node),
        Select { group, name } => svc.api()?.select(&group, &name)?,
        Close { id } => svc.api()?.close(&id)?,
        Start => svc.start(lan)?,
        Stop => unreachable!(),
        Restart => {
            svc.stop()?;
            svc.start(lan)?;
        }
        Settings { settings } => {
            settings.validate()?;
            let reload = next.settings.port != settings.port
                || next.settings.level != settings.level
                || next.settings.transparent != settings.transparent
                || next.settings.bypass != settings.bypass
                || next.settings.network != settings.network
                || next.settings.databases != settings.databases;
            if settings.transparent && reload {
                settings.network.selected(lan)?;
            }
            next.settings = settings;
            if reload {
                svc.validate(&next, next.active, Some(lan))?;
            }
            if !reload && next.settings.mode != state.settings.mode && svc.running()? {
                let api = svc.api()?;
                api.mode(&next.settings.mode)?;
                if let Err(e) = svc.commit(&state, &next, lan, false) {
                    api.mode(&state.settings.mode)?;
                    return Err(e);
                }
            } else {
                svc.commit(&state, &next, lan, reload)?;
            }
        }
        Save {
            index,
            profile,
            activate,
        } => {
            let i = if let Some(i) = index {
                state.profile(i)?;
                next.profiles[i] = profile;
                i
            } else {
                ensure!(
                    next.profiles.len() < 24,
                    tr("You can save up to 24 profiles", "最多保存 24 个配置")
                );
                next.profiles.push(profile);
                next.profiles.len() - 1
            };
            if activate {
                next.active = i;
            }
            svc.validate(&next, i, Some(lan))?;
            svc.commit(&state, &next, lan, next.active == i)?;
        }
        Activate { index } => {
            next.active = index;
            svc.validate(&next, index, Some(lan))?;
            svc.commit(&state, &next, lan, true)?;
        }
        Delete { index } => {
            ensure!(
                index != state.active,
                tr("Cannot delete the active profile", "不能删除当前配置")
            );
            state.profile(index)?;
            next.profiles.remove(index);
            if index < next.active {
                next.active -= 1;
            }
            svc.commit(&state, &next, lan, false)?;
        }
    }
    Ok(json!({}))
}

fn run() -> Result<Value> {
    #[cfg(unix)]
    unsafe {
        libc::umask(0o077);
    }
    let args: Vec<_> = std::env::args().collect();
    let command = args.get(1).map(String::as_str).unwrap_or("");
    let lan = args.get(2).map(String::as_str).unwrap_or("");
    let svc = Service::open()?;
    let request = match command {
        "refresh-data" => {
            #[cfg(target_os = "freebsd")]
            unsafe {
                libc::closefrom(3);
            }
            databases::worker(&svc, lan)?;
            return Ok(Value::Null);
        }
        "worker" => {
            #[cfg(target_os = "freebsd")]
            // The daemon must not retain any of the originating PHP-FPM sockets.
            unsafe {
                libc::closefrom(3);
            }
            svc.worker(lan)?;
            return Ok(Value::Null);
        }
        "boot" => {
            if !svc.state()?.settings.autostart {
                return Ok(Value::Null);
            }
            Request::Start
        }
        "validate" | "validate-core" => {
            let state = svc.state()?;
            let mut svc = svc;
            if command == "validate-core" {
                svc.use_core(lan)?;
            }
            svc.validate(&state, state.active, None)?;
            return Ok(Value::Null);
        }
        "start" => Request::Start,
        "restart" => Request::Restart,
        "stop" => Request::Stop,
        "status" => Request::Status,
        "request" => {
            let mut buf = Vec::new();
            std::io::stdin()
                .take(2 * 1024 * 1024 + 1)
                .read_to_end(&mut buf)?;
            ensure!(
                buf.len() <= 2 * 1024 * 1024,
                tr("Request too large", "请求过大")
            );
            serde_json::from_slice(&buf)?
        }
        _ => bail!("pfclash start|stop|restart|boot|status|request [LAN interface]"),
    };
    dispatch(&svc, lan, request)
}

fn main() {
    match run() {
        Ok(v) => println!("{}", json!({"ok":true,"data":v})),
        Err(e) => {
            if std::env::args().nth(1).as_deref() == Some("worker") {
                eprintln!("{e:#}");
            }
            println!("{}", json!({"ok":false,"error":format!("{e:#}")}));
            std::process::exit(1);
        }
    }
}
