use super::*;

pub(super) fn check(folder: &Path, minimum: u64) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let path: Vec<u16> = folder.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut available = 0;
        // The path buffer is NUL-terminated and all output pointers remain valid.
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                path.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(Error::internal(
                "storage capacity",
                std::io::Error::last_os_error(),
            ));
        }
        if available < minimum {
            return Err(Error::business(
                "disk_full",
                "素材目录空间不足，已暂停下载并保留已有文件。请释放空间后继续。",
            ));
        }
    }
    #[cfg(not(windows))]
    let _ = (folder, minimum);
    Ok(())
}
