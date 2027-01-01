use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::net::Ipv4Addr;

pub const CONTROL: &str = "127.0.0.1:19090";
pub const REDIRECT: u16 = 17893;
const DEFAULT: &str = "proxy-groups:\n  - name: Default\n    type: select\n    proxies: [DIRECT, REJECT]\nrules:\n  - MATCH,Default\n";

#[derive(Serialize, Deserialize, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    pub port: u16,
    pub mode: String,
    pub level: String,
    pub autostart: bool,
    pub transparent: bool,
    pub bypass: Vec<String>,
    #[serde(default)]
    pub network: crate::network::Network,
    #[serde(default)]
    pub databases: crate::databases::Preferences,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Profile {
    pub name: String,
    pub yaml: String,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct State {
    pub settings: Settings,
    pub active: usize,
    pub profiles: Vec<Profile>,
}

impl Default for State {
    fn default() -> Self {
        Self {
            settings: Settings {
                port: 7890,
                mode: "rule".into(),
                level: "info".into(),
                autostart: false,
                transparent: true,
                bypass: vec![],
                network: Default::default(),
                databases: Default::default(),
            },
            active: 0,
            profiles: vec![Profile {
                name: "Direct (default)".into(),
                yaml: DEFAULT.into(),
            }],
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.port >= 1024 && ![REDIRECT, 19090].contains(&self.port),
            crate::tr(
                "Mixed port must be between 1024 and 65535. Ports 17893 and 19090 are reserved",
                "混合端口应在 1024–65535 之间，且不能使用 17893 或 19090"
            )
        );
        ensure!(
            matches!(self.mode.as_str(), "rule" | "direct" | "global"),
            crate::tr("Invalid proxy mode", "代理模式无效")
        );
        ensure!(
            matches!(
                self.level.as_str(),
                "silent" | "error" | "warning" | "info" | "debug"
            ),
            crate::tr("Invalid log level", "日志级别无效")
        );
        ensure!(
            self.bypass.len() <= 128,
            crate::tr("You can add up to 128 networks", "最多添加 128 个网段")
        );
        for item in &self.bypass {
            let (ip, bits) = item.split_once('/').context(crate::tr(
                "Enter bypass networks in IPv4 CIDR notation",
                "绕过地址需使用 IPv4 CIDR 格式",
            ))?;
            let ip: Ipv4Addr = ip
                .parse()
                .context(crate::tr("Invalid bypass address", "绕过地址无效"))?;
            let bits: u32 = bits
                .parse()
                .context(crate::tr("Invalid network prefix", "网段掩码无效"))?;
            ensure!(
                (1..=32).contains(&bits)
                    && item == &format!("{ip}/{bits}")
                    && u32::from(ip).trailing_zeros() >= 32 - bits,
                crate::tr(
                    "Enter a valid IPv4 network such as 203.0.113.0/24",
                    "请填写规范的 IPv4 网络地址，如 203.0.113.0/24"
                )
            );
        }
        self.databases.validate()?;
        self.network.validate(self.port)
    }
}

impl State {
    pub fn profile(&self, index: usize) -> Result<&Profile> {
        self.profiles.get(index).context(crate::tr(
            "Profile not found. Refresh the page",
            "配置不存在，请刷新",
        ))
    }

    pub fn runtime_config(&self, index: usize, token: &str, assignments: &str) -> Result<Vec<u8>> {
        let raw = self.render(index, token)?;
        let Some(name) = self.settings.network.outbound(assignments)? else {
            return Ok(raw);
        };
        let mut doc: Value = serde_json::from_slice(&raw)?;
        doc["interface-name"] = json!(name);
        // Keep an imported adapter or provider from silently overriding the selected source.
        for key in ["proxies", "proxy-groups"] {
            if let Some(nodes) = doc[key].as_array_mut() {
                for node in nodes.iter_mut().filter_map(Value::as_object_mut) {
                    node.remove("interface-name");
                }
            }
        }
        if let Some(providers) = doc["proxy-providers"].as_object_mut() {
            for p in providers.values_mut() {
                if p.get("override").is_none() {
                    p["override"] = json!({});
                }
                let overrides = p["override"]
                    .as_object_mut()
                    .context("Invalid provider override")?;
                overrides.insert("interface-name".into(), json!(name));
            }
        }
        Ok(serde_json::to_vec(&doc)?)
    }

    pub fn render(&self, index: usize, token: &str) -> Result<Vec<u8>> {
        let profile = self.profile(index)?;
        ensure!(
            !profile.name.trim().is_empty()
                && profile.name.chars().count() <= 48
                && !profile.name.chars().any(char::is_control),
            crate::tr(
                "Profile names must be 1–48 characters long",
                "名称应为 1–48 个字符"
            )
        );
        ensure!(
            profile.yaml.len() <= 1024 * 1024,
            crate::tr(
                "Each profile must be 1 MiB or smaller",
                "单份配置不能超过 1 MiB"
            )
        );
        let settings = &self.settings;
        settings.validate()?;
        let mut raw: serde_yaml::Value = serde_yaml::from_str(&profile.yaml)
            .context(crate::tr("Invalid YAML syntax", "YAML 语法错误"))?;
        raw.apply_merge()?;
        let mut input = serde_json::to_value(raw)?;
        let fields = input.as_object_mut().context(crate::tr(
            "Import a Clash YAML profile",
            "请导入 Clash YAML 配置",
        ))?;
        ensure!(
            ["proxies", "proxy-providers", "rules", "proxy-groups"]
                .iter()
                .any(|key| fields.contains_key(*key)),
            crate::tr(
                "No proxies, groups or rules found",
                "未找到节点、策略组或规则"
            )
        );
        // Build a fresh document. Imported profiles never control local listeners or the management API.
        let mut doc = json!({
            "mixed-port": settings.port, "allow-lan": false, "bind-address":"127.0.0.1",
            "external-controller": CONTROL, "secret":token, "mode": settings.mode,
            "log-level": settings.level, "ipv6":false, "profile":{"store-selected":true},
            "sniffer":{"enable":true,"parse-pure-ip":true,"override-destination":false,
                "sniff":{"HTTP":{"ports":["80","8080"]},"TLS":{"ports":["443","8443"]},"QUIC":{"ports":["443"]}}}
        });
        for key in [
            "proxies",
            "proxy-groups",
            "proxy-providers",
            "rules",
            "sub-rules",
            "rule-providers",
            "hosts",
        ] {
            if let Some(value) = fields.remove(key) {
                doc[key] = value;
            }
        }
        for key in ["proxy-providers", "rule-providers"] {
            if let Some(providers) = doc.get_mut(key) {
                for provider in providers
                    .as_object_mut()
                    .context(crate::tr("Providers must be a mapping", "订阅列表应为映射"))?
                    .values_mut()
                {
                    let p = provider
                        .as_object_mut()
                        .context(crate::tr("Invalid provider entry", "订阅条目格式错误"))?;
                    match p.get("type").and_then(Value::as_str) {
                        Some("http") => {
                            ensure!(
                                p.get("url")
                                    .and_then(Value::as_str)
                                    .is_some_and(|u| u.starts_with("https://")),
                                crate::tr(
                                    "Remote providers must use HTTPS",
                                    "远程提供者必须使用 HTTPS"
                                )
                            );
                            // Let Mihomo use its URL-based cache key.
                            p.remove("path");
                            if key == "rule-providers" && settings.databases.rule_hours > 0 {
                                p.insert(
                                    "interval".into(),
                                    json!(u32::from(settings.databases.rule_hours) * 3600),
                                );
                            }
                        }
                        Some("inline") => (),
                        _ => bail!(crate::tr(
                            "Only HTTPS and inline providers are supported",
                            "仅支持 HTTPS 和 inline 提供者"
                        )),
                    }
                }
            }
        }
        if doc.get("rules").is_none() {
            if doc.get("proxy-groups").is_none() {
                doc["proxy-groups"] = json!([{"name":"Proxy","type":"select","include-all":true}]);
            }
            let name = doc["proxy-groups"][0]["name"]
                .as_str()
                .context(crate::tr("No usable proxy group found", "缺少可用策略组"))?;
            doc["rules"] = json!([format!("MATCH,{name}")]);
        }
        settings.databases.apply(&mut doc);
        settings.network.apply(&mut doc, index == self.active)?;
        Ok(serde_json::to_vec(&doc)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn version_one_state_and_device_policies() {
        let mut original = json!(State::default());
        original["settings"]
            .as_object_mut()
            .unwrap()
            .remove("network");
        original["settings"]
            .as_object_mut()
            .unwrap()
            .remove("databases");
        let mut s: State = serde_json::from_value(original).unwrap();
        assert_eq!(s.settings.databases.hours, 24);
        assert_eq!(s.settings.network, crate::network::Network::default());
        let n = &mut s.settings.network;
        n.dns = "fake-ip".into();
        n.clients=serde_json::from_value(json!([
            {"ip":"10.0.0.1","policy":"DIRECT"},{"ip":"10.0.0.2","policy":"DIRECT"},{"ip":"10.0.0.3","policy":"Default"}
        ])).unwrap();
        let ports = n.ports();
        assert_eq!(
            ports[&"10.0.0.1".parse::<std::net::IpAddr>().unwrap()],
            19100
        );
        assert_eq!(
            ports[&"10.0.0.3".parse::<std::net::IpAddr>().unwrap()],
            19101
        );
        assert!(n.validate(19101).is_err() && n.validate(1053).is_err());
        let doc: Value = serde_json::from_slice(&s.render(0, "").unwrap()).unwrap();
        assert_eq!(doc["listeners"].as_array().unwrap().len(), 2);
        assert_eq!(doc["listeners"][1]["proxy"], "Default");
        assert_eq!(doc["dns"]["nameserver-policy"]["+.cn"][0], "223.5.5.5");
        s.settings.network.clients[0].policy = "missing".into();
        assert!(s.render(0, "").is_err());
        s.settings.network.clients[1].ip = s.settings.network.clients[0].ip;
        assert!(s.settings.validate().is_err());
    }
    #[test]
    fn assigned_egress_is_distinct_and_rendered_from_trusted_map() {
        let mut s = State::default();
        let map = "lan=igb1;opt2=igb1.20;out:opt2=igb1.20;out:wan=igb0";
        assert!(!crate::network::interfaces(map).contains_key("wan"));
        s.settings.network.external = "wan".into();
        s.profiles[0].yaml.push_str("proxies: [{name: node, interface-name: igb7}]\nproxy-providers: {feed: {type: inline, payload: []}}\n");
        let doc: Value = serde_json::from_slice(&s.runtime_config(0, "", map).unwrap()).unwrap();
        assert_eq!(doc["interface-name"], "igb0");
        assert!(doc["proxies"][0].get("interface-name").is_none());
        assert_eq!(
            doc["proxy-providers"]["feed"]["override"]["interface-name"],
            "igb0"
        );
        for bad in [
            "lan=igb1",
            "lan=igb1;out:wan=igb1",
            "lan=igb1;out:wan=lo0",
            "out:wan=x\npass",
        ] {
            assert!(s.runtime_config(0, "", bad).is_err());
        }
        s.settings.network.external = "opt2".into();
        s.settings.network.interfaces.push("opt2".into());
        assert!(s.settings.validate().is_err());
    }

    #[test]
    fn schedules_preserve_profile_or_override_http_only() {
        let mut s = State::default();
        s.profiles[0].yaml.push_str("rule-providers:\n  remote: {type: http, url: 'https://example.org/rules', interval: 4567}\n  local: {type: inline, payload: []}\n");
        let first: Value = serde_json::from_slice(&s.render(0, "").unwrap()).unwrap();
        assert_eq!(first["rule-providers"]["remote"]["interval"], 4567);
        assert_eq!(first["geo-auto-update"], false);
        s.settings.databases.rule_hours = 12;
        s.settings.databases.automatic = true;
        s.settings.databases.use_dat = true;
        let doc: Value = serde_json::from_slice(&s.render(0, "").unwrap()).unwrap();
        assert_eq!(doc["rule-providers"]["remote"]["interval"], 43200);
        assert!(doc["rule-providers"]["local"].get("interval").is_none());
        assert_eq!(doc["geo-auto-update"], true);
        assert_eq!(doc["geodata-mode"], true);
        s.settings.databases.hours = 0;
        assert!(s.settings.validate().is_err());
    }

    #[test]
    fn safe_defaults_and_overrides() {
        let mut s = State::default();
        assert!(s.settings.transparent && !s.settings.autostart);
        s.profiles[0].yaml.push_str("allow-lan: true\nexternal-controller: 0.0.0.0:9000\ntun: {enable: true}\nlisteners: [{}]\nsecret: leak\n");
        let v: Value = serde_json::from_slice(&s.render(0, "private").unwrap()).unwrap();
        assert_eq!(v["allow-lan"], false);
        assert_eq!(v["secret"], "private");
        assert_eq!(v["external-controller"], CONTROL);
        assert!(v.get("tun").is_none() && v.get("listeners").is_none());
    }
    #[test]
    fn reject_invalid_port_cidr_and_profiles() {
        let mut s = State::default();
        for bad in [
            "0.0.0.0/0",
            "1.2.3.4/24",
            "1.1.1.1/32\npass",
            "1.2.3.4/33",
            "10.0.0.0/+8",
        ] {
            s.settings.bypass = vec![bad.into()];
            assert!(s.settings.validate().is_err());
        }
        s.settings.bypass = vec!["10.0.0.0/8".into(), "1.1.1.1/32".into()];
        assert!(s.settings.validate().is_ok());
        for yaml in [
            "not yaml",
            "rules: [",
            "proxy-providers: {x: {type: file, path: /etc/passwd}}",
        ] {
            s.profiles[0].yaml = yaml.into();
            assert!(s.render(0, "").is_err());
        }
        s.settings.port = 19090;
        assert!(s.settings.validate().is_err());
    }
}
