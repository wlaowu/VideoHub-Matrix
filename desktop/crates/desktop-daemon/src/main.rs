use std::{env, path::PathBuf, process::ExitCode};

// The standalone CLI must enforce the same development boundary as the shell.
fn main() -> ExitCode {
    let args = env::args_os().skip(1).collect::<Vec<_>>();
    if let [flag] = &args[..]
        && flag == "--station"
    {
        return run_device(None);
    }
    if !cfg!(debug_assertions) {
        return ExitCode::from(2);
    }
    let [flag, root] = &args[..] else {
        return ExitCode::from(2);
    };
    let path = PathBuf::from(root);
    #[cfg(debug_assertions)]
    if flag == "--station-lab" && path.is_absolute() {
        return run_device(Some(path));
    }
    if flag != "--lab" || !path.is_absolute() {
        return ExitCode::from(2);
    }
    run_lab(path)
}

#[tokio::main(flavor = "current_thread")]
async fn run_device(_lab: Option<PathBuf>) -> ExitCode {
    use videohub_matrix_daemon::pairing;
    #[cfg(debug_assertions)]
    if let Some(path) = _lab {
        return match pairing::isolated(&path).await {
            Ok(()) => ExitCode::SUCCESS,
            Err(_) => ExitCode::FAILURE,
        };
    }
    match pairing::installed().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(_) => ExitCode::FAILURE,
    }
}
#[tokio::main(flavor = "current_thread")]
async fn run_lab(path: PathBuf) -> ExitCode {
    tracing_subscriber::fmt()
        .without_time()
        .with_target(false)
        .init();
    match videohub_matrix_daemon::serve(&path).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            tracing::error!(event="unavailable", reason=?err.kind());
            use std::io::ErrorKind;
            ExitCode::from(match err.kind() {
                ErrorKind::NotFound => videohub_matrix_daemon::MISSING_STORE,
                ErrorKind::InvalidData | ErrorKind::PermissionDenied => {
                    videohub_matrix_daemon::INVALID_STORE
                }
                ErrorKind::WouldBlock => videohub_matrix_daemon::IN_USE,
                ErrorKind::ResourceBusy => videohub_matrix_daemon::BUSY_STORE,
                _ => 1,
            })
        }
    }
}
