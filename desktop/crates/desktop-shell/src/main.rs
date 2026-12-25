#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod diagnostics;
mod google_commands;
mod native;
mod publisher_commands;
mod single_instance;
mod window;

use native::updates;
use tauri::Manager;
use videobuddy_youtube_core::settings::SettingsStore;

fn main() {
    let mut context = tauri::generate_context!();
    #[cfg(feature = "native-verification")]
    let log_directory = native::verification::paths().ok().map(|(data, _)| data);
    #[cfg(not(feature = "native-verification"))]
    let log_directory = dirs::data_local_dir().map(|path| path.join(&context.config().identifier));
    let version = context.package_info().version.to_string();
    let start_logs = || {
        if let Some(directory) = &log_directory {
            diagnostics::Diagnostics::start(
                directory.join("logs").join("runtime"),
                &version,
                native::youtube_access::configured_origin().as_deref(),
            );
        }
    };
    if std::env::args().nth(1).as_deref() == Some("--finish-restart") {
        let parent = std::env::args()
            .nth(2)
            .and_then(|value| value.parse::<u32>().ok());
        if std::env::args().len() != 3 || parent.is_none() {
            std::process::exit(1);
        }
        if native::updates::finish_restart(parent.unwrap_or_default()).is_err() {
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--migrate-platform") {
        start_logs();
        diagnostics::Diagnostics::record(
            "migration_unavailable",
            &"VideoHub 从独立工作区开始使用。",
        );
        std::process::exit(1);
    }
    if std::env::args().nth(1).as_deref() == Some("--configure-google") {
        if let Err(error) = native::google::configure_release(std::env::args_os().skip(2)) {
            start_logs();
            diagnostics::Diagnostics::record("configure_google", &error);
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--local-ai") {
        start_logs();
        if let Err(error) = native::local_ai::run(std::env::args().skip(2)) {
            diagnostics::Diagnostics::record("local_ai_start", &error);
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--verify-update") {
        let arguments: Vec<_> = std::env::args_os().skip(2).collect();
        if arguments.len() != 2 {
            std::process::exit(1);
        }
        match native::updates::verify_artifact(
            context,
            std::path::Path::new(&arguments[0]),
            std::path::Path::new(&arguments[1]),
        ) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                start_logs();
                diagnostics::Diagnostics::record(
                    "verify_update",
                    &error.diagnostic.as_deref().unwrap_or(&error.message),
                );
                std::process::exit(1);
            }
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--verify-frontend") {
        match native::installation::verify_frontend(&context) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                start_logs();
                diagnostics::Diagnostics::record("verify_frontend", &error);
                std::process::exit(1);
            }
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--verify-installation") {
        match native::installation::verify(&context) {
            Ok(report) => println!("{report}"),
            Err(error) => {
                start_logs();
                diagnostics::Diagnostics::record("verify_installation", &error);
                std::process::exit(1);
            }
        }
        return;
    }
    let _instance = match single_instance::acquire() {
        Ok(Some(guard)) => guard,
        Ok(None) => return,
        Err(error) => {
            start_logs();
            diagnostics::Diagnostics::record("single_instance_failed", &error);
            return;
        }
    };
    start_logs();
    if native::download_login::cleanup().is_err() {
        diagnostics::Diagnostics::record(
            "download_login_cleanup_failed",
            &"未能清理上次的下载登录临时文件。",
        );
    }
    #[cfg(not(debug_assertions))]
    if let Err(error) = native::installation::verify_frontend(&context) {
        diagnostics::Diagnostics::record("frontend_assets_unavailable", &error);
        std::process::exit(1);
    }
    let builder = match updates::builder(&mut context) {
        Ok(builder) => builder,
        Err(error) => {
            diagnostics::Diagnostics::record("update_config", &error.message);
            std::process::exit(1);
        }
    };
    let result = builder
        .setup(|app| {
            #[cfg(not(feature = "native-verification"))]
            let directory = app.path().app_local_data_dir()?;
            #[cfg(not(feature = "native-verification"))]
            let output = app
                .path()
                .video_dir()?
                .join(if cfg!(feature = "qa-installation") {
                    "VideoBuddy-YouTube"
                } else {
                    "VideoBuddy-YouTube-Dev"
                });
            #[cfg(feature = "qa-installation")]
            if app.config().identifier != native::installation::PRODUCT_ID {
                return Err(std::io::Error::other("QA application identifier mismatch").into());
            }
            #[cfg(feature = "native-verification")]
            let (directory, output) = native::verification::paths()?;
            #[cfg(not(feature = "native-verification"))]
            let cache = app.path().app_cache_dir()?;
            #[cfg(feature = "native-verification")]
            let cache = directory.join("cache");
            app.manage(SettingsStore::new(directory.clone()));
            let youtube = std::sync::Arc::new(native::youtube_access::AccessState::new(&directory));
            app.manage(youtube.clone());
            app.manage(window::WindowState::default());
            let updates = native::updates::UpdateState::new(
                directory.join("updates"),
                &app.config().identifier,
            )?;
            let publisher = native::publisher::PublisherState::with_update_gate(
                directory.join("publisher"),
                output,
                Some(cache),
                updates.gate(),
                Some(youtube),
            );
            app.manage(publisher);
            app.manage(updates);
            app.manage(diagnostics::commands::FrontendRate::default());
            if let Some(window) = app.get_webview_window("main") {
                if let Some(icon) = app.default_window_icon().cloned() {
                    let _ = window.set_icon(icon);
                }
                single_instance::register_window(&window)?;
            }
            updates::start_automatic(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            diagnostics::commands::log_frontend_event,
            diagnostics::commands::open_log_directory,
            diagnostics::commands::export_diagnostics,
            native::youtube_access::youtube_access,
            updates::publisher_update,
            commands::load_settings,
            commands::save_settings,
            commands::save_theme,
            window::set_window_mode,
            publisher_commands::publisher_snapshot,
            publisher_commands::publisher_source_network,
            publisher_commands::publisher_download_login,
            publisher_commands::publisher_catalog_probe,
            publisher_commands::youtube_workspace_login,
            publisher_commands::publisher_publish_preflight,
            publisher_commands::preview_task_publish,
            publisher_commands::confirm_task_publish,
            publisher_commands::publish_manual_tasks,
            publisher_commands::publisher_automation,
            publisher_commands::publisher_publication,
            publisher_commands::publisher_resource_query,
            publisher_commands::publisher_resource_cancel,
            publisher_commands::publisher_resource_open_source,
            publisher_commands::platform_billing,
            publisher_commands::publisher_billing,
            publisher_commands::publisher_open_payment,
            publisher_commands::platform_commerce,
            publisher_commands::open_local_ai,
            publisher_commands::publisher_save_services,
            publisher_commands::publisher_import_ai_connection,
            publisher_commands::publisher_clear_api_key,
            publisher_commands::publisher_check_ai_service,
            publisher_commands::publisher_list_ai_models,
            publisher_commands::platform_status,
            publisher_commands::platform_verification,
            publisher_commands::platform_register,
            publisher_commands::platform_reset,
            publisher_commands::platform_login,
            publisher_commands::platform_refresh,
            publisher_commands::platform_license_status,
            publisher_commands::platform_recovery_code,
            publisher_commands::platform_recovery_confirm,
            publisher_commands::platform_import_license,
            publisher_commands::platform_logout,
            publisher_commands::claim_legacy,
            publisher_commands::claim_legacy_folder,
            publisher_commands::save_job,
            publisher_commands::archive_jobs,
            publisher_commands::choose_local_video_directory,
            publisher_commands::local_video_inbox,
            publisher_commands::import_local_candidates,
            publisher_commands::ignore_local_videos,
            publisher_commands::deletion_preview,
            publisher_commands::retained_upload_deletion_preview,
            publisher_commands::delete_jobs_retaining_upload,
            publisher_commands::delete_jobs,
            publisher_commands::deleted_jobs,
            publisher_commands::retry_deleted_cleanup,
            publisher_commands::reselect_video,
            publisher_commands::save_branding_draft,
            publisher_commands::publisher_channel_profile,
            publisher_commands::pause,
            publisher_commands::add_link,
            publisher_commands::add_demo,
            publisher_commands::scan_channel,
            publisher_commands::run_job,
            publisher_commands::run_batch,
            google_commands::configure_google,
            google_commands::save_google_client,
            google_commands::select_google_application,
            google_commands::start_google_setup,
            google_commands::cancel_google_setup,
            google_commands::open_google_step,
            google_commands::open_google_guide,
            google_commands::check_services,
            google_commands::sync_google_status,
            google_commands::connect_google,
            google_commands::reopen_google_authorization,
            google_commands::cancel_google_authorization,
            google_commands::refresh_channels,
            google_commands::select_channel,
            google_commands::rename_google,
            google_commands::disconnect_google,
            google_commands::remove_google,
            google_commands::inspect_recovery,
            google_commands::bind_recovery,
            google_commands::reset_upload,
            google_commands::open_youtube,
            google_commands::open_source_verification,
            google_commands::open_channel_branding,
            google_commands::generate_branding,
            google_commands::cancel_branding,
            google_commands::preview_branding,
            google_commands::open_branding_folder,
            publisher_commands::import_videos,
            publisher_commands::choose_output,
            publisher_commands::open_folder,
            publisher_commands::export_job,
            publisher_commands::choose_image,
            publisher_commands::preview,
            publisher_commands::preview_original
        ])
        .run(context);
    if let Err(error) = result {
        diagnostics::Diagnostics::record("desktop_startup_failed", &error);
        std::process::exit(1);
    }
}
