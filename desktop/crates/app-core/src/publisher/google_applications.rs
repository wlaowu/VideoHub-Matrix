use super::{Error, GoogleClient, Owner, Result};
use serde::Serialize;

mod legacy;
pub(super) use legacy::LegacyGoogleLibrary;

#[derive(Debug, Clone, Serialize)]
pub struct GoogleApplication {
    pub client_id: String,
    pub label: String,
    pub updated_at: f64,
}

pub fn validate_google_client(id: &str, secret: &str) -> Result<GoogleClient> {
    let id = id.trim();
    let secret = secret.trim();
    let valid_id = id
        .strip_suffix(".apps.googleusercontent.com")
        .is_some_and(|prefix| {
            (1..=240).contains(&prefix.len())
                && prefix
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        });
    if !valid_id
        || !(8..=512).contains(&secret.len())
        || !secret
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
    {
        return Err(Error::business(
            "google_configuration_invalid",
            "请填写完整的 Google 桌面应用 ID 和密钥，不能使用掩码或用户令牌。",
        ));
    }
    Ok(GoogleClient {
        client_id: id.into(),
        client_secret: secret.into(),
    })
}

pub fn google_application_entropy(id: &str, owner: Option<&Owner>) -> Vec<u8> {
    // Original DPAPI uses Python default separators and ensure_ascii, unlike profile hashes.
    let owner = owner.map_or(serde_json::Value::Null, |value| serde_json::json!(value));
    format!(
        "VideoPublisher.GoogleApplication.v1|{id}|{}",
        crate::legacy_json::python_json(&owner, false)
    )
    .into_bytes()
}

pub(super) fn parse_client(bytes: &[u8]) -> Result<GoogleClient> {
    if bytes.len() > 32768 {
        return Err(Error::business(
            "google_configuration_large",
            "配置文件不能超过 32 KB。",
        ));
    }
    let invalid = || {
        Error::business(
            "google_configuration_invalid",
            "请选择 Google Cloud 的桌面应用 JSON；网页应用或用户授权文件不可用。",
        )
    };
    let body: serde_json::Value =
        serde_json::from_slice(bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes))
            .map_err(|_| invalid())?;
    let client = &body["installed"];
    validate_google_client(
        client["client_id"].as_str().ok_or_else(invalid)?,
        client["client_secret"].as_str().ok_or_else(invalid)?,
    )
}

#[cfg(test)]
pub(super) mod tests;
