//! Explicit loopback tests only. Synthetic wrapping key supplied by the
//! harness, never generated from the workspace, never a DPAPI fallback.
use super::*;
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey},
    rand::SecureRandom,
};
use std::io::Write;

pub(in crate::pairing) struct Encrypted {
    path: PathBuf,
    key: LessSafeKey,
    purpose: String,
}
impl Encrypted {
    pub(super) fn new(root: &Path, secret: [u8; 32], purpose: String) -> io::Result<Self> {
        let key = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, &secret).map_err(|_| invalid())?);
        Ok(Self {
            path: root.join("isolated.dat"),
            key,
            purpose,
        })
    }
    pub(super) fn read(&self) -> io::Result<Option<Vec<u8>>> {
        if !self.path.try_exists()? {
            return Ok(None);
        }
        if !crate::transport::checked_metadata(&self.path)?.is_file() {
            return Err(invalid());
        }
        let mut data = fs::read(&self.path)?;
        let (nonce, body) = data.split_at_mut_checked(12).ok_or_else(invalid)?;
        let nonce = Nonce::try_assume_unique_for_key(nonce).map_err(|_| invalid())?;
        let bytes = self
            .key
            .open_in_place(nonce, Aad::from(self.purpose.as_bytes()), body)
            .map_err(|_| invalid())?;
        Ok(Some(bytes.to_vec()))
    }
    pub(super) fn write(&self, plain: &[u8]) -> io::Result<()> {
        let mut iv = [0; 12];
        SystemRandom::new().fill(&mut iv).map_err(|_| invalid())?;
        let mut bytes = plain.to_vec();
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(iv),
                Aad::from(self.purpose.as_bytes()),
                &mut bytes,
            )
            .map_err(|_| invalid())?;
        let tmp = self.path.with_extension(Uuid::new_v4().to_string());
        let mut file = fs::File::create_new(&tmp)?;
        file.write_all(&iv)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        fs::rename(tmp, &self.path)
    }
}
