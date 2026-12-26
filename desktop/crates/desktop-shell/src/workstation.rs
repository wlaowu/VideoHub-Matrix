//! Explicit debug entry. The default app has no command handler or background worker.
use serde_json::{Value, json};
use std::path::PathBuf;
use tauri::{
    Manager, State, WebviewWindow, Wry,
    async_runtime::Mutex,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};
use videohub_matrix_daemon::Client;

struct Workstation {
    client: Client,
    program: PathBuf,
    exiting: bool,
}

impl Workstation {
    async fn dispatch(
        &mut self,
        command: Value,
        connect: bool,
        instance_id: Option<&str>,
    ) -> Result<Value, String> {
        if self.exiting {
            return Err("shutdownPending".into());
        }
        let snapshot = if connect {
            if command != json!({"type":"snapshot"}) || instance_id.is_some() {
                return Err("invalid".into());
            }
            self.client.connect_or_launch(&self.program).await?
        } else {
            if instance_id.is_none() || instance_id != self.client.instance_id() {
                return Err("sessionChanged".into());
            }
            self.client.request(command).await?
        };
        // Never expose the private pipe address or the authentication token.
        Ok(json!({
            "workspaceId": self.client.workspace_id().ok_or("protocol")?,
            "instanceId": self.client.instance_id().ok_or("protocol")?,
            "version": snapshot.version,
            "tasks": snapshot.tasks,
        }))
    }

    async fn quit(&mut self) -> Result<(), String> {
        self.client.shutdown_if_running().await?;
        self.exiting = true;
        Ok(())
    }
}

type Session = Mutex<Workstation>;

fn allowed_origin(url: &tauri::Url, dev_url: Option<&tauri::Url>) -> bool {
    matches!(
        url.origin().ascii_serialization().as_str(),
        "http://tauri.localhost" | "tauri://localhost"
    ) || dev_url.is_some_and(|dev| {
        dev.scheme() == "http"
            && dev.host_str() == Some("127.0.0.1")
            && url.origin() == dev.origin()
    })
}

#[tauri::command]
async fn workstation(
    window: WebviewWindow,
    state: State<'_, Session>,
    command: Value,
    connect: Option<bool>,
    instance_id: Option<String>,
) -> Result<Value, String> {
    let url = window.url().map_err(|_| "unavailable")?;
    if window.label() != "main" || !allowed_origin(&url, window.config().build.dev_url.as_ref()) {
        return Err("invalid".into());
    }
    state
        .lock()
        .await
        .dispatch(command, connect.unwrap_or(false), instance_id.as_deref())
        .await
}

pub fn configure(builder: tauri::Builder<Wry>) -> std::io::Result<tauri::Builder<Wry>> {
    let program =
        std::env::current_exe()?.with_file_name(concat!(env!("CARGO_PKG_NAME"), "-daemon.exe"));
    // This namespace belongs only to the opt-in development workspace.
    let directory = std::env::temp_dir().join("VideoHub-Matrix-Workstation-Lab-v1");
    let session = Mutex::new(Workstation {
        client: Client::new(directory),
        program,
        exiting: false,
    });
    Ok(builder
        .manage(session)
        .invoke_handler(tauri::generate_handler![workstation])
        .append_invoke_initialization_script(
            ";if (window === window.top) window.location.hash = 'workstation';",
        )
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window.hide().is_ok()
            {
                api.prevent_close();
            }
        }))
}

fn restore(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn report_incomplete_exit(app: &tauri::AppHandle) {
    restore(app);
    #[cfg(windows)]
    if let Some(window) = app.get_webview_window("main")
        && let Ok(hwnd) = window.hwnd()
    {
        use windows_sys::{
            Win32::UI::WindowsAndMessaging::{MB_ICONWARNING, MB_OK, MessageBoxW},
            core::w,
        };
        unsafe {
            MessageBoxW(
                hwnd.0,
                w!("尚未确认模拟后台已停止，窗口已保留。请核对连接和任务状态，再从托盘重试退出。"),
                w!("工作站未完全退出"),
                MB_ICONWARNING | MB_OK,
            );
        }
    }
}

pub fn install_tray(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "restore", "打开工作站", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出窗口和模拟后台", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut builder = TrayIconBuilder::new()
        .tooltip("VideoHub Matrix · 工作站验证")
        .menu(&menu);
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, event| match event.id().as_ref() {
            "restore" => restore(app),
            "quit" => {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let state = handle.state::<Session>();
                    let result = state.lock().await.quit().await;
                    match result {
                        Ok(()) => handle.exit(0),
                        Err(_) => {
                            eprintln!("[workstation] shutdown not confirmed");
                            report_incomplete_exit(&handle);
                        }
                    }
                });
            }
            _ => (),
        })
        .build(app)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workstation_accepts_only_the_configured_loopback_origin_or_embedded_window() {
        let url = |address| tauri::Url::parse(address).unwrap();
        let dev = url("http://127.0.0.1:5297");
        assert!(allowed_origin(
            &url("http://127.0.0.1:5297/#workstation"),
            Some(&dev)
        ));
        assert!(allowed_origin(&url("http://tauri.localhost/"), None));
        for other in [
            "http://127.0.0.1:5197",
            "https://127.0.0.1:5297",
            "http://localhost:5297",
            "https://example.invalid/",
        ] {
            assert!(!allowed_origin(&url(other), Some(&dev)));
        }
        assert!(!allowed_origin(&dev, None));
        let remote = url("https://example.invalid");
        assert!(!allowed_origin(&remote, Some(&remote)));
    }

    fn offline() -> Workstation {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        Workstation {
            client: Client::new(dir.clone()),
            program: dir.join("missing.exe"),
            exiting: false,
        }
    }

    #[test]
    fn shell_rejects_unbound_controls_and_mixed_handshakes() {
        tauri::async_runtime::block_on(async {
            let mut lab = offline();
            let snapshot = json!({"type":"snapshot"});
            let quit = json!({"type":"shutdown"});
            assert_eq!(
                lab.dispatch(quit.clone(), true, None).await.unwrap_err(),
                "invalid"
            );
            assert_eq!(
                lab.dispatch(quit, false, None).await.unwrap_err(),
                "sessionChanged"
            );
            assert_eq!(
                lab.dispatch(snapshot.clone(), false, Some("old"))
                    .await
                    .unwrap_err(),
                "sessionChanged"
            );
            assert_eq!(
                lab.dispatch(snapshot.clone(), true, Some("old"))
                    .await
                    .unwrap_err(),
                "invalid"
            );
            assert_eq!(
                lab.dispatch(snapshot, true, None).await.unwrap_err(),
                "workerMissing"
            );
        });
    }

    #[test]
    fn only_a_confirmed_exit_blocks_new_connections() {
        tauri::async_runtime::block_on(async {
            let mut lab = offline();
            let dir = lab.program.parent().unwrap().to_owned();
            std::fs::create_dir(&dir).unwrap();
            let error = lab.quit().await.unwrap_err();
            std::fs::remove_dir(&dir).unwrap();
            assert_eq!(error, "shutdownPending");
            assert!(!lab.exiting);
            lab.quit().await.unwrap();
            assert!(lab.exiting);
            assert_eq!(
                lab.dispatch(json!({"type":"snapshot"}), true, None)
                    .await
                    .unwrap_err(),
                "shutdownPending"
            );
        });
    }
}
