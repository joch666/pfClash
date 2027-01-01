use crate::{
    config::{Profile, State},
    tr,
};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::hash::{DefaultHasher, Hash, Hasher};

fn revision(profile: &Profile) -> String {
    // Optimistic concurrency only. The editor never needs to receive subscription secrets.
    let mut h = DefaultHasher::new();
    profile.name.hash(&mut h);
    profile.yaml.hash(&mut h);
    format!("{:016x}", h.finish())
}

pub fn read(state: &State, index: usize) -> Result<Value> {
    let profile = state.profile(index)?;
    let doc: Value = serde_json::from_slice(&state.render(index, "")?)?;
    let mut choices = vec!["DIRECT", "REJECT", "GLOBAL"];
    for key in ["proxy-groups", "proxies"] {
        if let Some(list) = doc[key].as_array() {
            choices.extend(list.iter().filter_map(|v| v["name"].as_str()));
        }
    }
    let rules = doc["rules"]
        .as_array()
        .context(tr("Invalid rule list", "规则列表格式无效"))?;
    ensure!(
        rules.iter().all(Value::is_string),
        tr("Edit complex rules in YAML", "复杂规则请在 YAML 中编辑")
    );
    Ok(json!({"revision":revision(profile),"choices":choices,"rules":rules}))
}

pub fn edit(state: &mut State, index: usize, expected: &str, rules: Vec<String>) -> Result<()> {
    let profile = state.profile(index)?;
    ensure!(
        revision(profile) == expected,
        tr(
            "Profile changed. Reload before editing.",
            "配置已改变，请重新载入后再编辑。"
        )
    );
    ensure!(
        !rules.is_empty()
            && rules
                .iter()
                .all(|r| !r.trim().is_empty() && !r.contains(['\r', '\n'])),
        tr(
            "Provide one nonempty rule per row",
            "每行须填写一条非空规则"
        )
    );
    let mut doc: serde_yaml::Value = serde_yaml::from_str(&profile.yaml)?;
    doc.apply_merge()?;
    // A proxy-only import has a generated selector. Keep it after its first explicit rule edit.
    if doc.get("rules").is_none() && doc.get("proxy-groups").is_none() {
        let rendered: Value = serde_json::from_slice(&state.render(index, "")?)?;
        doc["proxy-groups"] = serde_yaml::to_value(&rendered["proxy-groups"])?;
    }
    doc["rules"] = serde_yaml::to_value(rules)?;
    state.profiles[index].yaml = serde_yaml::to_string(&doc)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn edit_keeps_implicit_selector() {
        let mut s = State::default();
        s.profiles[0].yaml = "proxies: []".into();
        let before = read(&s, 0).unwrap();
        edit(
            &mut s,
            0,
            before["revision"].as_str().unwrap(),
            vec!["MATCH,Proxy".into()],
        )
        .unwrap();
        assert_eq!(read(&s, 0).unwrap()["choices"], before["choices"]);
    }
    #[test]
    fn edit_preserves_other_fields_and_detects_stale_writes() {
        let mut state = State::default();
        let data = read(&state, 0).unwrap();
        let rev = data["revision"].as_str().unwrap();
        edit(
            &mut state,
            0,
            rev,
            vec!["DOMAIN,example.org,REJECT".into(), "MATCH,Default".into()],
        )
        .unwrap();
        let updated = read(&state, 0).unwrap();
        assert_eq!(updated["rules"][0], "DOMAIN,example.org,REJECT");
        assert!(
            updated["choices"]
                .as_array()
                .unwrap()
                .contains(&json!("Default"))
        );
        assert!(edit(&mut state, 0, rev, vec!["MATCH,DIRECT".into()]).is_err());
    }
}
