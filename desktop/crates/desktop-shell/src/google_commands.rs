use crate::diagnostics::{CommandTrace, log_command};
use crate::publisher_commands::run;
use tauri::Manager;
use videobuddy_youtube_core::publisher::GoogleSetupStatus;
use videobuddy_youtube_core::publisher::{
    AuthorizationStatus, BrandingAction, BrandingDecision, BrandingImage, Channel,
    ConnectionReport, Error, PublisherDesktop, RecoveryInspection, Result,
};
#[tauri::command]
pub async fn open_google_guide(trace: CommandTrace, app: tauri::AppHandle) -> Result<()> {
    log_command!(async trace, {
        run(
            app,
            PublisherDesktop::open_google_guide,
        )
        .await
    })
}
#[tauri::command]
pub async fn start_google_setup(
    trace: CommandTrace,
    app: tauri::AppHandle,
    project: String,
) -> Result<GoogleSetupStatus> {
    log_command!(async trace, {
        run(app, move |p| {
            p.start_google_setup(&project)
        })
        .await
    })
}
#[tauri::command]
pub async fn cancel_google_setup(
    trace: CommandTrace,
    app: tauri::AppHandle,
    request: Option<String>,
) -> Result<GoogleSetupStatus> {
    log_command!(async trace, {
        run(app, move |p| {
            p.cancel_google_setup(request.as_deref())
        })
        .await
    })
}
#[tauri::command]
pub async fn open_google_step(
    trace: CommandTrace,
    app: tauri::AppHandle,
    step: String,
    project: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.open_google_step(&step, &project)
        })
        .await
    })
}
#[tauri::command]
pub async fn save_google_client(
    trace: CommandTrace,
    app: tauri::AppHandle,
    client_id: String,
    client_secret: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.save_google_client(&client_id, &client_secret)
        })
        .await
    })
}
#[tauri::command]
pub async fn select_google_application(
    trace: CommandTrace,
    app: tauri::AppHandle,
    client_id: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.select_google_application(&client_id)
        })
        .await
    })
}
#[tauri::command]
pub async fn configure_google(trace: CommandTrace, app: tauri::AppHandle) -> Result<bool> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.configure_google(|| {
                let Some(path) = rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("选择 Google 桌面应用配置")
                    .add_filter("Google 桌面应用配置", &["json"])
                    .pick_file()
                else {
                    return Ok(None);
                };
                use std::io::Read;
                let mut bytes = Vec::new();
                std::fs::File::open(path)?
                    .take(32769)
                    .read_to_end(&mut bytes)?;
                Ok(Some(bytes))
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn check_services(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<ConnectionReport> {
    log_command!(async trace, {
        run(app, PublisherDesktop::check_services).await
    })
}
#[tauri::command]
pub async fn sync_google_status(
    trace: CommandTrace,
    app: tauri::AppHandle,
    enabled: Option<bool>,
) -> Result<String> {
    log_command!(async trace, {
        run(app, move |p| {
            p.sync_google_status(enabled)
        })
        .await
    })
}
#[tauri::command]
pub async fn connect_google(
    trace: CommandTrace,
    app: tauri::AppHandle,
    account: String,
    application: String,
) -> Result<AuthorizationStatus> {
    log_command!(async trace, {
        run(app, move |p| {
            p.connect_google(&account, &application)
        })
        .await
    })
}
#[tauri::command]
pub async fn reopen_google_authorization(trace: CommandTrace, app: tauri::AppHandle) -> Result<()> {
    log_command!(async trace, {
        run(app, PublisherDesktop::reopen_google).await
    })
}
#[tauri::command]
pub async fn cancel_google_authorization(
    trace: CommandTrace,
    app: tauri::AppHandle,
    attempt: Option<String>,
) -> Result<bool> {
    log_command!(async trace, {
        run(app, move |p| {
            p.cancel_google(attempt.as_deref())
        })
        .await
    })
}
#[tauri::command]
pub async fn refresh_channels(trace: CommandTrace, app: tauri::AppHandle) -> Result<Vec<Channel>> {
    log_command!(async trace, {
        run(app, PublisherDesktop::refresh_channels).await
    })
}
#[tauri::command]
pub async fn select_channel(
    trace: CommandTrace,
    app: tauri::AppHandle,
    channel: String,
    account: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.select_channel(&channel, &account)
        })
        .await
    })
}
#[tauri::command]
pub async fn rename_google(
    trace: CommandTrace,
    app: tauri::AppHandle,
    account: String,
    label: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.rename_google(&account, &label)
        })
        .await
    })
}
#[tauri::command]
pub async fn disconnect_google(
    trace: CommandTrace,
    app: tauri::AppHandle,
    account: Option<String>,
    revoke: bool,
) -> Result<String> {
    log_command!(async trace, {
        run(app, move |p| {
            p.disconnect_google(account.as_deref(), revoke)
        })
        .await
    })
}
#[tauri::command]
pub async fn remove_google(
    trace: CommandTrace,
    app: tauri::AppHandle,
    account: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| p.remove_google(&account)).await
    })
}
#[tauri::command]
pub async fn inspect_recovery(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    video: String,
) -> Result<RecoveryInspection> {
    log_command!(async trace, {
        run(app, move |p| {
            p.inspect_recovery(&id, &video)
        })
        .await
    })
}
#[tauri::command]
pub async fn bind_recovery(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    ticket: String,
) -> Result<String> {
    log_command!(async trace, {
        run(app, move |p| p.bind_recovery(&id, &ticket)).await
    })
}
#[tauri::command]
pub async fn reset_upload(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    title: String,
    absent: bool,
) -> Result<String> {
    log_command!(async trace, {
        run(app, move |p| {
            p.reset_upload(&id, &title, absent)
        })
        .await
    })
}
#[tauri::command]
pub async fn open_source_verification(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    session_scope: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            let home = p.source_verification_url(&id, &session_scope)?;
            crate::native::open::open(std::ffi::OsStr::new(home)).map_err(|_| {
                Error::business("open_failed", "无法打开 YouTube，请检查默认浏览器设置后重试。")
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn open_youtube(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: Option<String>,
    cancel_attempt: Option<String>,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            crate::native::open::open(std::ffi::OsStr::new(
                &p.youtube_url(id.as_deref(), cancel_attempt.as_deref())?,
            ))
        })
        .await
    })
}
#[tauri::command]
pub async fn open_channel_branding(
    trace: CommandTrace,
    app: tauri::AppHandle,
    channel_id: Option<String>,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            crate::native::open::open(std::ffi::OsStr::new(
                &p.channel_branding_url(channel_id.as_deref())?,
            ))
        })
        .await
    })
}
#[tauri::command]
pub async fn generate_branding(
    trace: CommandTrace,
    app: tauri::AppHandle,
    name: String,
    style: String,
    asset: BrandingAction,
    decision: Option<BrandingDecision>,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.generate_branding_with_decision(&name, &style, asset, decision)
        })
        .await
    })
}
#[tauri::command]
pub async fn cancel_branding(trace: CommandTrace, app: tauri::AppHandle) -> Result<()> {
    log_command!(async trace, {
        run(app, PublisherDesktop::cancel_branding).await
    })
}
#[tauri::command]
pub async fn preview_branding(
    trace: CommandTrace,
    app: tauri::AppHandle,
    asset: BrandingImage,
) -> Result<Option<String>> {
    log_command!(async trace, {
        run(app, move |p| p.preview_branding(asset)).await
    })
}
#[tauri::command]
pub async fn open_branding_folder(trace: CommandTrace, app: tauri::AppHandle) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            crate::native::open::open(p.branding_folder()?.as_os_str())
        })
        .await
    })
}
