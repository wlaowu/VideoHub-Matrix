use super::{CommandTrace, Diagnostics, Event, emit, log_command};
use crate::native::{open, publisher::PublisherState};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::Manager;
use videobuddy_youtube_core::{
    publisher::{Error, Result},
    settings::SettingsStore,
};

#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum FrontendEvent {
    WindowError,
    UnhandledRejection,
    ReactBoundary,
}

#[derive(Default)]
pub(crate) struct FrontendRate(Mutex<Option<(Instant, u8)>>);

impl FrontendRate {
    fn accept(&self) -> Result<bool> {
        let mut limit = self
            .0
            .lock()
            .map_err(|e| Error::internal("frontend log limiter", e))?;
        let now = Instant::now();
        let (start, count) = limit.get_or_insert((now, 0));
        if now.duration_since(*start) >= Duration::from_secs(60) {
            (*start, *count) = (now, 0);
        }
        if *count >= 20 {
            return Ok(false);
        }
        *count += 1;
        Ok(true)
    }
}

#[tauri::command]
pub(crate) fn log_frontend_event(
    trace: CommandTrace,
    rate: tauri::State<'_, FrontendRate>,
    kind: FrontendEvent,
    error_name: String,
    frames: String,
) -> Result<()> {
    // Log admission happens before command telemetry so a noisy page cannot fill the log
    // with its own throttled reporting calls.
    if !rate.accept()? {
        trace.ignore();
        return Ok(());
    }
    log_command!(trace, {
        if frames.len() > 4096 || error_name.len() > 40 {
            return Err(Error::business(
                "frontend_event_too_large",
                "前端诊断超出长度限制。",
            ));
        }
        let error_name = match error_name.as_str() {
            "Error" | "TypeError" | "RangeError" | "SyntaxError" | "ReferenceError"
            | "URIError" | "AggregateError" | "DOMException" => error_name.as_str(),
            _ => "UnknownError",
        };
        let frames = frontend_frames(&frames);
        let mut event = Event::new("webview", "frontend_error");
        event.data = json!({ "kind": kind, "error_name": error_name });
        event.failure("frontend_error", Some(frames));
        emit(event);
        Ok(())
    })
}

fn frontend_frames(frames: &str) -> String {
    use regex::Regex;
    use std::sync::LazyLock;
    // The WebView supplies arbitrary text, including the thrown value. Preserve only app
    // script locations, with no error text, URL parameters or React props.
    static LOCATION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?m)(?:https?://(?:tauri\.localhost|localhost(?::\d+)?|127\.0\.0\.1(?::\d+)?)|tauri://localhost)(?P<file>/(?:assets|src|node_modules/\.vite)/[a-zA-Z0-9_./-]+\.(?:js|jsx|ts|tsx|mjs))(?:\?[^\s):]*)?(?P<position>:\d{1,7}:\d{1,7})"
    ).unwrap()
    });
    LOCATION
        .captures_iter(frames)
        .take(20)
        .map(|capture| format!("{}{}", &capture["file"], &capture["position"]))
        .collect::<Vec<_>>()
        .join("\n")
}

fn logger() -> Result<&'static Diagnostics> {
    Diagnostics::get()
        .ok_or_else(|| Error::business("diagnostics_unavailable", "运行日志暂不可用。"))
}

#[tauri::command]
pub(crate) async fn open_log_directory(trace: CommandTrace) -> Result<()> {
    log_command!(async trace, {
        tauri::async_runtime::spawn_blocking(|| {
            let logs = logger()?;
            logs.ensure_directory()?;
            open::open(logs.directory.as_os_str())
        }).await.map_err(|e| Error::internal("open diagnostics directory", e))?
    })
}

#[tauri::command]
pub(crate) async fn export_diagnostics(trace: CommandTrace, app: tauri::AppHandle) -> Result<bool> {
    log_command!(async trace, {
        tauri::async_runtime::spawn_blocking(move || {
            let logs = logger()?;
            let mut dialog = rfd::FileDialog::new().set_title("保存客服诊断包");
            if let Some(window) = app.get_webview_window("main") {
                dialog = dialog.set_parent(&window);
            }
            let Some(destination) = dialog
                .add_filter("ZIP", &["zip"])
                .set_file_name(format!("VideoHub-diagnostics-{}.zip", chrono::Local::now().format("%Y%m%d-%H%M%S")))
                .save_file()
            else {
                return Ok(false);
            };
            let settings = match app.state::<SettingsStore>().load() {
                Ok(settings) => json!({
                    "schema_version": settings.schema_version,
                    "theme": settings.theme,
                }),
                Err(error) => {
                    Diagnostics::record("diagnostic_settings_unavailable", &error);
                    Value::Null
                }
            };
            let state = app.state::<PublisherState>();
            let publisher = match &state.0 {
                Ok(desktop) => desktop.support_diagnostics()?,
                Err(error) => {
                    Diagnostics::record("diagnostic_workspace_unavailable", error);
                    None
                }
            };
            let (workspace, tasks) = publisher.unzip();
            logs.export(&destination, json!({ "application": settings, "workspace": workspace }), &tasks.unwrap_or_default())
                .map_err(|error| {
                    let mut failure = Error::business("diagnostic_export_failed", "诊断包未能保存。请选择一个新的 ZIP 文件名，并检查磁盘空间和目录权限后重试。");
                    failure.diagnostic = Some(error.to_string());
                    failure
                })?;
            Ok(true)
        }).await.map_err(|error| Error::internal("export diagnostics worker", error))?
    })
}
