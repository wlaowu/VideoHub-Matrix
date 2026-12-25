use super::{Error, ReleaseConfiguration, Result};
use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha256};
use videobuddy_youtube_core::updates::{YOUTUBE_ENDPOINT, YOUTUBE_IDENTIFIER};

// Match the packaging guard even if the legacy key's comment or ID changes.
const LEGACY_KEY_SHA256: &str = "490a8d524a63a7ece6a63353a81cf12809b03b181c68ca6ecd69ff5e6fd72ccb";
const KEY: Option<&str> = option_env!("VIDEOBUDDY_YOUTUBE_UPDATE_PUBKEY");
const ORIGIN: Option<&str> = option_env!("VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN");

fn release_config(
    identifier: &str,
    development: bool,
    origin: Option<&str>,
    key: Option<&str>,
) -> Result<Option<ReleaseConfiguration>> {
    let Some(key) = key.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if development || identifier != YOUTUBE_IDENTIFIER {
        return Ok(None);
    }
    let invalid = || Error::business("update_config", "正式更新配置无效，请核对安装包。");
    let origin = origin.ok_or_else(invalid)?;
    let url = url::Url::parse(origin).map_err(|_| invalid())?;
    let canonical = url.origin().ascii_serialization();
    if url.scheme() != "https" || (origin != canonical && origin != format!("{canonical}/")) {
        return Err(invalid());
    }
    let decoded = STANDARD.decode(key).map_err(|_| invalid())?;
    let text = std::str::from_utf8(&decoded).map_err(|_| invalid())?;
    let mut lines = text.lines();
    let comment = lines.next().ok_or_else(invalid)?;
    let packet = STANDARD
        .decode(lines.next().ok_or_else(invalid)?)
        .map_err(|_| invalid())?;
    if !comment.starts_with("untrusted comment: ")
        || lines.next().is_some()
        || packet.len() != 42
        || !packet.starts_with(b"Ed")
        || packet[10..].iter().all(|&byte| byte == 0)
        || format!("{:x}", Sha256::digest(&packet[10..])) == LEGACY_KEY_SHA256
    {
        return Err(invalid());
    }
    Ok(Some(ReleaseConfiguration {
        schema_version: 1,
        identifier: YOUTUBE_IDENTIFIER.into(),
        product: "videohub".into(),
        endpoint: format!("{canonical}{YOUTUBE_ENDPOINT}"),
        pubkey: key.into(),
    }))
}

pub(super) fn configuration(identifier: &str) -> Result<Option<ReleaseConfiguration>> {
    release_config(identifier, cfg!(debug_assertions), ORIGIN, KEY)
}

pub(crate) fn enabled_for(identifier: &str) -> Result<bool> {
    Ok(configuration(identifier)?.is_some())
}

// Both normal startup and read-only package verification use this same pinned plugin config.
pub(crate) fn builder(
    context: &mut tauri::Context<tauri::Wry>,
) -> Result<tauri::Builder<tauri::Wry>> {
    let builder = tauri::Builder::default();
    let Some(config) = configuration(&context.config().identifier)? else {
        return Ok(builder);
    };
    context.config_mut().plugins.0.insert(
        "updater".into(),
        serde_json::json!({
            "pubkey": config.pubkey,
            "endpoints": [config.endpoint],
            "requireSignedVersion": true,
            "allowDowngrades": false,
        }),
    );
    Ok(builder.plugin(tauri_plugin_updater::Builder::new().build()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn release_requires_a_compiled_https_origin_key_and_formal_identity() {
        let mut bytes = [1; 42];
        bytes[..2].copy_from_slice(b"Ed");
        let key = STANDARD.encode(format!(
            "untrusted comment: fixture\n{}\n",
            STANDARD.encode(bytes)
        ));
        let origin = Some("https://hub.example.test/");
        for (id, dev, key) in [
            (YOUTUBE_IDENTIFIER, true, Some(key.as_str())),
            (YOUTUBE_IDENTIFIER, false, None),
            (
                "io.github.wlaowu.video-publisher-desktop",
                false,
                Some(key.as_str()),
            ),
            (
                crate::native::installation::DEVELOPMENT_ID,
                false,
                Some(key.as_str()),
            ),
        ] {
            assert!(release_config(id, dev, origin, key).unwrap().is_none());
        }
        for invalid in [
            None,
            Some("http://hub.example.test"),
            Some("https://hub.example.test/publisher"),
            Some("https://a@hub.example.test"),
        ] {
            assert!(release_config(YOUTUBE_IDENTIFIER, false, invalid, Some(&key)).is_err());
        }
        assert!(release_config(YOUTUBE_IDENTIFIER, false, origin, Some("invalid")).is_err());
        let config = release_config(YOUTUBE_IDENTIFIER, false, origin, Some(&key))
            .unwrap()
            .unwrap();
        assert_eq!(
            config.endpoint,
            "https://hub.example.test/api/desktop/v1/updates/latest"
        );
        assert_eq!(config.product, "videohub");
        assert_eq!(config.identifier, crate::native::installation::PRODUCT_ID);
    }
}
