//! One machine-wide Windows guard per Matrix application identity.
#[cfg(windows)]
mod windows {
    use sha2::{Digest, Sha256};
    use std::{io, ptr, sync::LazyLock};
    use windows_sys::{
        Win32::{
            Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, HANDLE, HWND, LPARAM},
            System::Threading::CreateMutexW,
            UI::WindowsAndMessaging::{
                EnumWindows, GetPropW, IsIconic, IsWindowVisible, MB_ICONINFORMATION, MB_OK,
                MB_SETFOREGROUND, MessageBoxW, SW_RESTORE, SW_SHOWNA, SetForegroundWindow,
                SetPropW, ShowWindow,
            },
        },
        core::w,
    };

    // Keep the NUL-terminated property names alive for every Win32 callback.
    struct InstanceNames {
        mutex: Vec<u16>,
        window: Vec<u16>,
        build: Vec<u16>,
    }

    impl InstanceNames {
        fn new(identifier: &str) -> Self {
            let prefix = format!("{identifier}.Instance.v1");
            let wide = |s: String| s.encode_utf16().chain([0]).collect();
            Self {
                mutex: wide(format!("Global\\{prefix}")),
                window: wide(format!("{prefix}.Window")),
                build: wide(format!("{prefix}.Build")),
            }
        }
    }

    static NAMES: LazyLock<InstanceNames> =
        LazyLock::new(|| InstanceNames::new(crate::APP_IDENTIFIER));

    // Only a test binary can advertise the legacy workstation window.
    const WINDOW_KIND: usize = if cfg!(all(test, debug_assertions, feature = "workstation-lab")) {
        2
    } else {
        1
    };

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

    fn reveal(window: HWND) {
        unsafe {
            if IsIconic(window) != 0 {
                ShowWindow(window, SW_RESTORE);
            } else if IsWindowVisible(window) == 0 {
                // Closing to the tray hides the window without minimizing it.
                ShowWindow(window, SW_SHOWNA);
            }
        }
    }

    unsafe extern "system" fn activate(window: HWND, context: LPARAM) -> i32 {
        let kind = unsafe { GetPropW(window, NAMES.window.as_ptr()) } as usize;
        if kind != 0 {
            let context = unsafe { &mut *(context as *mut WindowMatch) };
            context.found = true;
            context.matching = kind == WINDOW_KIND
                && unsafe { GetPropW(window, NAMES.build.as_ptr()) } as usize == context.expected;
            if !context.matching {
                return 0;
            }
            reveal(window);
            unsafe { SetForegroundWindow(window) };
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
        if let Some(guard) = try_guard(NAMES.mutex.as_ptr())? {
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
                        "另一个版本、模式或安装位置的 VideoHub Matrix 正在运行。请先正常退出原程序，再启动当前版本。"
                    ),
                    w!("VideoHub Matrix · 版本占用"),
                    MB_OK | MB_ICONINFORMATION | MB_SETFOREGROUND,
                );
            }
        }
        Ok(None)
    }

    pub fn register_window(
        window: &tauri::WebviewWindow,
    ) -> Result<(), Box<dyn std::error::Error>> {
        let handle = window.hwnd()?.0;
        if unsafe { SetPropW(handle, NAMES.build.as_ptr(), current_identity()? as HANDLE) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        if unsafe { SetPropW(handle, NAMES.window.as_ptr(), WINDOW_KIND as HANDLE) } == 0 {
            return Err(io::Error::last_os_error().into());
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::path::Path;

        #[test]
        fn second_launch_reveals_a_window_hidden_to_the_tray() {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                CreateWindowExW, DestroyWindow, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP,
            };
            // A test-owned, non-activating window outside the visible desktop.
            unsafe {
                let window = CreateWindowExW(
                    WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
                    w!("STATIC"),
                    ptr::null(),
                    WS_POPUP,
                    -32000,
                    -32000,
                    1,
                    1,
                    ptr::null_mut(),
                    ptr::null_mut(),
                    ptr::null_mut(),
                    ptr::null(),
                );
                assert!(!window.is_null());
                let hidden = IsWindowVisible(window) == 0 && IsIconic(window) == 0;
                reveal(window);
                let shown = IsWindowVisible(window) != 0;
                assert_ne!(DestroyWindow(window), 0);
                assert!(hidden);
                assert!(shown);
            }
        }

        #[test]
        fn second_launch_does_not_extend_the_owners_mutex_lifetime() {
            let name: Vec<u16> = format!("Local\\VideoHub-Matrix-Test-{}\0", uuid::Uuid::new_v4())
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
        fn launcher_and_native_window_share_the_active_profile_only() {
            let id = if cfg!(debug_assertions) {
                "app.videohub.matrix.dev"
            } else {
                "app.videohub.matrix"
            };
            let decode =
                |name: &[u16]| String::from_utf16(name.strip_suffix(&[0]).unwrap()).unwrap();
            assert_eq!(decode(&NAMES.mutex), format!("Global\\{id}.Instance.v1"));
            assert_eq!(decode(&NAMES.window), format!("{id}.Instance.v1.Window"));
            assert_eq!(decode(&NAMES.build), format!("{id}.Instance.v1.Build"));
        }

        #[test]
        fn dev_and_release_guards_can_be_held_at_the_same_time() {
            let id = format!("app.videohub.matrix.test-{}", uuid::Uuid::new_v4());
            let release = InstanceNames::new(&id);
            let dev = InstanceNames::new(&format!("{id}.dev"));
            let _running = try_guard(release.mutex.as_ptr()).unwrap().unwrap();
            let _developing = try_guard(dev.mutex.as_ptr()).unwrap().unwrap();
            assert!(try_guard(dev.mutex.as_ptr()).unwrap().is_none());
            assert!(try_guard(release.mutex.as_ptr()).unwrap().is_none());
            assert_ne!(dev.window, release.window);
            assert_ne!(dev.build, release.build);
        }

        #[test]
        fn same_windows_path_and_build_reuse_the_existing_window_identity() {
            // This vector is also checked by the JS dev launcher.
            let path = Path::new("F:/Apps/videohub-matrix.exe");
            let alias = Path::new("f:\\apps\\VIDEOHUB-MATRIX.exe");
            assert_eq!(
                build_identity(path, "3.0.0-dev.1", true),
                1_818_512_472_634_247_837u64 as usize
            );
            assert_eq!(
                build_identity(path, "3.0.0-dev.1", false),
                build_identity(alias, "3.0.0-dev.1", false)
            );
        }

        #[test]
        fn other_installation_version_and_development_build_require_separate_launch() {
            let installed = Path::new("F:/Apps/videohub-matrix.exe");
            let other = Path::new("F:/Other/videohub-matrix.exe");
            let identity = build_identity(installed, "3.0.0-dev.1", false);
            assert_ne!(identity, 0);
            assert_ne!(identity, build_identity(installed, "3.0.0-dev.2", false));
            assert_ne!(identity, build_identity(installed, "3.0.0-dev.1", true));
            assert_ne!(identity, build_identity(other, "3.0.0-dev.1", false));
        }
    }
}

#[cfg(windows)]
pub use windows::{acquire, register_window};

#[cfg(not(windows))]
pub fn acquire() -> std::io::Result<Option<()>> {
    Err(std::io::Error::other("VideoHub Matrix requires Windows"))
}
#[cfg(not(windows))]
pub fn register_window(_: &tauri::WebviewWindow) -> Result<(), Box<dyn std::error::Error>> {
    Err("VideoHub Matrix requires Windows".into())
}
