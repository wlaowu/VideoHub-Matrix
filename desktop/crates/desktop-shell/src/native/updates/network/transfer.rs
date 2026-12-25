use super::{Cancellation, cancelled, network};
use crate::native::secure::reject_link;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use videobuddy_youtube_core::{
    publisher::{Error, Result},
    updates::{
        Artifact, MAX_PACKAGE_BYTES,
        delta::{Plan, max_index_bytes},
    },
};

pub(in crate::native::updates) struct Transfer<'a> {
    pub(super) url: &'a str,
    pub(super) size: u64,
    pub(super) restart: bool,
    pub(super) delta: Option<(Plan, fs::File)>,
}

// Only the updater's local, hash-named installer can supply reusable bytes.
// The network cannot choose the baseline or read arbitrary installed files.
fn candidate(directory: &Path, target: &str) -> Option<(PathBuf, String)> {
    reject_link(directory).ok()?;
    fs::read_dir(directory)
        .ok()?
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let path = entry.path();
            if path.extension()? != "exe" {
                return None;
            }
            let hash = path.file_stem()?.to_str()?.to_owned();
            if hash.len() != 64
                || hash == target
                || !hash
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return None;
            }
            reject_link(&path).ok()?;
            let info = entry.metadata().ok()?;
            if !info.is_file() || !(1..=MAX_PACKAGE_BYTES).contains(&info.len()) {
                return None;
            }
            Some((info.modified().ok()?, path, hash))
        })
        .max_by_key(|item| item.0)
        .map(|(_, path, hash)| (path, hash))
}

fn invalid_index() -> Error {
    Error::business("update_delta", "增量索引无效。")
}

async fn block_map(client: &reqwest::Client, artifact: &Artifact) -> Result<Option<Vec<u8>>> {
    let mut response = client
        .get(format!("{}.blocks", artifact.url))
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .timeout(Duration::from_secs(90))
        .send()
        .await
        .map_err(network)?;
    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    let limit = max_index_bytes(artifact.size);
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|size| size > limit as u64)
        || response
            .headers()
            .contains_key(reqwest::header::CONTENT_RANGE)
        || response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .is_none_or(|v| v != "application/octet-stream")
    {
        return Err(invalid_index());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > limit {
            return Err(invalid_index());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(Some(bytes))
}

impl<'a> Transfer<'a> {
    pub(in crate::native::updates) fn full(url: &'a str, size: u64) -> Self {
        Self {
            url,
            size,
            restart: false,
            delta: None,
        }
    }

    // A proxy that rewrites Range must get a plain GET on explicit full retry.
    pub(in crate::native::updates) fn restart(artifact: &'a Artifact) -> Self {
        Self {
            restart: true,
            ..Self::full(&artifact.url, artifact.size)
        }
    }

    pub(in crate::native::updates) async fn select(
        client: &reqwest::Client,
        artifact: &'a Artifact,
        directory: &Path,
        cancel: &Arc<Cancellation>,
    ) -> Result<Self> {
        let mut transfer = Self::full(&artifact.url, artifact.size);
        let Some((path, hash)) = candidate(directory, &artifact.sha256) else {
            return Ok(transfer);
        };
        let Some(index) = (tokio::select! {
            biased;
            () = cancel.wait() => return Err(cancelled()),
            result = block_map(client, artifact) => match result {
                // A proxy may truncate or time out only the optional index.
                // Offer the regular installer without silently downloading it.
                Err(e) if matches!(e.code.as_str(), "update_network" | "update_timeout") => {
                    return Err(Error::business("update_delta", "更新索引未能下载完整。"));
                }
                other => other?,
            },
        }) else {
            return Ok(transfer);
        };
        let target = artifact.clone();
        let stop = cancel.clone();
        let result = tokio::task::spawn_blocking(move || {
            reject_link(&path)?;
            let mut file = fs::File::open(&path)?;
            let plan = Plan::build(&index, &target, &mut file, &hash, || stop.is_cancelled())?;
            Ok::<_, Error>(plan.map(|plan| (plan, file)))
        })
        .await
        .map_err(|e| Error::internal("update baseline", e))?;
        if cancel.is_cancelled() {
            return Err(cancelled());
        }
        transfer.delta = result.map_err(|_| invalid_index())?;
        Ok(transfer)
    }

    pub(in crate::native::updates) fn is_delta(&self) -> bool {
        self.delta.is_some()
    }
    pub(in crate::native::updates) fn total(&self) -> u64 {
        self.delta
            .as_ref()
            .map_or(self.size, |(plan, _)| plan.transfer())
    }
    pub(in crate::native::updates) fn transferred(&self, prefix: u64) -> u64 {
        self.delta
            .as_ref()
            .map_or(prefix, |(plan, _)| plan.transferred(prefix))
    }
}
