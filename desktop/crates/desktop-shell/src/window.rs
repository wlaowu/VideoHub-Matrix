use crate::{
    commands::CommandError,
    diagnostics::{CommandTrace, log_command},
};
use std::sync::Mutex;
use tauri::{LogicalSize, Manager};

#[derive(Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum WindowMode {
    Auth,
    #[serde(rename = "auth-expanded")]
    AuthExpanded,
    Workspace,
}

pub(super) struct WindowState(Mutex<Option<WindowMode>>);
impl Default for WindowState {
    fn default() -> Self {
        Self(Mutex::new(None))
    }
}

#[tauri::command]
pub(super) fn set_window_mode(
    trace: CommandTrace,
    window: tauri::WebviewWindow,
    mode: WindowMode,
) -> Result<(), CommandError> {
    log_command!(trace, {
        let state = window.state::<WindowState>();
        let mut current = state.0.lock().map_err(|error| CommandError {
            code: "WINDOW_STATE_FAILED",
            diagnostic: Some(error.to_string()),
        })?;
        if *current == Some(mode) {
            return Ok(());
        }
        let result = (|| -> tauri::Result<()> {
            if window.is_maximized()? {
                window.unmaximize()?;
            }
            let (width, height, min_width, min_height, fixed) = match mode {
                WindowMode::Auth => (480.0_f64, 460.0_f64, 480.0_f64, 460.0_f64, true),
                WindowMode::AuthExpanded => (600.0, 660.0, 480.0, 520.0, false),
                WindowMode::Workspace => (1280.0, 900.0, 760.0, 560.0, false),
            };
            let (available_width, available_height) = window
                .current_monitor()?
                .map(|monitor| {
                    let area = monitor.work_area();
                    (
                        f64::from(area.size.width) / monitor.scale_factor(),
                        f64::from(area.size.height) / monitor.scale_factor(),
                    )
                })
                .unwrap_or((width, height));
            let min_width = min_width.min(available_width);
            let min_height = min_height.min(available_height);
            let target_width = width.min(available_width).max(min_width);
            let target_height = height.min(available_height).max(min_height);
            let target_size = LogicalSize::new(target_width, target_height);

            window.set_resizable(true)?;
            window.set_max_size(None::<LogicalSize<f64>>)?;
            window.set_min_size(Some(LogicalSize::new(min_width, min_height)))?;
            if fixed {
                window.set_max_size(Some(target_size))?;
            }
            window.set_size(target_size)?;
            window.set_maximizable(!fixed)?;
            window.set_resizable(!fixed)?;
            window.set_shadow(true)?;
            window.center()?;
            Ok(())
        })();
        result.map_err(|error| CommandError {
            code: "WINDOW_STATE_FAILED",
            diagnostic: Some(error.to_string()),
        })?;
        *current = Some(mode);
        Ok(())
    })
}
