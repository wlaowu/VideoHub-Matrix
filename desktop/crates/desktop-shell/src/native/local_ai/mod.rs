mod codex;
mod codex_tool;
mod http;
mod launch;
mod transport;
pub(crate) use codex::{CodexBackend, EncryptedImageCache};
pub(crate) use launch::run;
pub(crate) use transport::SubscriptionHttp;

use super::secure::DpapiVault;
use videobuddy_youtube_core::{
    local_ai::{Error, LocalVault, Result},
    publisher::SecretStorage,
};
impl LocalVault for DpapiVault {
    fn read(&self) -> Result<Option<serde_json::Value>> {
        let raw = SecretStorage::read(self).map_err(|_| {
            Error::new(
                "secure_storage_failed",
                "Windows 安全存储读取失败，原记录已保留。",
                500,
            )
        })?;
        if raw.is_empty() {
            Ok(None)
        } else {
            serde_json::from_slice(&raw).map(Some).map_err(|_| {
                Error::new(
                    "invalid_local_storage",
                    "本机安全存储格式无效，原记录已保留。",
                    500,
                )
            })
        }
    }
    fn write(&self, value: &serde_json::Value) -> Result<()> {
        SecretStorage::write(self, &serde_json::to_vec(value)?).map_err(|_| {
            Error::new(
                "secure_storage_failed",
                "Windows 安全存储写入失败，没有生成明文副本。",
                500,
            )
        })
    }
}
