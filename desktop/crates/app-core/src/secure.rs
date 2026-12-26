//! Explicit, per-user Windows credential storage. Construction performs no I/O.
use std::{
    fs,
    io::{self, ErrorKind, Write},
    path::{Path, PathBuf},
};

pub struct DpapiVault {
    directory: PathBuf,
    purpose: Vec<u8>,
}

impl DpapiVault {
    pub fn new(directory: PathBuf, purpose: &str) -> Self {
        Self {
            directory,
            purpose: purpose.as_bytes().to_vec(),
        }
    }

    fn path(&self) -> PathBuf {
        self.directory.join("credentials.dpapi")
    }

    /// Only a missing file means there is no saved credential.
    pub fn read(&self) -> io::Result<Option<Vec<u8>>> {
        let path = self.path();
        reject_link(&path)?;
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        if bytes.is_empty() {
            return Err(io::Error::new(ErrorKind::InvalidData, "凭据文件为空。"));
        }
        protect(&bytes, &self.purpose, true).map(Some)
    }

    pub fn write(&self, plaintext: &[u8]) -> io::Result<()> {
        // Never overwrite an unreadable credential or stage plaintext on disk.
        let _ = self.read()?;
        let ciphertext = protect(plaintext, &self.purpose, false)?;
        fs::create_dir_all(&self.directory)?;
        let path = self.path();
        reject_link(&path)?;
        let mut temporary = tempfile::NamedTempFile::new_in(&self.directory)?;
        temporary.write_all(&ciphertext)?;
        temporary.as_file().sync_all()?;
        temporary.persist(path).map_err(|error| error.error)?;
        Ok(())
    }
}

fn reject_link(path: &Path) -> io::Result<()> {
    for ancestor in path.ancestors() {
        let metadata = match fs::symlink_metadata(ancestor) {
            Ok(value) => value,
            Err(error) if error.kind() == ErrorKind::NotFound => continue,
            Err(error) => return Err(error),
        };
        #[cfg(windows)]
        let redirected = {
            use std::os::windows::fs::MetadataExt;
            // FILE_ATTRIBUTE_REPARSE_POINT includes junctions as well as symbolic links.
            metadata.file_attributes() & 0x400 != 0
        };
        #[cfg(not(windows))]
        let redirected = metadata.file_type().is_symlink();
        if redirected {
            return Err(io::Error::new(
                ErrorKind::InvalidInput,
                "安全存储路径不能使用链接。",
            ));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn protect(value: &[u8], purpose: &[u8], decrypt: bool) -> io::Result<Vec<u8>> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    if purpose.is_empty() {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "缺少安全存储用途。",
        ));
    }
    let size = u32::try_from(value.len())
        .map_err(|_| io::Error::new(ErrorKind::InvalidInput, "安全存储数据过大。"))?;
    let entropy_size = u32::try_from(purpose.len())
        .map_err(|_| io::Error::new(ErrorKind::InvalidInput, "安全存储用途过长。"))?;
    let source = CRYPT_INTEGER_BLOB {
        cbData: size,
        pbData: value.as_ptr().cast_mut(),
    };
    let entropy = CRYPT_INTEGER_BLOB {
        cbData: entropy_size,
        pbData: purpose.as_ptr().cast_mut(),
    };
    let mut target = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };
    // The input slices outlive the synchronous call. DPAPI allocates the output with LocalAlloc.
    let ok = unsafe {
        if decrypt {
            CryptUnprotectData(
                &source,
                std::ptr::null_mut(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut target,
            )
        } else {
            CryptProtectData(
                &source,
                std::ptr::null(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut target,
            )
        }
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    if target.cbData == 0 {
        unsafe {
            LocalFree(target.pbData.cast());
        }
        return Ok(Vec::new());
    }
    // Only the returned length is read; the original allocation is released exactly once.
    let result = unsafe {
        let bytes = std::slice::from_raw_parts(target.pbData, target.cbData as usize).to_vec();
        LocalFree(target.pbData.cast());
        bytes
    };
    Ok(result)
}

#[cfg(not(windows))]
fn protect(_: &[u8], _: &[u8], _: bool) -> io::Result<Vec<u8>> {
    Err(io::Error::new(
        ErrorKind::Unsupported,
        "安全存储需要 Windows DPAPI。",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_and_corrupt_files_are_distinct_and_neither_is_repaired() {
        let root = tempfile::tempdir().unwrap();
        let vault = DpapiVault::new(root.path().join("nested"), "test");
        assert_eq!(vault.read().unwrap(), None);
        assert!(!vault.directory.exists());
        fs::create_dir(&vault.directory).unwrap();
        for bytes in [b"".as_slice(), b"invalid ciphertext"] {
            fs::write(vault.path(), bytes).unwrap();
            assert!(vault.read().is_err());
            assert!(vault.write(b"must-not-replace").is_err());
            assert_eq!(fs::read(vault.path()).unwrap(), bytes);
        }
    }

    #[cfg(not(windows))]
    #[test]
    fn unavailable_dpapi_never_creates_a_plaintext_fallback() {
        let root = tempfile::tempdir().unwrap();
        let vault = DpapiVault::new(root.path().join("nested"), "test");
        assert_eq!(
            vault.write(b"synthetic").unwrap_err().kind(),
            ErrorKind::Unsupported
        );
        assert!(!vault.directory.exists());
    }

    #[cfg(windows)]
    #[test]
    fn encrypted_roundtrip_and_wrong_purpose_rejected() {
        let root = tempfile::tempdir().unwrap();
        let vault = DpapiVault::new(root.path().into(), "workspace-a");
        let secret = b"synthetic-secret-only";
        vault.write(b"first").unwrap();
        vault.write(secret).unwrap();
        assert_eq!(vault.read().unwrap().unwrap(), secret);
        let bytes = fs::read(vault.path()).unwrap();
        assert!(!bytes.windows(secret.len()).any(|w| w == secret));
        let other = DpapiVault::new(root.path().into(), "workspace-b");
        assert!(other.read().is_err());
        assert!(other.write(b"must-not-replace").is_err());
        assert_eq!(fs::read(vault.path()).unwrap(), bytes);
    }

    #[cfg(windows)]
    #[test]
    fn real_windows_junction_cannot_redirect_secret_read_or_write() {
        use std::{os::windows::process::CommandExt, process::Command};
        let root = tempfile::tempdir().unwrap();
        let outside = root.path().join("outside");
        let link = root.path().join("redirect");
        let original = DpapiVault::new(outside.clone(), "junction-test");
        original.write(b"synthetic-secret").unwrap();
        let before = fs::read(original.path()).unwrap();
        let powershell = PathBuf::from(std::env::var_os("SystemRoot").unwrap())
            .join("System32/WindowsPowerShell/v1.0/powershell.exe");
        let status = Command::new(powershell)
            .args(["-NoProfile", "-NonInteractive", "-Command"])
            .arg("New-Item -ItemType Junction -Path $env:TEST_LINK -Target $env:TEST_TARGET -ErrorAction Stop | Out-Null")
            .env("TEST_LINK", &link)
            .env("TEST_TARGET", &outside)
            .creation_flags(0x08000000)
            .status()
            .unwrap();
        assert!(status.success());
        let redirected = DpapiVault::new(link, "junction-test");
        assert_eq!(
            redirected.read().unwrap_err().kind(),
            ErrorKind::InvalidInput
        );
        assert_eq!(
            redirected.write(b"must-not-replace").unwrap_err().kind(),
            ErrorKind::InvalidInput
        );
        assert_eq!(fs::read(original.path()).unwrap(), before);
    }
}
