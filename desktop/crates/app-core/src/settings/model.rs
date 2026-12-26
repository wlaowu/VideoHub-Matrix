use serde::{Deserialize, Serialize};

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    pub schema_version: u32,
    pub workspace_name: String,
    pub theme: Theme,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            workspace_name: "我的工作台".into(),
            theme: Theme::System,
        }
    }
}

impl Settings {
    pub fn validate(&self) -> Result<(), &'static str> {
        if self.schema_version != 1 {
            return Err("unsupported settings schema");
        }
        // ECMAScript trim also treats the byte-order mark as whitespace.
        let name = self
            .workspace_name
            .trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
        if name.is_empty()
            || name.chars().count() > 40
            || self.workspace_name.chars().any(char::is_control)
        {
            return Err("invalid workspace name");
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_contract_fixtures_agree_with_rust_validation() {
        let cases: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../tests/fixtures/settings.json"
        )))
        .unwrap();
        for case in cases.as_array().unwrap() {
            let valid = serde_json::from_value::<Settings>(case["value"].clone())
                .is_ok_and(|settings| settings.validate().is_ok());
            assert_eq!(valid, case["valid"].as_bool().unwrap(), "{case}");
        }
    }
}
