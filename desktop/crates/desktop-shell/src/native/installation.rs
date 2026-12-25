//! Windows installed resources have the same relative layout for desktop and --local-ai.
//! Release builds deliberately never fall back to the developer's source tree or PATH.
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub(crate) const PRODUCT_ID: &str = "io.github.wlaowu.videobuddy-youtube";
pub(crate) const DEVELOPMENT_ID: &str = "io.github.wlaowu.videobuddy-youtube.dev";

pub(crate) fn resources() -> io::Result<PathBuf> {
    resource_root(&std::env::current_exe()?, cfg!(debug_assertions))
}

fn resource_root(executable: &Path, development: bool) -> io::Result<PathBuf> {
    if development {
        Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
    } else {
        executable
            .parent()
            .map(|p| p.join("resources"))
            .ok_or_else(|| {
                io::Error::new(io::ErrorKind::NotFound, "installation directory missing")
            })
    }
}

pub(crate) fn node() -> io::Result<PathBuf> {
    if cfg!(debug_assertions) {
        return std::env::var_os("PATH")
            .and_then(|paths| {
                std::env::split_paths(&paths)
                    .map(|p| p.join("node.exe"))
                    .find(|p| p.is_file())
            })
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "development Node missing"));
    }
    #[derive(serde::Deserialize)]
    struct Node {
        file: String,
        sha256: String,
    }
    let manifest: Node =
        serde_json::from_str(include_str!("../../../../tools/node-manifest.json"))?;
    let path = resources()?.join("tools/cache").join(manifest.file);
    super::secure::reject_link(&path).map_err(io::Error::other)?;
    if format!("{:x}", Sha256::digest(fs::read(&path)?)) != manifest.sha256 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "packaged Node digest mismatch",
        ));
    }
    Ok(path)
}

pub(crate) fn google_configuration() -> io::Result<PathBuf> {
    if cfg!(debug_assertions) {
        Ok(resources()?.join("publisher-config.json"))
    } else {
        Ok(user_data()?.join("publisher-config.json"))
    }
}

pub(crate) fn user_data() -> io::Result<PathBuf> {
    let identifier = if cfg!(feature = "qa-installation") {
        PRODUCT_ID
    } else {
        DEVELOPMENT_ID
    };
    std::env::var_os("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join(identifier))
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "Windows user data missing"))
}

pub(crate) fn google_help() -> io::Result<PathBuf> {
    Ok(resources()?.join(if cfg!(debug_assertions) {
        "apps/web/public/help/google-oauth.html"
    } else {
        "help/google-oauth.html"
    }))
}

pub(crate) fn local_ai_settings() -> io::Result<PathBuf> {
    Ok(if cfg!(debug_assertions) {
        resources()?.join("local-ai-settings.json")
    } else {
        user_data()?.join("local-ai/local-ai-settings.json")
    })
}

/// Read-only command for testing an extracted/installed payload without opening a window,
/// reading user credentials, acquiring the desktop instance or contacting any service.
pub(crate) fn verify<R: tauri::Runtime>(
    context: &tauri::Context<R>,
) -> io::Result<serde_json::Value> {
    let frontend = verify_frontend(context)?;
    let mut report = verify_at(&resources()?)?;
    report["frontend"] = frontend;
    report["scope"] = "packaged resources and embedded frontend".into();
    Ok(report)
}

pub(crate) fn verify_frontend<R: tauri::Runtime>(
    context: &tauri::Context<R>,
) -> io::Result<serde_json::Value> {
    if !matches!(
        context.config().build.frontend_dist.as_ref(),
        Some(tauri::utils::config::FrontendDist::Directory(_))
    ) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "frontend must be an embedded directory",
        ));
    }
    let index = context
        .assets()
        .get(&"index.html".into())
        .filter(|bytes| !bytes.is_empty())
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "embedded index missing"))?;
    Ok(serde_json::json!({
        "ok": true,
        "identifier": context.config().identifier,
        "updateEnabled": super::updates::enabled_for(&context.config().identifier).map_err(io::Error::other)?,
        "files": context.assets().iter().count(),
        "indexSha256": format!("{:x}", Sha256::digest(&index)),
        "scope": "embedded frontend only"
    }))
}

fn verify_at(root: &Path) -> io::Result<serde_json::Value> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Manifest {
        schema_version: u32,
        version: String,
        files: Vec<File>,
    }
    #[derive(serde::Deserialize)]
    struct File {
        path: PathBuf,
        bytes: u64,
        sha256: String,
    }
    let manifest: Manifest =
        serde_json::from_slice(&fs::read(root.join("package-manifest.json"))?)?;
    if manifest.schema_version != 1
        || manifest.version != env!("CARGO_PKG_VERSION")
        || manifest.files.is_empty()
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "package manifest incompatible",
        ));
    }
    let canonical = root.canonicalize()?;
    for file in &manifest.files {
        if file
            .path
            .components()
            .any(|c| !matches!(c, std::path::Component::Normal(_)))
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "package path invalid",
            ));
        }
        let path = root.join(&file.path);
        super::secure::reject_link(&path).map_err(io::Error::other)?;
        if !path.canonicalize()?.starts_with(&canonical)
            || fs::metadata(&path)?.len() != file.bytes
            || format!("{:x}", Sha256::digest(fs::read(path)?)) != file.sha256
        {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "package file digest mismatch",
            ));
        }
    }
    Ok(
        serde_json::json!({"ok":true,"version":manifest.version,"files":manifest.files.len(),"scope":"packaged resources only"}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frontend_directory_keeps_windows_drives_out_of_the_url_variant() {
        use tauri::utils::config::{BuildConfig, FrontendDist};
        let relative: BuildConfig = serde_json::from_value(serde_json::json!({
            "frontendDist": "./../../../../packages/发布 空格/web-dist"
        }))
        .unwrap();
        assert!(matches!(
            relative.frontend_dist,
            Some(FrontendDist::Directory(_))
        ));
        let absolute: BuildConfig = serde_json::from_value(serde_json::json!({
            "frontendDist": "F:\\packages\\发布 空格\\web-dist"
        }))
        .unwrap();
        assert!(matches!(absolute.frontend_dist, Some(FrontendDist::Url(_))));
    }
    #[test]
    fn release_paths_follow_executable_even_in_chinese_space_directory() {
        let exe = Path::new("C:/测试 安装/VideoBuddy-YouTube/publisher.exe");
        assert_eq!(
            resource_root(exe, false).unwrap(),
            exe.parent().unwrap().join("resources")
        );
        assert_ne!(
            resource_root(exe, false).unwrap(),
            resource_root(exe, true).unwrap()
        );
    }
    #[test]
    fn verification_rejects_tampering_future_schema_and_traversal() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("a.txt"), b"payload").unwrap();
        let mut manifest = serde_json::json!({"schemaVersion":1,"version":env!("CARGO_PKG_VERSION"),"files":[{"path":"a.txt","bytes":7,"sha256":format!("{:x}",Sha256::digest(b"payload"))}]});
        let save = |v: &serde_json::Value| {
            fs::write(
                root.path().join("package-manifest.json"),
                serde_json::to_vec(v).unwrap(),
            )
            .unwrap()
        };
        save(&manifest);
        assert_eq!(verify_at(root.path()).unwrap()["ok"], true);
        fs::write(root.path().join("a.txt"), b"changed").unwrap();
        assert!(verify_at(root.path()).is_err());
        manifest["files"][0]["path"] = "../a.txt".into();
        save(&manifest);
        assert!(verify_at(root.path()).is_err());
        manifest["schemaVersion"] = 2.into();
        save(&manifest);
        assert!(verify_at(root.path()).is_err());
    }
}
