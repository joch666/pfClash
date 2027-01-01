use crate::tr;
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    net::Ipv4Addr,
};

pub const DNS_PORT: u16 = 1053;
const BASE: u16 = 19100;
#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(deny_unknown_fields)]
pub struct Client {
    pub ip: Ipv4Addr,
    pub policy: String,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default, deny_unknown_fields)]
pub struct Network {
    pub interfaces: Vec<String>,
    pub external: String,
    pub clients: Vec<Client>,
    pub dns: String,
    pub domestic: String,
    pub upstream: String,
    pub domains: Vec<String>,
}

impl Default for Network {
    fn default() -> Self {
        Self {
            interfaces: vec!["lan".into()],
            external: String::new(),
            clients: vec![],
            dns: "off".into(),
            domestic: "223.5.5.5".into(),
            upstream: "1.1.1.1".into(),
            domains: vec!["+.cn".into()],
        }
    }
}

fn valid_name(x: &str) -> bool {
    !x.is_empty()
        && x.len() <= 15
        && x.as_bytes()[0].is_ascii_alphabetic()
        && x.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        && !x.starts_with("lo")
        && x != "wan"
}

// Only pfSense supplies this map, as a separate argv value. Old LAN-only CLI calls still work.
pub fn interfaces(arg: &str) -> BTreeMap<String, String> {
    arg.split(';')
        .filter_map(|entry| {
            let (key, name) = entry.split_once('=').unwrap_or(("lan", entry));
            (valid_name(name) && logical(key)).then(|| (key.into(), name.into()))
        })
        .collect()
}
pub fn external_interfaces(arg: &str) -> BTreeMap<String, String> {
    arg.split(';')
        .filter_map(|entry| {
            let (key, device) = entry.strip_prefix("out:")?.split_once('=')?;
            ((key == "wan" || (key != "lan" && logical(key))) && valid_name(device))
                .then(|| (key.to_owned(), device.to_owned()))
        })
        .collect()
}

fn logical(key: &str) -> bool {
    key == "lan"
        || key
            .strip_prefix("opt")
            .is_some_and(|x| !x.is_empty() && x.len() <= 6 && x.bytes().all(|b| b.is_ascii_digit()))
}

fn valid_dns(s: &str) -> bool {
    if s.parse::<Ipv4Addr>().is_ok() {
        return true;
    }
    let Some(url) = s
        .strip_prefix("https://")
        .or_else(|| s.strip_prefix("tls://"))
    else {
        return false;
    };
    let host = url
        .split('/')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("");
    !host.is_empty()
        && s.len() <= 512
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
        && url
            .bytes()
            .all(|b| b.is_ascii_graphic() && !b"#@,\\\"".contains(&b))
}

impl Network {
    pub fn selected(&self, arg: &str) -> Result<Vec<String>> {
        let all = interfaces(arg);
        let mut selected = Vec::new();
        for key in &self.interfaces {
            let name = all.get(key).with_context(|| {
                format!(
                    "{} {key}",
                    tr("Unavailable LAN interface", "内网接口不可用")
                )
            })?;
            ensure!(!selected.contains(name), "Duplicate interface");
            selected.push(name.clone());
        }
        Ok(selected)
    }

    pub fn outbound(&self, arg: &str) -> Result<Option<String>> {
        if self.external.is_empty() {
            return Ok(None);
        }
        let name=external_interfaces(arg).remove(&self.external).context(tr(
           "Selected external interface is unavailable. Check assignments or select system routing.",
           "所选外网接口不可用，请检查接口分配或改用系统路由。"))?;
        let internal = interfaces(arg);
        ensure!(
            !self
                .interfaces
                .iter()
                .any(|key| internal.get(key) == Some(&name)),
            tr(
                "Internal and external devices must differ",
                "内网和外网不能使用同一设备"
            )
        );
        Ok(Some(name))
    }

    pub fn policies(&self) -> Vec<&str> {
        let mut names = Vec::new();
        for c in &self.clients {
            if !names.contains(&c.policy.as_str()) {
                names.push(c.policy.as_str());
            }
        }
        names
    }

    #[cfg(any(test, target_os = "freebsd"))]
    pub fn ports(&self) -> std::collections::HashMap<std::net::IpAddr, u16> {
        let names = self.policies();
        self.clients
            .iter()
            .map(|c| {
                (
                    std::net::IpAddr::V4(c.ip),
                    BASE + names.iter().position(|n| *n == c.policy).unwrap() as u16,
                )
            })
            .collect()
    }

    pub fn extra_ports(&self) -> Vec<u16> {
        let mut ports: Vec<_> = (BASE..BASE + self.policies().len() as u16).collect();
        if self.dns != "off" {
            ports.push(DNS_PORT);
        }
        ports
    }

    pub fn validate(&self, port: u16) -> Result<()> {
        ensure!(
            !self.interfaces.is_empty()
                && self.interfaces.len() <= 64
                && self.interfaces.iter().all(|k| logical(k))
                && self.interfaces.iter().collect::<HashSet<_>>().len() == self.interfaces.len(),
            tr(
                "Choose at least one valid LAN or OPT interface",
                "请选择有效的 LAN 或 OPT 接口"
            )
        );
        ensure!(
            self.external.is_empty()
                || ((self.external == "wan"
                    || (self.external != "lan" && logical(&self.external)))
                    && !self.interfaces.contains(&self.external)),
            tr(
                "Choose an external interface separate from the internal interfaces",
                "外网接口不能与内网接口相同"
            )
        );
        ensure!(
            matches!(self.dns.as_str(), "off" | "redir-host" | "fake-ip")
                && valid_dns(&self.domestic)
                && valid_dns(&self.upstream),
            tr(
                "Enter IPv4, https:// or tls:// DNS servers",
                "请使用 IPv4、https:// 或 tls:// DNS 地址"
            )
        );
        ensure!(
            self.domains.len() <= 128
                && self.domains.iter().all(|x| !x.is_empty()
                    && x.len() <= 253
                    && (x == "geosite:cn"
                        || x.bytes()
                            .all(|c| c.is_ascii_alphanumeric() || b".-+*_".contains(&c)))),
            tr(
                "Invalid domestic DNS domain pattern",
                "国内 DNS 域名格式无效"
            )
        );
        let mut ips = HashSet::new();
        ensure!(
            self.clients.len() <= 256
                && self.clients.iter().all(|c| !c.ip.is_unspecified()
                    && !c.ip.is_loopback()
                    && !c.ip.is_multicast()
                    && !c.ip.is_broadcast()
                    && ips.insert(c.ip)
                    && !c.policy.trim().is_empty()
                    && c.policy.len() <= 256
                    && !c.policy.chars().any(char::is_control)),
            tr(
                "Enter up to 256 unique client IPv4 addresses and their policies",
                "请填写不重复的设备 IPv4 和策略，最多 256 个"
            )
        );
        ensure!(
            self.policies().len() <= 32 && !self.extra_ports().contains(&port),
            tr(
                "Use at most 32 policies and avoid conflicts with DNS or policy ports",
                "最多 32 种策略，混合端口不能与 DNS 或策略端口冲突"
            )
        );
        Ok(())
    }

    pub fn apply(&self, doc: &mut Value, active: bool) -> Result<()> {
        if self.dns != "off" {
            let policy: BTreeMap<_, _> = self
                .domains
                .iter()
                .map(|x| (x, vec![&self.domestic]))
                .collect();
            doc["dns"] = json!({"enable":true,"listen":format!("127.0.0.1:{DNS_PORT}"),"ipv6":false,
               "enhanced-mode":self.dns,"fake-ip-range":"198.18.0.1/16","fake-ip-filter":["+.lan","+.local","+.home.arpa","time.*","ntp.*"],
               "nameserver":[self.upstream],"nameserver-policy":policy});
            doc["profile"]["store-fake-ip"] = json!(self.dns == "fake-ip");
        }
        if active && !self.clients.is_empty() {
            let mut listeners = vec![];
            for (i, name) in self.policies().iter().enumerate() {
                ensure!(
                    matches!(*name, "DIRECT" | "REJECT" | "GLOBAL")
                        || ["proxies", "proxy-groups"].iter().any(|k| doc[*k]
                            .as_array()
                            .is_some_and(|nodes| nodes.iter().any(|v| v["name"] == *name))),
                    "{} {name}",
                    tr(
                        "Missing client policy in this profile. Review device assignments.",
                        "配置缺少设备策略，请先检查设备分配。"
                    )
                );
                listeners.push(json!({"type":"socks","name":format!("pfclash-{i}"),"listen":"127.0.0.1","port":BASE+i as u16,"udp":true,"proxy":name}));
            }
            doc["listeners"] = Value::Array(listeners);
        }
        Ok(())
    }
}
