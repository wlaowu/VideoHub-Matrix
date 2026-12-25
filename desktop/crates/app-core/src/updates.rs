use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use url::Url;
mod admission;
pub mod backup;
pub mod delta;
pub use admission::{UpdateAdmission, UpdateGate, UpdatePermit};
#[cfg(test)]
mod tests;

pub const YOUTUBE_IDENTIFIER: &str = "io.github.wlaowu.videobuddy-youtube";
pub const YOUTUBE_ENDPOINT: &str = "/api/desktop/v1/updates/latest";

pub const MAX_PACKAGE_BYTES: u64 = 768 * 1024 * 1024;

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReleaseConfiguration {
    #[serde(rename = "schemaVersion")]
    pub schema_version: u32,
    pub identifier: String,
    pub product: String,
    pub endpoint: String,
    pub pubkey: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Artifact {
    pub url: String,
    pub signature: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Release {
    pub product: String,
    pub identifier: String,
    pub version: String,
    // Only historical Publisher manifests omit this field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub minimum_version: Option<String>,
    pub notes: String,
    pub pub_date: String,
    pub schema_min: u32,
    pub schema_max: u32,
    pub platforms: BTreeMap<String, Artifact>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UpdateDecision {
    Latest,
    Available,
    Required,
}

impl Release {
    pub fn validate(
        &self,
        config: &ReleaseConfiguration,
        current: &str,
        schema: u32,
    ) -> Result<bool, &'static str> {
        if self.decision(config, current, schema)? == UpdateDecision::Latest {
            return Ok(false);
        }
        self.check_schema(schema)?;
        if config.identifier == YOUTUBE_IDENTIFIER {
            self.check_installer_name()?;
        }
        Ok(true)
    }

    // Only reject mismatches here. Tauri verifies the global signature over
    // this same minisign comment and the package before accepting any bytes.
    fn check_installer_name(&self) -> Result<(), &'static str> {
        let mismatch = "安装包签名中的版本或工作区范围与清单不符。";
        let bytes = STANDARD
            .decode(&self.artifact()?.signature)
            .map_err(|_| mismatch)?;
        let comment = std::str::from_utf8(&bytes)
            .ok()
            .and_then(|text| text.lines().nth(2))
            .and_then(|line| line.strip_prefix("trusted comment: "))
            .ok_or(mismatch)?;
        let mut files = comment
            .split('\t')
            .filter_map(|field| field.strip_prefix("file:"));
        let expected = format!(
            "VideoHub_{}_x64_ws0-{}-setup.exe",
            self.version, self.schema_max
        );
        if files.next() != Some(expected.as_str()) || files.next().is_some() {
            return Err(mismatch);
        }
        Ok(())
    }

    pub fn check_schema(&self, schema: u32) -> Result<(), &'static str> {
        if !(self.schema_min..=self.schema_max).contains(&schema) {
            return Err("该版本与当前数据不兼容，请使用完整安装包处理。");
        }
        Ok(())
    }

    /// Determines admission. Download and installation must also pass `validate`.
    pub fn decision(
        &self,
        config: &ReleaseConfiguration,
        current: &str,
        schema: u32,
    ) -> Result<UpdateDecision, &'static str> {
        if config.schema_version != 1
            || self.product != config.product
            || self.identifier != config.identifier
        {
            return Err("更新产品身份不匹配。");
        }
        let target = semver::Version::parse(&self.version).map_err(|_| "更新版本格式无效。")?;
        let installed = semver::Version::parse(current).map_err(|_| "当前版本无法核对。")?;
        let youtube = config.identifier == YOUTUBE_IDENTIFIER;
        let required = if youtube {
            let minimum = semver::Version::parse(
                self.minimum_version
                    .as_deref()
                    .ok_or("更新缺少最低版本。")?,
            )
            .map_err(|_| "最低版本格式无效。")?;
            let stable = |v: &semver::Version| {
                v.pre.is_empty()
                    && v.build.is_empty()
                    && v.major.max(v.minor).max(v.patch) <= 999_999
            };
            if self.product != "videohub"
                || self.version == "0.0.0"
                || !stable(&target)
                || !stable(&minimum)
                || minimum > target
            {
                return Err("更新版本范围无效。");
            }
            if self.schema_min != 0 || !(1..=i32::MAX as u32).contains(&self.schema_max) {
                return Err("更新清单的数据版本范围无效。");
            }
            installed < minimum
        } else {
            if !target.pre.is_empty() || target <= installed {
                return Ok(UpdateDecision::Latest);
            }
            true
        };
        if self.notes.len() > 32_768 {
            return Err("更新说明过长。");
        }
        time::OffsetDateTime::parse(
            &self.pub_date,
            &time::format_description::well_known::Rfc3339,
        )
        .map_err(|_| "更新发布时间无效。")?;
        let artifact = self.artifact()?;
        let endpoint = Url::parse(&config.endpoint).map_err(|_| "更新服务配置无效。")?;
        let url = Url::parse(&artifact.url).map_err(|_| "更新下载地址无效。")?;
        if endpoint.scheme() != "https"
            || url.scheme() != "https"
            || url.origin() != endpoint.origin()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || if youtube {
                endpoint.path() != YOUTUBE_ENDPOINT
                    || self.platforms.len() != 1
                    || artifact.url
                        != format!(
                            "{}/downloads/desktop/{}/{}.exe",
                            endpoint.origin().ascii_serialization(),
                            self.version,
                            artifact.sha256
                        )
            } else {
                !url.path().starts_with("/publisher/desktop/releases/")
                    || !url.path().ends_with(".exe")
            }
        {
            return Err("更新下载来源不符合发行配置。");
        }
        if artifact.size == 0
            || artifact.size > MAX_PACKAGE_BYTES
            || artifact.signature.len() > 4096
            || artifact.signature.trim().is_empty()
            || (youtube
                && (artifact.size < 2
                    || STANDARD.decode(&artifact.signature).is_err()
                    || artifact.sha256.bytes().any(|b| b.is_ascii_uppercase())))
            || artifact.sha256.len() != 64
            || !artifact.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("更新制品清单无效。");
        }
        // A rollback never installs the old package. A mandatory policy still
        // blocks work even when this installer cannot migrate the workspace.
        if target <= installed {
            return Ok(UpdateDecision::Latest);
        }
        if !youtube || !required {
            self.check_schema(schema)?;
        }
        Ok(if required {
            UpdateDecision::Required
        } else {
            UpdateDecision::Available
        })
    }

    pub fn artifact(&self) -> Result<&Artifact, &'static str> {
        self.platforms
            .get("windows-x86_64")
            .ok_or("当前系统没有可用更新包。")
    }
}

#[derive(Clone, Serialize, Deserialize)]
pub struct UpdateStatus {
    pub admission: UpdateAdmission,
    pub error_code: Option<String>,
    pub last_attempted: Option<u64>,
    pub phase: String,
    pub current_version: String,
    pub target_version: Option<String>,
    pub notes: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub bytes_per_second: Option<f64>,
    pub remaining_seconds: Option<u64>,
    pub message: String,
    pub last_checked: Option<u64>,
}
