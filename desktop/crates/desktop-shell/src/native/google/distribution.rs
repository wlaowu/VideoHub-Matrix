use super::*;
use std::{ffi::OsString, fs, io::Write};
use videobuddy_youtube_core::publisher::distribution_client;

pub(crate) fn configure_release(mut arguments: impl Iterator<Item = OsString>) -> Result<()> {
    let input = arguments.next().ok_or_else(|| {
        Error::business(
            "google_configuration_argument",
            "请提供 Google 桌面应用 OAuth JSON 文件路径。",
        )
    })?;
    if arguments.next().is_some() {
        return Err(Error::business(
            "google_configuration_argument",
            "只接受一个 Google 桌面应用配置文件路径。",
        ));
    }
    let target = crate::native::installation::google_configuration()?;
    fs::create_dir_all(
        target
            .parent()
            .ok_or_else(|| Error::business("google_configuration_path", "配置保存位置无效。"))?,
    )?;
    write_configuration(Path::new(&input), &target)?;
    println!(
        "发行方应用配置已就绪。只包含桌面 OAuth 客户端标识，不含用户授权、密码或 AI 密钥。安全停止后台后重新打开应用。"
    );
    Ok(())
}
fn write_configuration(input: &Path, target: &Path) -> Result<()> {
    let bytes = fs::read(input)?;
    let body: Value =
        serde_json::from_slice(bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes))?;
    let client = distribution_client(&body)?;
    let output = serde_json::to_vec_pretty(&serde_json::json!({"google_desktop_client":client}))?;
    super::super::secure::reject_link(target)?;
    let mut temporary = tempfile::NamedTempFile::new_in(target.parent().ok_or_else(|| {
        Error::business("google_configuration_path", "发行方配置保存位置无效。")
    })?)?;
    temporary.write_all(&output)?;
    temporary.as_file().sync_all()?;
    temporary
        .persist(target)
        .map_err(|e| Error::internal("replace publisher configuration", e.error))?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operator_conversion_accepts_bom_excludes_tokens_and_preserves_old_file_on_failure() {
        let folder = tempfile::tempdir().unwrap();
        let source = folder.path().join("input.json");
        let target = folder.path().join("publisher-config.json");
        fs::write(&source,"\u{feff}{\"installed\":{\"client_id\":\"test.apps.googleusercontent.com\",\"client_secret\":\"desktop\",\"refresh_token\":\"must-not-copy\"}}").unwrap();
        let original = fs::read(&source).unwrap();
        write_configuration(&source, &target).unwrap();
        let bytes = fs::read(&target).unwrap();
        assert_eq!(
            serde_json::from_slice::<Value>(&bytes).unwrap(),
            serde_json::json!({"google_desktop_client":{"client_id":"test.apps.googleusercontent.com","client_secret":"desktop"}})
        );
        assert_eq!(fs::read(&source).unwrap(), original);
        for invalid in [
            "{bad",
            r#"{"web":{"client_id":"test.apps.googleusercontent.com"}}"#,
        ] {
            fs::write(&source, invalid).unwrap();
            assert!(write_configuration(&source, &target).is_err());
            assert_eq!(fs::read(&target).unwrap(), bytes);
        }
    }
}
