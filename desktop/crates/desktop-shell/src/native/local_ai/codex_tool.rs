use crate::native::secure::reject_link;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::PathBuf};
use videobuddy_youtube_core::local_ai::{Error, Result};
#[derive(Deserialize)]
struct Manifest {
    directory: String,
    files: Vec<File>,
}
#[derive(Deserialize)]
struct File {
    path: String,
    sha256: String,
    bytes: u64,
}
pub(super) fn launcher() -> Result<PathBuf> {
    let manifest: Manifest =
        serde_json::from_str(include_str!("../../../../../tools/codex-manifest.json"))?;
    let root = crate::native::installation::resources()?
        .join("tools/cache")
        .join(manifest.directory);
    let invalid = || {
        Error::new(
            "codex_error",
            "官方 Codex 工具缺失或摘要不符，请通过 npm.cmd run dev:ai -- --codex-images 准备固定版本。",
            502,
        )
    };
    reject_link(&root).map_err(|_| invalid())?;
    for file in manifest.files {
        let path = root.join(file.path);
        reject_link(&path).map_err(|_| invalid())?;
        let mut input = fs::File::open(path).map_err(|_| invalid())?;
        if input.metadata()?.len() != file.bytes {
            return Err(invalid());
        }
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 64 * 1024];
        loop {
            let count = input.read(&mut buffer)?;
            if count == 0 {
                break;
            }
            hash.update(&buffer[..count]);
        }
        if format!("{:x}", hash.finalize()) != file.sha256 {
            return Err(invalid());
        }
    }
    // The unchanged official launcher prefers a resolvable platform npm package over its
    // bundled vendor directory. Refuse an unrelated ancestor package rather than execute it.
    for ancestor in root.ancestors() {
        if ancestor
            .join("node_modules/@openai/codex-win32-x64")
            .exists()
        {
            return Err(Error::new(
                "codex_error",
                "工具路径中存在其他 Codex 平台包，无法确认本次启动归属。",
                502,
            ));
        }
    }
    Ok(root.join("bin/codex.js"))
}
