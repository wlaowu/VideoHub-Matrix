//! A machine-wide Windows guard, independent of account, data directory and install path.
#[cfg(windows)]
mod windows {
    use sha2::{Digest, Sha256};
    use std::{io, ptr};
    use windows_sys::{
        Win32::{
            Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, HWND, LPARAM},
            System::Threading::CreateMutexW,
            UI::WindowsAndMessaging::{
                EnumWindows, GetPropW, IsIconic, MB_ICONINFORMATION, MB_OK, MB_SETFOREGROUND,
                MessageBoxW, SW_RESTORE, SetForegroundWindow, SetPropW, ShowWindow,
            },
        },
        core::w,
    };

    // All binaries of this product share this machine-wide name. Rename for each new product.
    #[cfg(not(any(feature = "native-verification", feature = "qa-installation")))]
    const NAME: *const u16 = DESKTOP_GUARD;
    #[cfg(not(any(feature = "native-verification", feature = "qa-installation")))]
    const WINDOW_PROPERTY: *const u16 = w!("VideoBuddyYouTube.Dev.Desktop.Instance.v1.Window");
    const BUILD_PROPERTY: *const u16 = w!("VideoBuddyYouTube.Desktop.Instance.v1.Build");
    #[cfg(not(feature = "qa-installation"))]
    const DESKTOP_GUARD: *const u16 = w!("Global\\VideoBuddyYouTube.Dev.Desktop.Instance.v1");
    #[cfg(not(feature = "qa-installation"))]
    const LOCAL_AI_GUARD: *const u16 =
        w!("Global\\VideoBuddyYouTube.Dev.Desktop.LocalAI.Instance.v1");
    #[cfg(feature = "qa-installation")]
    const DESKTOP_GUARD: *const u16 = w!("Global\\VideoBuddyYouTube.Product.Desktop.Instance.v1");
    #[cfg(feature = "qa-installation")]
    const LOCAL_AI_GUARD: *const u16 =
        w!("Global\\VideoBuddyYouTube.Product.Desktop.LocalAI.Instance.v1");
    #[cfg(all(feature = "qa-installation", not(feature = "native-verification")))]
    const NAME: *const u16 = DESKTOP_GUARD;
    #[cfg(all(feature = "qa-installation", not(feature = "native-verification")))]
    const WINDOW_PROPERTY: *const u16 = w!("VideoBuddyYouTube.Product.Desktop.Instance.v1.Window");
    // Acceptance builds require a validated isolated artifact directory and must
    // neither activate nor prevent a running development instance.
    #[cfg(feature = "native-verification")]
    const NAME: *const u16 = w!("Global\\VideoBuddyYouTube.Desktop.NativeVerification.v1");
    #[cfg(feature = "native-verification")]
    const WINDOW_PROPERTY: *const u16 =
        w!("VideoBuddyYouTube.Desktop.NativeVerification.v1.Window");

    pub struct Guard(HANDLE);
    impl Drop for Guard {
        fn drop(&mut self) {
            // A non-inheritable handle is held for the entire process lifetime. Windows also
            // closes it after a crash, so no stale PID file or manual unlock is needed.
            unsafe { CloseHandle(self.0) };
        }
    }

    fn build_identity(path: &std::path::Path, version: &str, debug: bool) -> usize {
        let normalized = path.to_string_lossy().replace('/', "\\").to_lowercase();
        let digest = Sha256::digest(format!("{normalized}\0{version}\0{debug}"));
        let mut bytes = [0; 8];
        bytes.copy_from_slice(&digest[..8]);
        // Zero denotes a legacy window whose installation identity cannot be verified.
        u64::from_le_bytes(bytes) as usize | 1
    }

    fn current_identity() -> io::Result<usize> {
        Ok(build_identity(
            &std::env::current_exe()?,
            env!("CARGO_PKG_VERSION"),
            cfg!(debug_assertions),
        ))
    }

    struct WindowMatch {
        expected: usize,
        found: bool,
        matching: bool,
    }

    unsafe extern "system" fn activate(window: HWND, context: LPARAM) -> i32 {
        if !unsafe { GetPropW(window, WINDOW_PROPERTY) }.is_null() {
            let context = unsafe { &mut *(context as *mut WindowMatch) };
            context.found = true;
            context.matching =
                unsafe { GetPropW(window, BUILD_PROPERTY) } as usize == context.expected;
            if !context.matching {
                return 0;
            }
            unsafe {
                if IsIconic(window) != 0 {
                    ShowWindow(window, SW_RESTORE);
                }
                SetForegroundWindow(window);
            }
            return 0;
        }
        1
    }

    fn try_guard(name: *const u16) -> io::Result<Option<Guard>> {
        let handle = unsafe { CreateMutexW(ptr::null(), 0, name) };
        if handle.is_null() {
            // Fail closed, including when another Windows user owns an inaccessible guard.
            return Err(io::Error::last_os_error());
        }
        let guard = Guard(handle);
        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            // Even a non-owner handle keeps the named object alive during installer handoff.
            drop(guard);
            return Ok(None);
        }
        Ok(Some(guard))
    }

    pub fn acquire() -> io::Result<Option<Guard>> {
        if let Some(guard) = try_guard(NAME)? {
            return Ok(Some(guard));
        }
        let mut context = WindowMatch {
            expected: current_identity()?,
            found: false,
            matching: false,
        };
        // During setup or shutdown there may be no window. Exit promptly so Windows
        // can replace this executable, and only warn for an identified different build.
        unsafe { EnumWindows(Some(activate), &mut context as *mut WindowMatch as LPARAM) };
        if context.found && !context.matching {
            unsafe {
                MessageBoxW(
                    ptr::null_mut(),
                    w!(
                        "另一个版本或安装位置的 VideoHub 正在运行。请先暂停任务并正常退出原程序，再启动当前版本。"
                    ),
                    w!("VideoHub · 版本占用"),
                    MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND,
                );
            }
        }
        Ok(None)
    }

    pub fn acquire_local_ai() -> io::Result<Guard> {
        try_guard(LOCAL_AI_GUARD)?.ok_or_else(|| {
            io::Error::new(
                io::ErrorKind::AlreadyExists,
                "local AI or installer running",
            )
        })
    }

    pub fn register_window(
        window: &tauri::WebviewWindow,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let handle = window.hwnd()?.0;
        if unsafe { SetPropW(handle, BUILD_PROPERTY, current_identity()? as HANDLE) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        if unsafe { SetPropW(handle, WINDOW_PROPERTY, 1usize as HANDLE) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::path::Path;

        #[test]
        fn second_launch_does_not_extend_the_owners_mutex_lifetime() {
            let name: Vec<u16> = format!("Local\\VideoHub-Test-{}\0", uuid::Uuid::new_v4())
                .encode_utf16()
                .collect();
            let owner = try_guard(name.as_ptr()).unwrap().unwrap();
            let duplicate = try_guard(name.as_ptr()).unwrap();
            drop(owner);
            let installer = try_guard(name.as_ptr()).unwrap();
            assert!(duplicate.is_none());
            assert!(installer.is_some());
        }

        #[test]
        fn same_windows_path_and_build_reuse_the_existing_window_identity() {
            assert_eq!(
                build_identity(Path::new("F:/Apps/Publisher.exe"), "0.1.3", false),
                build_identity(Path::new("f:\\apps\\PUBLISHER.exe"), "0.1.3", false)
            );
        }

        #[test]
        fn other_installation_version_and_development_build_require_separate_launch() {
            let installed = Path::new("F:/Apps/Publisher.exe");
            let identity = build_identity(installed, "0.1.3", false);
            assert_ne!(identity, 0);
            assert_ne!(identity, build_identity(installed, "0.1.2", false));
            assert_ne!(identity, build_identity(installed, "0.1.3", true));
            assert_ne!(
                identity,
                build_identity(Path::new("F:/Other/Publisher.exe"), "0.1.3", false)
            );
        }
    }
}

#[cfg(windows)]
pub use windows::{acquire, acquire_local_ai, register_window};

#[cfg(not(windows))]
pub fn acquire() -> std::io::Result<Option<()>> {
    Err(std::io::Error::other("VideoHub requires Windows"))
}
#[cfg(not(windows))]
pub fn register_window(_: &tauri::WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    Err("VideoHub requires Windows".into())
}
