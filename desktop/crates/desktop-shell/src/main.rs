#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(all(
    feature = "native-station",
    not(all(test, debug_assertions, feature = "workstation-lab"))
))]
mod device;
mod identity;
mod single_instance;
#[cfg(all(test, debug_assertions, feature = "workstation-lab"))]
mod workstation;

use identity::APP_IDENTIFIER;
use tauri::Manager;
use videohub_matrix_core::diagnostic_events::{self, Event};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let context = identity::context()?;
    let Some(_guard) = single_instance::acquire()? else {
        return Ok(());
    };
    // Keep diagnostics local and omit payloads, paths and user data.
    diagnostic_events::set_sink(|event| eprintln!("[{}] {}", event.module, event.name));
    let builder = tauri::Builder::default();
    #[cfg(all(
        feature = "native-station",
        not(all(test, debug_assertions, feature = "workstation-lab"))
    ))]
    let builder = device::configure(builder)?;
    #[cfg(all(test, debug_assertions, feature = "workstation-lab"))]
    let builder = workstation::configure(builder)?;
    builder
        .setup(|app| {
            let window = app
                .get_webview_window("main")
                .ok_or_else(|| std::io::Error::other("应用主窗口未创建"))?;
            single_instance::register_window(&window)?;
            #[cfg(all(test, debug_assertions, feature = "workstation-lab"))]
            workstation::install_tray(app)?;
            diagnostic_events::emit(Event::new("desktop", "ready"));
            Ok(())
        })
        .run(context)?;
    Ok(())
}
