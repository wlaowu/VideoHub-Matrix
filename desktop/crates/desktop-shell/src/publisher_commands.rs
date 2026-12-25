use crate::diagnostics::{CommandTrace, log_command};
use crate::native::publisher::PublisherState;
use serde::Serialize;
use serde_json::Value;
use tauri::Manager;
use videobuddy_youtube_core::publisher as core;
use videobuddy_youtube_core::publisher::{
    AccountStatus, ClaimResult, Error, Job, JobEdit, LogoutResult, PublisherDesktop,
    PublisherSnapshot, Result,
};

pub(super) async fn run<T: Serialize + Send + 'static>(
    app: tauri::AppHandle,
    call: impl FnOnce(&PublisherDesktop) -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<PublisherState>();
        state.0.as_ref().map_err(Clone::clone).and_then(call)
    })
    .await
    .map_err(|_| Error::business("operation_failed", "操作未完成，请重试。"))?
}
#[tauri::command]
pub async fn publisher_snapshot(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<PublisherSnapshot> {
    log_command!(async trace, {
        run(app, PublisherDesktop::snapshot).await
    })
}
#[tauri::command]
pub async fn publisher_download_login(
    trace: CommandTrace,
    app: tauri::AppHandle,
    session_scope: String,
    action: crate::native::download_login::Action,
) -> Result<crate::native::download_login::Status> {
    use crate::native::download_login;
    log_command!(async trace, {
        let window = app.get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |publisher| {
            download_login::configure(publisher, &session_scope, action, || {
                let dialog = rfd::FileDialog::new().set_parent(&window);
                if action == download_login::Action::ChooseFirefox {
                    dialog.set_title("选择 Firefox 安装目录中的 firefox.exe")
                        .add_filter("Firefox 程序", &["exe"]).pick_file()
                } else {
                    dialog.set_title("选择本人的 YouTube Cookie 文件")
                        .add_filter("Netscape Cookie 文件", &["txt"]).pick_file()
                }
            })
        }).await
    })
}
#[tauri::command]
pub async fn publisher_source_network(
    trace: CommandTrace,
    app: tauri::AppHandle,
    session_scope: String,
    probe: bool,
) -> Result<crate::native::source_network::Report> {
    use crate::native::source_network::{Report, checks};
    log_command!(async trace, {
        let scope = session_scope.clone();
        let context = run(app.clone(), move |p| p.source_network_context(&scope)).await?;
        if !probe {
            return Ok(Report {context, checks: None});
        }
        // Never hold a workspace lock during proxy discovery or HTTP.
        let measured = checks(&context.proxy).await?;
        let current = run(app, move |p| p.source_network_context(&session_scope)).await?;
        if current.proxy != context.proxy {
            return Err(Error::business("network_changed", "网络设置已变化，请重新检测。"));
        }
        Ok(Report {context: current, checks: Some(measured)})
    })
}
#[tauri::command]
pub async fn publisher_catalog_probe(
    trace: CommandTrace,
    app: tauri::AppHandle,
    scope: String,
    theater: core::Theater,
    id: String,
    request: String,
    refresh: Option<bool>,
) -> Result<core::CatalogProbe> {
    log_command!(async trace, {
        static AVAILABLE: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
        // A cancelled catalog lookup may briefly outlive its page. Only the new
        // request can proceed after its own cancellation and scope checks.
        let _permit = tokio::time::timeout(std::time::Duration::from_secs(3), AVAILABLE.acquire())
            .await.ok().and_then(|permit| permit.ok())
            .ok_or_else(|| Error::business("resource_busy", "上一次抽检尚未结束。"))?;
        let report = run(app, move |p| {
            p.probe_catalog_source(&scope, theater, &request, &id, refresh.unwrap_or(false), |proxy, stop| {
                tauri::async_runtime::block_on(crate::native::source_network::catalog_site(proxy, stop))
            })
        }).await?;
        let mut event = crate::diagnostics::Event::new("publisher", "catalog_probe");
        event.data = serde_json::json!({"youtube":report.youtube, "source":report.source,"cached":report.cached});
        crate::diagnostics::emit(event);
        Ok(report)
    })
}
#[tauri::command]
pub async fn youtube_workspace_login(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<AccountStatus> {
    log_command!(async trace, {
        run(
            app,
            PublisherDesktop::youtube_workspace_login,
        )
        .await
    })
}
#[tauri::command]
pub async fn publisher_publish_preflight(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    session_scope: String,
) -> Result<core::PublishPreflight> {
    log_command!(async trace, {
        run(app, move |p| {
            p.publish_preflight(&id, &session_scope)
        })
        .await
    })
}
#[tauri::command]
pub async fn preview_task_publish(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    session_scope: String,
) -> Result<core::TaskPublishPreview> {
    log_command!(async trace, {
        run(app, move |p| p.preview_task_publish(&id, &session_scope)).await
    })
}
#[tauri::command]
pub async fn confirm_task_publish(
    trace: CommandTrace,
    app: tauri::AppHandle,
    jobs: Vec<core::TaskPublishGuard>,
    session_scope: String,
) -> Result<usize> {
    log_command!(async trace, {
        run(app, move |p| p.confirm_task_publish(&jobs, &session_scope)).await
    })
}
#[tauri::command]
pub async fn publish_manual_tasks(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
    session_scope: String,
) -> Result<usize> {
    log_command!(async trace, {
        run(app, move |p| p.publish_manual_tasks(ids, &session_scope)).await
    })
}
#[tauri::command]
pub async fn publisher_channel_profile(
    trace: CommandTrace,
    app: tauri::AppHandle,
    command: core::ChannelProfileCommand,
) -> Result<Option<core::ChannelProfileDraft>> {
    log_command!(async trace, {
        run(app, move |p| p.channel_profile(command)).await
    })
}
#[tauri::command]
pub async fn publisher_billing(
    trace: CommandTrace,
    app: tauri::AppHandle,
    command: videobuddy_youtube_core::publisher::PublisherBillingCommand,
) -> Result<Value> {
    log_command!(async trace, {
        run(app, move |p| {
            p.publisher_billing(command)
        })
        .await
    })
}
#[tauri::command]
pub async fn publisher_open_payment(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.open_publisher_payment(id, |url| {
                crate::native::open::open(std::ffi::OsStr::new(url))
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_billing(
    trace: CommandTrace,
    app: tauri::AppHandle,
    kind: videobuddy_youtube_core::publisher::BillingKind,
    cursor: Option<Value>,
) -> Result<videobuddy_youtube_core::publisher::AccountRecords> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_billing(kind, cursor)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_commerce(
    trace: CommandTrace,
    app: tauri::AppHandle,
    kind: videobuddy_youtube_core::publisher::CommerceKind,
    cursor: Option<Value>,
) -> Result<videobuddy_youtube_core::publisher::AccountRecords> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_commerce(kind, cursor)
        })
        .await
    })
}
#[tauri::command]
pub async fn open_local_ai(trace: CommandTrace, app: tauri::AppHandle) -> Result<String> {
    log_command!(async trace, {
        run(app, PublisherDesktop::open_local_ai).await
    })
}
#[tauri::command]
pub async fn publisher_save_services(
    trace: CommandTrace,
    app: tauri::AppHandle,
    fields: videobuddy_youtube_core::publisher::ServiceEdit,
    api_key: String,
    channel_keys: Option<videobuddy_youtube_core::publisher::AiChannelKeys>,
) -> Result<videobuddy_youtube_core::publisher::ServiceSettings> {
    log_command!(async trace, {
        run(app, move |p| {
            p.save_ai_services(fields, &api_key, channel_keys.unwrap_or_default())
        })
        .await
    })
}
#[tauri::command]
pub async fn publisher_import_ai_connection(
    trace: CommandTrace,
    app: tauri::AppHandle,
    configuration: String,
) -> Result<videobuddy_youtube_core::publisher::ImportedModels> {
    log_command!(async trace, {
        run(app, move |p| {
            p.import_ai_connection(&configuration)
        })
        .await
    })
}
#[tauri::command]
pub async fn publisher_clear_api_key(trace: CommandTrace, app: tauri::AppHandle) -> Result<()> {
    log_command!(async trace, {
        run(app, PublisherDesktop::clear_api_key).await
    })
}
#[tauri::command]
pub async fn publisher_check_ai_service(
    trace: CommandTrace,
    app: tauri::AppHandle,
    role: Option<videobuddy_youtube_core::publisher::AiRole>,
) -> Result<videobuddy_youtube_core::publisher::AiHealth> {
    log_command!(async trace, {
        run(app, move |desktop| desktop.check_ai_channel(role)).await
    })
}
#[tauri::command]
pub async fn publisher_list_ai_models(
    trace: CommandTrace,
    app: tauri::AppHandle,
    role: videobuddy_youtube_core::publisher::AiRole,
) -> Result<Vec<String>> {
    log_command!(async trace, {
        run(app, move |desktop| desktop.list_ai_models(role)).await
    })
}
#[tauri::command]
pub async fn platform_status(trace: CommandTrace, app: tauri::AppHandle) -> Result<AccountStatus> {
    log_command!(async trace, {
        run(app, PublisherDesktop::platform_status).await
    })
}
#[tauri::command]
pub async fn platform_verification(
    trace: CommandTrace,
    app: tauri::AppHandle,
    email: String,
    purpose: String,
) -> Result<Value> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_verification(&email, &purpose)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_register(
    trace: CommandTrace,
    app: tauri::AppHandle,
    email: String,
    password: String,
    code: String,
) -> Result<Value> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_register(&email, &password, &code)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_reset(
    trace: CommandTrace,
    app: tauri::AppHandle,
    email: String,
    password: String,
    code: String,
) -> Result<Value> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_reset(&email, &password, &code)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_login(
    trace: CommandTrace,
    app: tauri::AppHandle,
    email: String,
    password: String,
) -> Result<AccountStatus> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_login(&email, &password)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_refresh(trace: CommandTrace, app: tauri::AppHandle) -> Result<AccountStatus> {
    log_command!(async trace, {
        run(app, PublisherDesktop::platform_refresh).await
    })
}
#[tauri::command]
pub async fn platform_license_status(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<core::LicenseStatus> {
    log_command!(async trace, {
        run(
            app,
            PublisherDesktop::platform_license_status,
        )
        .await
    })
}
#[tauri::command]
pub async fn platform_recovery_code(
    trace: CommandTrace,
    app: tauri::AppHandle,
    input: core::RecoveryCredentials,
) -> Result<core::RecoveryCode> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_recovery_code(input)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_recovery_confirm(
    trace: CommandTrace,
    app: tauri::AppHandle,
    input: core::RecoveryConfirmation,
) -> Result<core::RecoveryResult> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_recovery_confirm(input)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_import_license(
    trace: CommandTrace,
    app: tauri::AppHandle,
    content: String,
    session_scope: String,
) -> Result<AccountStatus> {
    log_command!(async trace, {
        run(app, move |p| {
            p.platform_import_license(&content, &session_scope)
        })
        .await
    })
}
#[tauri::command]
pub async fn platform_logout(trace: CommandTrace, app: tauri::AppHandle) -> Result<LogoutResult> {
    log_command!(async trace, {
        run(app, PublisherDesktop::platform_logout).await
    })
}
#[tauri::command]
pub async fn claim_legacy(
    trace: CommandTrace,
    app: tauri::AppHandle,
    confirmed: bool,
) -> Result<ClaimResult> {
    log_command!(async trace, {
        run(app, move |p| p.claim_legacy(confirmed)).await
    })
}
#[tauri::command]
pub async fn claim_legacy_folder(
    trace: CommandTrace,
    app: tauri::AppHandle,
    confirmed: bool,
) -> Result<Option<ClaimResult>> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.claim_legacy_from(confirmed, || {
                Ok(rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("选择包含 workspace.sqlite3 的原工作区")
                    .pick_folder())
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn save_job(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    edit: JobEdit,
) -> Result<Job> {
    log_command!(async trace, {
        run(app, move |p| p.save_job(&id, edit)).await
    })
}
#[tauri::command]
pub async fn save_branding_draft(
    trace: CommandTrace,
    app: tauri::AppHandle,
    name: String,
    style: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.save_branding_draft(&name, &style)
        })
        .await
    })
}
#[tauri::command]
pub async fn archive_jobs(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
    archived: bool,
) -> Result<usize> {
    log_command!(async trace, {
        run(app, move |p| p.archive_jobs(ids, archived)).await
    })
}

#[tauri::command]
pub async fn deletion_preview(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
) -> Result<core::DeletePreview> {
    log_command!(async trace, {
        run(app, move |p| p.deletion_preview(ids)).await
    })
}
#[tauri::command]
pub async fn delete_jobs(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
    token: String,
    cleanup: bool,
) -> Result<core::DeleteResult> {
    log_command!(async trace, {
        run(app, move |p| {
            p.delete_jobs(ids, token, cleanup)
        })
        .await
    })
}
#[tauri::command]
pub async fn retained_upload_deletion_preview(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
) -> Result<core::DeletePreview> {
    log_command!(async trace, {
        run(app, move |p| {
            p.retained_upload_deletion_preview(ids)
        })
        .await
    })
}
#[tauri::command]
pub async fn delete_jobs_retaining_upload(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
    token: String,
) -> Result<core::DeleteResult> {
    log_command!(async trace, {
        run(app, move |p| {
            p.delete_jobs_retaining_upload(ids, token)
        })
        .await
    })
}
#[tauri::command]
pub async fn deleted_jobs(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<Vec<core::DeletedJob>> {
    log_command!(async trace, {
        run(app, core::PublisherDesktop::deleted_jobs).await
    })
}
#[tauri::command]
pub async fn retry_deleted_cleanup(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
) -> Result<core::DeletedJob> {
    log_command!(async trace, {
        run(app, move |p| {
            p.retry_deleted_cleanup(&id)
        })
        .await
    })
}
#[tauri::command]
pub async fn local_video_inbox(
    trace: CommandTrace,
    app: tauri::AppHandle,
    refresh: bool,
) -> Result<core::LocalVideoInbox> {
    log_command!(async trace, {
        run(app, move |p| {
            p.local_video_inbox(refresh)
        })
        .await
    })
}
#[tauri::command]
pub async fn ignore_local_videos(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            p.ignore_local_videos(ids)
        })
        .await
    })
}
#[tauri::command]
pub async fn import_local_candidates(
    trace: CommandTrace,
    app: tauri::AppHandle,
    request: core::LocalImportRequest,
) -> Result<Vec<Job>> {
    log_command!(async trace, {
        run(app, move |p| {
            p.import_local_candidates(request)
        })
        .await
    })
}
#[tauri::command]
pub async fn choose_local_video_directory(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<Option<core::LocalVideoInbox>> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.choose_local_video_directory(|| {
                Ok(rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("选择本地视频导入目录")
                    .pick_folder())
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn reselect_video(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
) -> Result<Option<Job>> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.reselect_video(&id, || {
                Ok(rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("重新选择本地视频")
                    .add_filter("视频文件", &["mp4", "mkv", "webm", "mov", "flv"])
                    .pick_file())
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn pause(trace: CommandTrace, app: tauri::AppHandle) -> Result<()> {
    log_command!(async trace, {
        run(app, PublisherDesktop::pause).await
    })
}
#[tauri::command]
pub async fn choose_image(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    kind: videobuddy_youtube_core::publisher::ImageKind,
) -> Result<Option<Job>> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.choose_image(&id, kind, || {
                Ok(rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("选择图片")
                    .add_filter("图片", &["jpg", "jpeg", "png", "webp"])
                    .pick_file())
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn preview(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    kind: videobuddy_youtube_core::publisher::ImageKind,
) -> Result<Option<String>> {
    log_command!(async trace, {
        run(app, move |p| p.preview(&id, kind)).await
    })
}

#[tauri::command]
pub async fn preview_original(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    kind: videobuddy_youtube_core::publisher::ImageKind,
) -> Result<Option<videobuddy_youtube_core::publisher::OriginalPreview>> {
    log_command!(async trace, {
        run(app, move |p| p.preview_original(&id, kind)).await
    })
}

#[tauri::command]
pub async fn add_link(trace: CommandTrace, app: tauri::AppHandle, url: String) -> Result<Job> {
    log_command!(async trace, {
        run(app, move |p| p.add_link(&url)).await
    })
}
#[tauri::command]
pub async fn add_demo(trace: CommandTrace, app: tauri::AppHandle) -> Result<Job> {
    log_command!(async trace, {
        run(app, PublisherDesktop::add_demo).await
    })
}
#[tauri::command]
pub async fn scan_channel(
    trace: CommandTrace,
    app: tauri::AppHandle,
    url: String,
    minimum: u64,
    limit: usize,
) -> Result<Vec<Job>> {
    log_command!(async trace, {
        run(app, move |p| {
            p.scan_channel(&url, minimum, limit)
        })
        .await
    })
}
#[tauri::command]
pub async fn run_job(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: String,
    action: videobuddy_youtube_core::publisher::Action,
    session_scope: Option<String>,
) -> Result<usize> {
    log_command!(async trace, {
        run(app, move |p| {
            p.run_job_scoped(&id, action, session_scope.as_deref())
        })
        .await
    })
}
#[tauri::command]
pub async fn run_batch(
    trace: CommandTrace,
    app: tauri::AppHandle,
    ids: Vec<String>,
    action: videobuddy_youtube_core::publisher::BatchAction,
) -> Result<usize> {
    log_command!(async trace, {
        run(app, move |p| p.run_batch(ids, action)).await
    })
}
#[tauri::command]
pub async fn import_videos(trace: CommandTrace, app: tauri::AppHandle) -> Result<Vec<Job>> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.import_videos(|| {
                Ok(rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("导入本地视频")
                    .add_filter("视频文件", &["mp4", "mkv", "webm", "mov", "flv"])
                    .pick_files()
                    .unwrap_or_default())
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn choose_output(trace: CommandTrace, app: tauri::AppHandle) -> Result<String> {
    log_command!(async trace, {
        let window = app
            .get_webview_window("main")
            .ok_or_else(|| Error::business("window_missing", "桌面窗口尚未就绪。"))?;
        run(app, move |p| {
            p.choose_output(|| {
                Ok(rfd::FileDialog::new()
                    .set_parent(&window)
                    .set_title("选择素材保存位置")
                    .pick_folder())
            })
        })
        .await
    })
}
#[tauri::command]
pub async fn open_folder(
    trace: CommandTrace,
    app: tauri::AppHandle,
    id: Option<String>,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            crate::native::open::open(p.open_folder_path(id.as_deref())?.as_os_str())
        })
        .await
    })
}
#[tauri::command]
pub async fn export_job(trace: CommandTrace, app: tauri::AppHandle, id: String) -> Result<String> {
    log_command!(async trace, {
        run(app, move |p| {
            let output = p.export_job(&id)?;
            crate::native::open::open(
                output
                    .parent()
                    .ok_or_else(|| Error::business("file_path_invalid", "导出位置无效。"))?
                    .as_os_str(),
            )?;
            Ok(output.to_string_lossy().into_owned())
        })
        .await
    })
}

#[tauri::command]
pub async fn publisher_resource_query(
    trace: CommandTrace,
    app: tauri::AppHandle,
    request: String,
    scope: String,
    query: videobuddy_youtube_core::publisher::ResourceQuery,
    cache: Option<videobuddy_youtube_core::publisher::ResourceCacheOptions>,
) -> Result<videobuddy_youtube_core::publisher::ResourceResult> {
    log_command!(async trace, {
        run(app, move |p| match cache {
            Some(options) => {
                p.resource_cached_query(&request, &scope, query, options, env!("CARGO_PKG_VERSION"))
            }
            None => p.resource_query(&request, &scope, query, env!("CARGO_PKG_VERSION")),
        })
        .await
    })
}
#[tauri::command]
pub async fn publisher_resource_cancel(
    trace: CommandTrace,
    app: tauri::AppHandle,
    request: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| p.resource_cancel(&request)).await
    })
}
#[tauri::command]
pub async fn publisher_resource_open_source(
    trace: CommandTrace,
    app: tauri::AppHandle,
    request: String,
    scope: String,
    kind: String,
    id: String,
) -> Result<()> {
    log_command!(async trace, {
        run(app, move |p| {
            use videobuddy_youtube_core::publisher::ResourceQuery;
            let query = match kind.as_str() {
                "video" => ResourceQuery::Video { id: id.clone() },
                "channel" => ResourceQuery::Channel { id: id.clone() },
                _ => return Err(Error::business("resource_input", "来源类型无效。")),
            };
            p.resource_open_source(&request, &scope, query, env!("CARGO_PKG_VERSION"), |url| {
                crate::native::open::open(std::ffi::OsStr::new(url))
            })
        })
        .await
    })
}

#[tauri::command]
pub async fn publisher_automation(
    trace: CommandTrace,
    app: tauri::AppHandle,
    command: videobuddy_youtube_core::publisher::AutomationCommand,
) -> Result<videobuddy_youtube_core::publisher::AutomationReply> {
    log_command!(async trace, {
        run(app, move |publisher| {
            publisher.automation_command(command)
        })
        .await
    })
}

#[tauri::command]
pub async fn publisher_publication(
    trace: CommandTrace,
    app: tauri::AppHandle,
    command: videobuddy_youtube_core::publisher::PublicationCommand,
) -> Result<videobuddy_youtube_core::publisher::PublicationReply> {
    log_command!(async trace, {
        run(app, move |p| {
            p.publication_command(command)
        })
        .await
    })
}
