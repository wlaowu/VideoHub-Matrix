use std::{
    fs::{self, File, OpenOptions},
    io::Read,
    path::PathBuf,
    sync::Mutex,
    time::UNIX_EPOCH,
};
use videobuddy_youtube_core::publisher::{Error, GoogleDownloadFile, GoogleDownloadSource, Result};

#[derive(Default)]
pub(super) struct Downloads {
    directory: Mutex<Option<PathBuf>>,
}
impl Downloads {
    fn directory(&self) -> Result<PathBuf> {
        let mut path = self
            .directory
            .lock()
            .map_err(|e| Error::internal("download directory", e))?;
        if let Some(path) = path.as_ref() {
            super::super::secure::reject_link(path)?;
            return Ok(path.clone());
        }
        let folder = downloads_directory()?;
        super::super::secure::reject_link(&folder)?;
        let folder = folder.canonicalize().map_err(|_| {
            Error::business(
                "google_downloads_missing",
                "无法读取系统下载目录，请使用手动导入 JSON。",
            )
        })?;
        if !folder.is_dir() {
            return Err(Error::business(
                "google_downloads_missing",
                "系统下载目录不可用，请使用手动导入 JSON。",
            ));
        }
        *path = Some(folder.clone());
        Ok(folder)
    }
    fn permitted_name(name: &str) -> bool {
        let lower = name.to_ascii_lowercase();
        !name.contains(['/', '\\', ':'])
            && lower.starts_with("client_secret")
            && (lower.ends_with(".json")
                || lower.ends_with(".json.crdownload")
                || lower.ends_with(".json.part"))
    }
    fn open(&self, name: &str) -> Result<File> {
        if !Self::permitted_name(name) {
            return Err(Error::business(
                "google_download_invalid",
                "下载配置名称无效，请手动选择配置。",
            ));
        }
        let root = self.directory()?;
        let path = root.join(name);
        super::super::secure::reject_link(&path)?;
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.custom_flags(
                windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT,
            );
        }
        let file = options.open(path)?;
        let metadata = file.metadata()?;
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                return Err(Error::business(
                    "google_download_invalid",
                    "下载配置不能是符号链接。",
                ));
            }
        }
        if !metadata.is_file() || final_path(&file)?.parent() != Some(root.as_path()) {
            return Err(Error::business(
                "google_download_invalid",
                "下载配置超出本次允许目录。",
            ));
        }
        Ok(file)
    }
}
impl GoogleDownloadSource for Downloads {
    fn snapshot(&self) -> Result<Vec<GoogleDownloadFile>> {
        let root = self.directory()?;
        let mut entries = Vec::new();
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if !Self::permitted_name(&name) {
                continue;
            }
            // Open metadata handles only; no content is read until the core accepts a fresh,
            // stable candidate. Reparse points/directories/invalid entries never reach read().
            let Ok(file) = self.open(&name) else {
                continue;
            };
            let Ok(stamp) = stamp(&file, &name) else {
                continue;
            };
            entries.push(stamp);
            if entries.len() > 4096 {
                return Err(Error::business(
                    "google_downloads_ambiguous",
                    "下载目录中配置文件过多，请使用手动导入。",
                ));
            }
        }
        Ok(entries)
    }
    fn read(&self, expected: &GoogleDownloadFile) -> Result<Vec<u8>> {
        if !expected.name.to_ascii_lowercase().ends_with(".json")
            || expected.size == 0
            || expected.size > 32768
        {
            return Err(Error::business(
                "google_download_invalid",
                "请选择完整且不超过 32 KB 的配置。",
            ));
        }
        let mut file = self.open(&expected.name)?;
        let changed = || {
            Error::business(
                "google_download_changed",
                "配置文件仍在变化，请等待下载完成或手动导入。",
            )
        };
        if &stamp(&file, &expected.name)? != expected {
            return Err(changed());
        }
        let mut bytes = Vec::new();
        file.by_ref().take(32769).read_to_end(&mut bytes)?;
        if bytes.len() > 32768
            || bytes.len() as u64 != expected.size
            || &stamp(&file, &expected.name)? != expected
        {
            return Err(changed());
        }
        Ok(bytes)
    }
}

fn stamp(file: &File, name: &str) -> Result<GoogleDownloadFile> {
    let metadata = file.metadata()?;
    Ok(GoogleDownloadFile {
        name: name.into(),
        identity: identity(file)?,
        size: metadata.len(),
        modified: metadata
            .modified()?
            .duration_since(UNIX_EPOCH)
            .map_err(|e| Error::internal("download timestamp", e))?
            .as_nanos(),
        created: metadata
            .created()?
            .duration_since(UNIX_EPOCH)
            .map_err(|e| Error::internal("download timestamp", e))?
            .as_nanos(),
    })
}
#[cfg(windows)]
fn identity(file: &File) -> Result<String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    // A valid owned File handle outlives the synchronous query.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle().cast(), &mut info) } == 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    Ok(format!(
        "{}:{}:{}",
        info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
    ))
}
#[cfg(windows)]
fn final_path(file: &File) -> Result<PathBuf> {
    use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::GetFinalPathNameByHandleW;
    let mut buffer = vec![0u16; 32768];
    let length = unsafe {
        GetFinalPathNameByHandleW(
            file.as_raw_handle().cast(),
            buffer.as_mut_ptr(),
            buffer.len() as u32,
            0,
        )
    };
    if length == 0 || length as usize >= buffer.len() {
        return Err(Error::business(
            "google_download_invalid",
            "无法核对下载配置的实际位置。",
        ));
    }
    Ok(PathBuf::from(std::ffi::OsString::from_wide(
        &buffer[..length as usize],
    )))
}
#[cfg(windows)]
fn downloads_directory() -> Result<PathBuf> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{FOLDERID_Downloads, SHGetKnownFolderPath},
    };
    let mut pointer = std::ptr::null_mut();
    let status =
        unsafe { SHGetKnownFolderPath(&FOLDERID_Downloads, 0, std::ptr::null_mut(), &mut pointer) };
    if status < 0 || pointer.is_null() {
        return Err(Error::business(
            "google_downloads_missing",
            "未找到系统下载目录，请使用手动导入 JSON。",
        ));
    }
    unsafe {
        let mut length = 0;
        while length < 32768 && *pointer.add(length) != 0 {
            length += 1;
        }
        let result = if length < 32768 {
            Ok(PathBuf::from(std::ffi::OsString::from_wide(
                std::slice::from_raw_parts(pointer, length),
            )))
        } else {
            Err(Error::business(
                "google_downloads_missing",
                "系统下载目录地址过长，请使用手动导入。",
            ))
        };
        CoTaskMemFree(pointer.cast());
        result
    }
}
#[cfg(not(windows))]
fn downloads_directory() -> Result<PathBuf> {
    Err(Error::business(
        "windows_required",
        "当前版本需要 Windows 下载目录支持。",
    ))
}
#[cfg(not(windows))]
fn final_path(_file: &File) -> Result<PathBuf> {
    Err(Error::business(
        "windows_required",
        "当前版本需要 Windows 文件位置核对。",
    ))
}
#[cfg(not(windows))]
fn identity(_file: &File) -> Result<String> {
    Err(Error::business(
        "windows_required",
        "当前版本需要 Windows 文件身份核对。",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounded_file_read_pins_identity_and_rejects_traversal_partial_and_replaced_file() {
        let root = tempfile::tempdir().unwrap();
        let source = Downloads {
            directory: Mutex::new(Some(root.path().canonicalize().unwrap())),
        };
        fs::write(root.path().join("client_secret_test.json"), b"synthetic").unwrap();
        fs::write(
            root.path().join("client_secret_other.json.crdownload"),
            b"partial",
        )
        .unwrap();
        fs::write(root.path().join("other.json"), b"unrelated").unwrap();
        let files = source.snapshot().unwrap();
        assert_eq!(files.len(), 2);
        let expected = files
            .iter()
            .find(|f| f.name.ends_with("test.json"))
            .unwrap();
        assert_eq!(source.read(expected).unwrap(), b"synthetic");
        let mut escape = expected.clone();
        escape.name = "../client_secret_test.json".into();
        assert!(source.read(&escape).is_err());
        assert!(
            source
                .read(
                    files
                        .iter()
                        .find(|f| f.name.ends_with("crdownload"))
                        .unwrap()
                )
                .is_err()
        );
        fs::rename(
            root.path().join(&expected.name),
            root.path().join("retained-old.json"),
        )
        .unwrap();
        fs::write(root.path().join(&expected.name), b"synthetic").unwrap();
        assert!(source.read(expected).is_err());
        fs::write(root.path().join(&expected.name), vec![b'x'; 32769]).unwrap();
        let large = source
            .snapshot()
            .unwrap()
            .into_iter()
            .find(|f| f.name == expected.name)
            .unwrap();
        assert!(source.read(&large).is_err());
    }
}
