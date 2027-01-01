#[cfg(debug_assertions)]
use tauri::Manager;
use tauri::{State, WebviewWindow, Wry};
use videohub_matrix_daemon::pairing::{Action, Host, ProfileCommand, View};

fn check_window(window: &WebviewWindow) -> Result<(), String> {
    let origin = window
        .url()
        .map_err(|_| "invalid")?
        .origin()
        .ascii_serialization();
    let embedded = matches!(
        origin.as_str(),
        "http://tauri.localhost" | "tauri://localhost"
    );
    let allowed = embedded;
    #[cfg(debug_assertions)]
    let allowed = allowed
        || tauri::is_dev()
            && window.config().build.dev_url.as_ref().is_some_and(|u| {
                u.scheme() == "http"
                    && u.host_str() == Some("127.0.0.1")
                    && u.origin().ascii_serialization() == origin
            });
    if window.label() != "main" || !allowed {
        return Err("invalid".into());
    }
    Ok(())
}

#[tauri::command]
async fn device_status(
    window: WebviewWindow,
    state: State<'_, Host>,
    action: Action,
    stamp: Option<String>,
) -> Result<View, String> {
    check_window(&window)?;
    state.dispatch(action, stamp).await
}

#[tauri::command]
async fn station_profile(
    window: WebviewWindow,
    state: State<'_, Host>,
    stamp: String,
    command: ProfileCommand,
) -> Result<View, String> {
    check_window(&window)?;
    state.station_profile(&stamp, command).await
}

#[tauri::command]
async fn collection_action(
    window: WebviewWindow,
    state: State<'_, Host>,
    stamp: String,
    command: serde_json::Value,
) -> Result<videohub_matrix_daemon::pairing::CollectionView, String> {
    check_window(&window)?;
    state.collection_action(&stamp, command).await
}

pub fn configure(builder: tauri::Builder<Wry>) -> std::io::Result<tauri::Builder<Wry>> {
    let Some(host) = Host::configured()? else {
        return Ok(builder);
    };
    // Failure to launch is recoverable from the native status page.
    if host.launch().is_err() {
        eprintln!("[device] unavailable");
    }
    Ok(builder
        .manage(host)
        .invoke_handler(tauri::generate_handler![
            device_status,
            collection_action,
            station_profile
        ])
        .append_invoke_initialization_script(
            ";if(window===window.top)window.__MATRIX_STATION__=true;",
        ))
}
