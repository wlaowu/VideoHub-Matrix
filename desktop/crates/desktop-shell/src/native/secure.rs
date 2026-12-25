use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use videobuddy_youtube_core::publisher::{Error, Result, SecretStorage};

pub(crate) struct DpapiVault {
    directory: PathBuf,
    purpose: Vec<u8>,
}
impl DpapiVault {
    pub(crate) fn new(directory: PathBuf, purpose: &str) -> Self {
        Self {
            directory,
            purpose: purpose.as_bytes().to_vec(),
        }
    }
    pub(super) fn path(&self) -> PathBuf {
        self.directory.join("credentials.dpapi")
    }
}

impl SecretStorage for DpapiVault {
    fn seal(&self, plaintext: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        protect(plaintext, entropy, false)
    }
    fn unseal(&self, ciphertext: &[u8], entropy: &[u8]) -> Result<Vec<u8>> {
        protect(ciphertext, entropy, true)
    }
    fn read(&self) -> Result<Vec<u8>> {
        reject_link(&self.path())?;
        let bytes = match fs::read(self.path()) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e.into()),
        };
        // An empty file cannot contain a DPAPI envelope. Windows may report
        // invalid parameters here instead of ERROR_INVALID_DATA.
        if bytes.is_empty() {
            return Err(Error::business("secure_unreadable", "本机凭据文件为空。"));
        }
        protect(&bytes, &self.purpose, true)
    }
    fn write(&self, plaintext: &[u8]) -> Result<()> {
        // Encrypt before creating a temporary file: a failed DPAPI call cannot leave plaintext.
        let encrypted = protect(plaintext, &self.purpose, false)?;
        reject_link(&self.path())?;
        fs::create_dir_all(&self.directory)?;
        reject_link(&self.directory)?;
        let mut temporary = tempfile::NamedTempFile::new_in(&self.directory)?;
        temporary.write_all(&encrypted)?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(self.path())
            .map_err(|e| Error::internal("secure replace", e.error))?;
        Ok(())
    }
}

pub(super) fn reject_link(path: &Path) -> Result<()> {
    for ancestor in path.ancestors() {
        let metadata = match fs::symlink_metadata(ancestor) {
            Ok(value) => value,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.into()),
        };
        #[cfg(windows)]
        let redirected = {
            use std::os::windows::fs::MetadataExt;
            metadata.file_attributes() & 0x400 != 0
        };
        #[cfg(not(windows))]
        let redirected = metadata.file_type().is_symlink();
        if redirected {
            return Err(Error::business(
                "secure_path_invalid",
                "安全存储目录不能使用符号链接。",
            ));
        }
    }
    Ok(())
}

#[cfg(windows)]
fn protect(value: &[u8], purpose: &[u8], decrypt: bool) -> Result<Vec<u8>> {
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::Cryptography::{
            CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
        },
    };
    let size = u32::try_from(value.len())
        .map_err(|_| Error::business("secure_data_limit", "安全存储数据过大。"))?;
    let entropy_size = u32::try_from(purpose.len())
        .map_err(|_| Error::business("secure_purpose_invalid", "安全存储用途无效。"))?;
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
        // Preserve the OS error category. A locked profile, access denied or an
        // unknown provider failure must not authorize moving a credential.
        let code = std::io::Error::last_os_error()
            .raw_os_error()
            .unwrap_or_default() as u32;
        if decrypt && matches!(code, 13 | 0x80090005 | 0x8009000b | 0x80090016) {
            return Err(Error::business(
                "secure_unreadable",
                "当前用户无法解密此凭据。",
            ));
        }
        return Err(Error::business(
            "secure_storage_failed",
            "Windows 安全存储读取或写入失败；没有生成明文副本。",
        ));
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
fn protect(_: &[u8], _: &[u8], _: bool) -> Result<Vec<u8>> {
    Err(Error::business(
        "windows_required",
        "当前版本需要 Windows 本机安全存储。",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn application_secret_uses_exact_owner_entropy_and_has_no_plaintext_fallback() {
        use videobuddy_youtube_core::publisher::{Owner, google_application_entropy};
        let root = tempfile::tempdir().unwrap();
        let vault = DpapiVault::new(root.path().into(), "workspace-test");
        let id = "synthetic.apps.googleusercontent.com";
        let owner = Owner {
            origin: "https://accounts.example.invalid".into(),
            product_id: "publisher".into(),
            account_id: "synthetic-owner".into(),
        };
        let entropy = google_application_entropy(id, Some(&owner));
        let plaintext = b"synthetic-client-secret";
        let ciphertext = vault.seal(plaintext, &entropy).unwrap();
        assert_eq!(vault.unseal(&ciphertext, &entropy).unwrap(), plaintext);
        assert!(!ciphertext.windows(plaintext.len()).any(|v| v == plaintext));
        assert!(
            vault
                .unseal(&ciphertext, &google_application_entropy(id, None))
                .is_err()
        );
        assert!(
            vault
                .unseal(
                    &ciphertext,
                    &google_application_entropy(
                        "different.apps.googleusercontent.com",
                        Some(&owner)
                    )
                )
                .is_err()
        );
        assert!(vault.unseal(b"invalid-ciphertext", &entropy).is_err());
    }
    #[test]
    fn encrypted_roundtrip_and_wrong_purpose_rejected() {
        let root = tempfile::tempdir().unwrap();
        let vault = DpapiVault::new(root.path().into(), "publisher-test-a");
        let secret = b"synthetic-secret-only";
        vault.write(secret).unwrap();
        assert_eq!(vault.read().unwrap(), secret);
        assert!(
            !fs::read(vault.path())
                .unwrap()
                .windows(secret.len())
                .any(|w| w == secret)
        );
        assert!(
            DpapiVault::new(root.path().into(), "publisher-test-b")
                .read()
                .is_err()
        );
    }
    #[test]
    fn real_windows_junction_cannot_redirect_secret_read_or_write() {
        use std::{os::windows::process::CommandExt, process::Command};
        let root = tempfile::tempdir().unwrap();
        let outside = root.path().join("outside");
        let link = root.path().join("redirect");
        let original = DpapiVault::new(outside.clone(), "junction-test");
        original.write(b"synthetic-secret").unwrap();
        let path = outside.join("credentials.dpapi");
        let before = fs::read(&path).unwrap();
        let status=Command::new(PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32/WindowsPowerShell/v1.0/powershell.exe"))
            .args(["-NoProfile","-NonInteractive","-Command","New-Item -ItemType Junction -Path $env:VP_TEST_LINK -Target $env:VP_TEST_TARGET -ErrorAction Stop | Out-Null"])
            .env("VP_TEST_LINK",&link).env("VP_TEST_TARGET",&outside).creation_flags(0x08000000).status().unwrap();
        assert!(status.success());
        let redirected = DpapiVault::new(link, "junction-test");
        assert_eq!(redirected.read().unwrap_err().code, "secure_path_invalid");
        assert_eq!(
            redirected.write(b"must-not-replace").unwrap_err().code,
            "secure_path_invalid"
        );
        assert_eq!(fs::read(path).unwrap(), before);
    }
}
