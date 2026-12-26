//! Choose the application identity before Tauri resolves paths or creates a WebView.
use std::{ffi::OsStr, io};

const RELEASE: &str = "app.videohub.matrix";
const DEVELOPMENT: &str = "app.videohub.matrix.dev";
pub(crate) const APP_IDENTIFIER: &str = if cfg!(debug_assertions) {
    DEVELOPMENT
} else {
    RELEASE
};

fn configure(
    config: &mut tauri::Config,
    identifier: &str,
    dev_server: bool,
    profile_override: Option<&OsStr>,
) -> io::Result<()> {
    if identifier == RELEASE && dev_server {
        return Err(io::Error::other("非调试程序必须使用内嵌页面。"));
    }
    // Tauri defaults all per-app directories (including WebView2) to paths
    // scoped by identifier. Do not let a shared profile bypass that boundary.
    if config.identifier != RELEASE
        || config.app.app_directories_override.is_some()
        || config
            .app
            .windows
            .iter()
            .any(|w| w.data_directory.is_some())
        || profile_override.is_some_and(|path| !path.is_empty())
    {
        return Err(io::Error::other(
            "应用标识或数据目录被覆盖，已停止启动。请检查 Tauri 配置及 WEBVIEW2_USER_DATA_FOLDER。",
        ));
    }
    config.identifier = identifier.to_owned();
    Ok(())
}

pub(crate) fn context() -> io::Result<tauri::Context<tauri::Wry>> {
    let mut context = tauri::generate_context!();
    configure(
        context.config_mut(),
        APP_IDENTIFIER,
        tauri::is_dev(),
        std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").as_deref(),
    )?;
    Ok(context)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generated_context_uses_the_same_identity_as_the_window_guard() {
        let result = context();
        if !cfg!(debug_assertions) && tauri::is_dev() {
            assert!(result.is_err());
            return;
        }
        let context = result.unwrap();
        assert_eq!(context.config().identifier, APP_IDENTIFIER);
        assert_eq!(context.package_info().name, "VideoHub Matrix");
        assert_eq!(
            context.package_info().version.to_string(),
            env!("CARGO_PKG_VERSION")
        );
    }

    #[test]
    fn shared_application_and_webview_paths_are_rejected_before_startup() {
        use tauri::utils::config::{AppDirectoriesOverride, WindowConfig};
        let mut config = tauri::Config {
            identifier: RELEASE.into(),
            ..Default::default()
        };
        config.app.app_directories_override = Some(AppDirectoriesOverride::Root("shared".into()));
        assert!(configure(&mut config, DEVELOPMENT, true, None).is_err());
        config.app.app_directories_override = None;
        config.app.windows.push(WindowConfig {
            data_directory: Some("shared".into()),
            ..Default::default()
        });
        assert!(configure(&mut config, DEVELOPMENT, true, None).is_err());
    }

    #[test]
    fn debug_builds_never_use_the_release_profile_even_with_embedded_assets() {
        for dev_server in [false, true] {
            let mut config = tauri::Config {
                identifier: RELEASE.into(),
                ..Default::default()
            };
            configure(&mut config, DEVELOPMENT, dev_server, None).unwrap();
            assert_eq!(config.identifier, "app.videohub.matrix.dev");
        }
    }

    #[test]
    fn release_requires_embedded_assets_and_a_private_profile() {
        let mut config = tauri::Config {
            identifier: RELEASE.into(),
            ..Default::default()
        };
        assert!(configure(&mut config, RELEASE, true, None).is_err());
        assert!(configure(&mut config, RELEASE, false, Some(OsStr::new("shared"))).is_err());
        configure(&mut config, RELEASE, false, None).unwrap();
        assert_eq!(config.identifier, "app.videohub.matrix");
        config.identifier = "unrelated.app".into();
        assert!(configure(&mut config, DEVELOPMENT, true, None).is_err());
    }
}
