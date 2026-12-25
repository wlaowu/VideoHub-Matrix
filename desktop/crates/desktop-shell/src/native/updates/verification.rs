//! Read-only artifact acceptance. This entry cannot launch the installer or open user data.
use super::configuration;
use sha2::{Digest, Sha256};
use std::{fs, path::Path};
use tauri_plugin_updater::UpdaterExt;
use videobuddy_youtube_core::{
    publisher::{Error, Result},
    updates::Release,
};

pub(crate) fn verify(
    mut context: tauri::Context<tauri::Wry>,
    manifest: &Path,
    package: &Path,
) -> Result<serde_json::Value> {
    if fs::metadata(manifest)?.len() > 131_072 {
        return Err(Error::business("update_manifest", "更新清单超过允许大小。"));
    }
    let release: Release = serde_json::from_slice(&fs::read(manifest)?)?;
    let config = configuration(&context.config().identifier)?
        .ok_or_else(|| Error::business("update_disabled", "此版本未启用在线更新。"))?;
    if !release
        .validate(
            &config,
            "0.0.0",
            videobuddy_youtube_core::publisher::Workspace::schema_version(),
        )
        .map_err(|message| Error::business("update_contract", message))?
    {
        return Err(Error::business("update_version", "更新版本无效。"));
    }
    let artifact = release
        .artifact()
        .map_err(|message| Error::business("update_contract", message))?;
    if fs::metadata(package)?.len() != artifact.size {
        return Err(Error::business("update_size", "更新包大小不符。"));
    }
    let bytes = fs::read(package)?;
    if format!("{:x}", Sha256::digest(&bytes)) != artifact.sha256 {
        return Err(Error::business("update_checksum", "更新包摘要不符。"));
    }
    context.config_mut().app.windows.clear();
    let app = super::builder(&mut context)?
        .build(context)
        .map_err(|e| Error::internal("verification app", e))?;
    // Accept the same version only for read-only signature verification of a newly built artifact.
    let update = app
        .updater_builder()
        .version_comparator(|_, _| true)
        .build()
        .and_then(|updater| updater.restore_update(serde_json::to_value(&release)?))
        .map_err(|e| Error::internal("verification metadata", e))?
        .ok_or_else(|| Error::business("update_version", "更新版本无效。"))?;
    update
        .verify(&bytes)
        .map_err(|e| Error::internal("verification signature", e))?;
    Ok(
        serde_json::json!({"verified":true,"version":release.version,"identifier":config.identifier,"bytes":artifact.size,"sha256":artifact.sha256,"signedVersion":true}),
    )
}
