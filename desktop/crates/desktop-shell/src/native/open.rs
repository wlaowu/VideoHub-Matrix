use std::{ffi::OsStr, os::windows::ffi::OsStrExt};
use videobuddy_youtube_core::publisher::{Error, Result};

pub(crate) fn open(target: &OsStr) -> Result<()> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let target: Vec<u16> = target.encode_wide().chain(Some(0)).collect();
    // Only core-selected folders and fixed service URLs reach this adapter, never shell arguments.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            std::ptr::null(),
            target.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as isize <= 32 {
        Err(Error::business(
            "open_failed",
            "无法打开目标，请检查文件是否可用后重试。",
        ))
    } else {
        Ok(())
    }
}
