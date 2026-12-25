use std::{path::Path, process::Command};
use videobuddy_youtube_core::publisher::{Error, Result};

pub(crate) fn finish_restart(parent: u32) -> Result<()> {
    if parent == std::process::id() {
        return Err(Error::business("restart_identity", "重启进程身份无效。"));
    }
    let executable = std::env::current_exe()?;
    wait_for_parent(parent, &executable)?;
    Command::new(executable).spawn()?;
    Ok(())
}

#[cfg(windows)]
fn wait_for_parent(parent: u32, executable: &Path) -> Result<()> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, WAIT_OBJECT_0},
        System::Threading::{
            OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
            QueryFullProcessImageNameW, WaitForSingleObject,
        },
    };
    let handle = unsafe {
        OpenProcess(
            PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
            0,
            parent,
        )
    };
    if handle.is_null() {
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() == Some(87) {
            return Ok(());
        }
        return Err(error.into());
    }
    let result = (|| {
        let mut name = vec![0u16; 32768];
        let mut length = name.len() as u32;
        if unsafe { QueryFullProcessImageNameW(handle, 0, name.as_mut_ptr(), &mut length) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        let actual = std::path::PathBuf::from(String::from_utf16_lossy(&name[..length as usize]));
        if actual.canonicalize()? != executable.canonicalize()? {
            return Err(Error::business(
                "restart_identity",
                "待退出进程属于其他程序。",
            ));
        }
        if unsafe { WaitForSingleObject(handle, 30_000) } != WAIT_OBJECT_0 {
            return Err(Error::business(
                "restart_timeout",
                "原程序尚未退出，请稍后重新启动。",
            ));
        }
        Ok(())
    })();
    unsafe {
        CloseHandle(handle);
    }
    result
}

#[cfg(not(windows))]
fn wait_for_parent(_: u32, _: &Path) -> Result<()> {
    Err(Error::business("windows_only", "当前功能仅支持 Windows。"))
}
