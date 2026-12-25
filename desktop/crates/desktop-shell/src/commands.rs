use crate::diagnostics::{CommandFailure, CommandTrace, log_command};
use tauri::Manager;
use videobuddy_youtube_core::settings::{Settings, SettingsStore, Theme};

#[derive(serde::Serialize)]
pub struct CommandError {
    pub(super) code: &'static str,
    #[serde(skip)]
    pub(super) diagnostic: Option<String>,
}

impl CommandFailure for CommandError {
    fn code(&self) -> &str {
        self.code
    }
    fn diagnostic(&self) -> Option<&str> {
        self.diagnostic.as_deref()
    }
}

#[tauri::command]
pub async fn save_theme(
    trace: CommandTrace,
    app: tauri::AppHandle,
    theme: Theme,
) -> Result<Settings, CommandError> {
    log_command!(async trace, {
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<SettingsStore>()
                .save_theme(theme)
                .map_err(|error| {
                    CommandError {
                        code: "SETTINGS_SAVE_FAILED",
                    diagnostic: Some(error.to_string()),
                    }
                })
        })
        .await
        .map_err(|error| CommandError {
            code: "OPERATION_FAILED",
            diagnostic: Some(error.to_string()),
        })?
    })
}

#[tauri::command]
pub async fn load_settings(
    trace: CommandTrace,
    app: tauri::AppHandle,
) -> Result<Settings, CommandError> {
    log_command!(async trace, {
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<SettingsStore>().load().map_err(|error| {
                CommandError {
                    code: "SETTINGS_READ_FAILED",
                    diagnostic: Some(error.to_string()),
                }
            })
        })
        .await
        .map_err(|error| CommandError {
            code: "OPERATION_FAILED",
            diagnostic: Some(error.to_string()),
        })?
    })
}

#[tauri::command]
pub async fn save_settings(
    trace: CommandTrace,
    app: tauri::AppHandle,
    settings: Settings,
) -> Result<Settings, CommandError> {
    log_command!(async trace, {
        if settings.validate().is_err() {
            return Err(CommandError {
                code: "INVALID_SETTINGS",
                diagnostic: None,
            });
        }
        tauri::async_runtime::spawn_blocking(move || {
            app.state::<SettingsStore>()
                .save(settings)
                .map_err(|error| {
                    CommandError {
                        code: "SETTINGS_SAVE_FAILED",
                    diagnostic: Some(error.to_string()),
                    }
                })
        })
        .await
        .map_err(|error| CommandError {
            code: "OPERATION_FAILED",
            diagnostic: Some(error.to_string()),
        })?
    })
}
