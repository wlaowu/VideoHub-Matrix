use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LocalVideoCandidate {
    pub id: String,
    pub directory: String,
    pub path: String,
    pub name: String,
    pub size: String,
    pub modified: String,
    pub state: String,
    pub ready: bool,
    pub message: String,
    pub job_id: Option<String>,
    pub observed_at: f64,
    #[serde(default)]
    pub checked_at: f64,
}

#[derive(Clone, Debug, Serialize)]
pub struct LocalVideoInbox {
    pub directory: String,
    pub message: String,
    pub candidates: Vec<LocalVideoCandidate>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LocalImportRequest {
    pub ids: Vec<String>,
    pub channel_id: String,
    pub reimport: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CleanupFile {
    pub path: String,
    pub folder: String,
    pub size: u64,
    pub modified: String,
    pub sha256: String,
    pub state: String,
    pub message: String,
    pub attempts: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DeletedJob {
    pub id: String,
    pub name: String,
    pub deleted_at: f64,
    pub deletion_token: String,
    pub files: Vec<CleanupFile>,
}

#[derive(Clone, Debug, Serialize)]
pub struct DeletePreview {
    pub ids: Vec<String>,
    pub names: Vec<String>,
    pub files: Vec<CleanupFile>,
    pub token: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct DeleteResult {
    pub deleted: usize,
    pub records: Vec<DeletedJob>,
}

pub(super) fn validate_ids(ids: &[String]) -> super::Result<()> {
    if ids.is_empty()
        || ids.len() > 50
        || ids
            .iter()
            .any(|id| id.len() != 32 || !id.bytes().all(|b| b.is_ascii_hexdigit()))
        || ids.iter().collect::<std::collections::BTreeSet<_>>().len() != ids.len()
    {
        return Err(super::Error::business(
            "invalid_batch",
            "每批请选择 1 至 50 个不同项目。",
        ));
    }
    Ok(())
}
