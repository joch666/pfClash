use crate::config::CONTROL;
use anyhow::{Context, Result, ensure};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde_json::{Value, json};
use std::time::Duration;
use ureq::Agent;

pub struct Api {
    agent: Agent,
    auth: String,
}

impl Api {
    pub fn new(token: &str) -> Self {
        Self {
            agent: Agent::config_builder()
                .proxy(None)
                .max_redirects(0)
                .timeout_global(Some(Duration::from_secs(6)))
                .build()
                .into(),
            auth: format!("Bearer {token}"),
        }
    }

    pub fn get(&self, path: &str) -> Result<Value> {
        let mut res = self
            .agent
            .get(format!("http://{CONTROL}{path}"))
            .header("Authorization", &self.auth)
            .call()
            .context(crate::tr(
                "Cannot connect to the local Mihomo instance",
                "无法连接本机内核",
            ))?;
        ensure!(
            res.status().is_success(),
            crate::tr("Invalid response from Mihomo", "内核响应无效")
        );
        let bytes = res
            .body_mut()
            .with_config()
            .limit(16 * 1024 * 1024)
            .read_to_vec()?;
        Ok(serde_json::from_slice(&bytes)?)
    }

    pub fn providers(&self) -> Result<Value> {
        let data = self.get("/providers/proxies")?;
        let mut items = vec![];
        if let Some(providers) = data["providers"].as_object() {
            for (name, p) in providers {
                if p["vehicleType"]
                    .as_str()
                    .is_some_and(|v| v.eq_ignore_ascii_case("compatible"))
                {
                    continue;
                }
                items.push(json!({"name":name,"type":p["vehicleType"],"updated":p["updatedAt"],
                    "count":p["proxies"].as_array().map_or(0,Vec::len),"quota":p["subscriptionInfo"]}));
            }
        }
        Ok(Value::Array(items))
    }

    pub fn rule_providers(&self) -> Result<Value> {
        let data = self.get("/providers/rules")?;
        let mut items = vec![];
        if let Some(providers) = data["providers"].as_object() {
            for (name, p) in providers {
                items.push(
                    json!({"name":name,"type":p["vehicleType"],"updated":p["updatedAt"],
                  "count":p["ruleCount"],"behavior":p["behavior"],"format":p["format"]}),
                );
            }
        }
        Ok(Value::Array(items))
    }

    pub fn update_provider(&self, name: &str, rules: bool) -> Result<()> {
        let kind = if rules { "rules" } else { "proxies" };
        let name = segment(name)?;
        let r = self
            .agent
            .put(format!("http://{CONTROL}/providers/{kind}/{name}"))
            .header("Authorization", &self.auth)
            .config()
            .timeout_global(Some(Duration::from_secs(25)))
            .build()
            .send_empty()?;
        ensure!(
            r.status().is_success(),
            crate::tr("Provider refresh failed", "订阅更新失败")
        );
        Ok(())
    }

    pub fn mode(&self, mode: &str) -> Result<()> {
        let res = self
            .agent
            .patch(format!("http://{CONTROL}/configs"))
            .header("Authorization", &self.auth)
            .header("Content-Type", "application/json")
            .send(serde_json::to_vec(&json!({"mode":mode}))?.as_slice())?;
        ensure!(
            res.status().is_success(),
            crate::tr("Could not change proxy mode", "切换模式失败")
        );
        Ok(())
    }

    pub fn select(&self, group: &str, name: &str) -> Result<()> {
        let group = segment(group)?;
        let res = self
            .agent
            .put(format!("http://{CONTROL}/proxies/{group}"))
            .header("Authorization", &self.auth)
            .header("Content-Type", "application/json")
            .send(serde_json::to_string(&json!({"name":name}))?.as_bytes())
            .context(crate::tr(
                "Selection failed. Check the proxy and group",
                "切换失败，请检查节点和策略组",
            ))?;
        ensure!(
            res.status().is_success(),
            crate::tr("Selection failed", "切换失败")
        );
        Ok(())
    }

    pub fn groups(&self) -> Result<Value> {
        let mut data = self.get("/proxies")?;
        let nodes = data["proxies"]
            .as_object_mut()
            .context(crate::tr("Invalid proxy list", "节点列表格式错误"))?;
        // Provider-only nodes appear by name in groups but have their own API.
        if let Ok(all) = self.get("/providers/proxies")
            && let Some(providers) = all["providers"].as_object()
        {
            for (provider, item) in providers {
                if let Some(list) = item["proxies"].as_array() {
                    for node in list {
                        if let Some(name) = node["name"].as_str() {
                            nodes.entry(name).or_insert_with(|| json!({
                                "type":node["type"], "history":node["history"], "provider":provider
                            }));
                        }
                    }
                }
            }
        }
        Ok(data)
    }

    pub fn delay(&self, node: &str) -> Result<Value> {
        let name = segment(node)?;
        let groups = self.groups()?;
        let path = match groups["proxies"][node]["provider"].as_str() {
            Some(provider) => format!(
                "/providers/proxies/{}/{name}/healthcheck",
                segment(provider)?
            ),
            None => format!("/proxies/{name}/delay"),
        };
        self.get(&format!(
            "{path}?timeout=4000&url=https%3A%2F%2Fwww.gstatic.com%2Fgenerate_204"
        ))
        .context(crate::tr(
            "Latency test timed out or the proxy is unavailable",
            "延迟测试超时或节点不可用",
        ))
    }

    pub fn close(&self, id: &str) -> Result<()> {
        ensure!(
            id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'),
            crate::tr("Invalid connection ID", "连接编号无效")
        );
        self.agent
            .delete(format!("http://{CONTROL}/connections/{id}"))
            .header("Authorization", &self.auth)
            .call()?;
        Ok(())
    }
}

fn segment(text: &str) -> Result<String> {
    ensure!(
        !text.is_empty() && text.len() <= 512 && text != "." && text != "..",
        crate::tr("Invalid name", "无效名称")
    );
    Ok(utf8_percent_encode(text, NON_ALPHANUMERIC).to_string())
}
