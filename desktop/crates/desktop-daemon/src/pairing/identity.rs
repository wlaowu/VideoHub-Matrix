use super::{Phase, invalid};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD as B64};
use ring::{
    rand::SystemRandom,
    signature::{Ed25519KeyPair, KeyPair},
};
use serde::{Deserialize, Serialize};
use std::{
    fs, io,
    path::{Path, PathBuf},
};
use uuid::Uuid;
use videohub_matrix_core::{collection::valid_id, reconnect::Assignments, secure::DpapiVault};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Install {
    pub root: String,
    pub organization_id: String,
}

impl Install {
    pub fn verify(&self, lab: bool) -> io::Result<()> {
        let url = reqwest::Url::parse(&self.root).map_err(|_| invalid())?;
        let valid = if lab {
            cfg!(debug_assertions)
                && url.scheme() == "http"
                && self
                    .root
                    .strip_prefix("http://")
                    .and_then(|a| a.parse::<std::net::SocketAddr>().ok())
                    .is_some_and(|s| s.ip().is_loopback() && s.port() != 0)
        } else {
            url.scheme() == "https"
        };
        if !valid
            || !valid_id(&self.organization_id)
            || url.origin().ascii_serialization() != self.root
        {
            return Err(invalid());
        }
        Ok(())
    }
}

pub fn install_path() -> io::Result<PathBuf> {
    Ok(std::env::current_exe()?.with_file_name("matrix-install.json"))
}

pub fn workspace() -> io::Result<PathBuf> {
    let path = PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or_else(invalid)?);
    if !path.is_absolute() {
        return Err(invalid());
    }
    Ok(path
        .join(if cfg!(debug_assertions) {
            "app.videohub.matrix.dev"
        } else {
            "app.videohub.matrix"
        })
        .join("station-v1"))
}

pub(super) struct Config {
    pub settings: Install,
    pub name: String,
    #[cfg(debug_assertions)]
    pub test_key: Option<[u8; 32]>,
}

impl Config {
    pub fn installed() -> io::Result<Self> {
        let path = install_path()?;
        if !crate::transport::checked_metadata(&path)?.is_file() {
            return Err(invalid());
        }
        let settings: Install = serde_json::from_slice(&fs::read(path)?).map_err(|_| invalid())?;
        settings.verify(false)?;
        Ok(Self {
            settings,
            name: std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Windows 工作站".into()),
            #[cfg(debug_assertions)]
            test_key: None,
        })
    }

    #[cfg(debug_assertions)]
    pub fn lab() -> io::Result<Self> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase", deny_unknown_fields)]
        struct Lab {
            root: String,
            organization_id: String,
            device_name: String,
            vault_key: Option<String>,
        }
        let data = std::env::var("VIDEOHUB_PAIRING_LAB").map_err(|_| invalid())?;
        let lab: Lab = serde_json::from_str(&data).map_err(|_| invalid())?;
        let settings = Install {
            root: lab.root,
            organization_id: lab.organization_id,
        };
        settings.verify(true)?;
        Ok(Self {
            settings,
            name: lab.device_name,
            test_key: match lab.vault_key {
                Some(key) => Some(decode(&key)?),
                None if cfg!(windows) => None,
                None => return Err(invalid()),
            },
        })
    }
}

pub(super) fn decode(text: &str) -> io::Result<[u8; 32]> {
    B64.decode(text)
        .ok()
        .and_then(|b| b.try_into().ok())
        .ok_or_else(invalid)
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Proof {
    key: Vec<u8>,
    pub request: String,
    pub name: String,
    pub applied: bool,
    pub login: Option<String>,
    pub station: Option<String>,
    pub stopped: Option<Phase>,
    pub assignments: Assignments,
    pub recovery: Option<super::online::Recovery>,
    // A confirmed assignment list can be displayed without a recovery
    // policy only for the application that received it. Older vaults lack
    // this marker: missing policy by itself must never reveal old rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restricted_request: Option<String>,
}

impl Proof {
    pub fn new(name: &str) -> io::Result<Self> {
        let key = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| invalid())?;
        Ok(Self {
            key: key.as_ref().into(),
            request: Uuid::new_v4().to_string(),
            name: name.into(),
            applied: false,
            login: None,
            station: None,
            stopped: None,
            assignments: Assignments::default(),
            recovery: None,
            restricted_request: None,
        })
    }

    pub fn can_display_assignments(&self) -> bool {
        self.applied
            && self.station.is_some()
            && self.stopped.is_none()
            && self.assignments.revision.is_some()
            && (self.recovery.is_some() || self.restricted_request.as_ref() == Some(&self.request))
    }

    pub fn clear_eligibility(&mut self) {
        self.recovery = None;
        self.restricted_request = None;
    }
    pub fn public_key(&self) -> io::Result<String> {
        let key = Ed25519KeyPair::from_pkcs8(&self.key).map_err(|_| invalid())?;
        Ok(B64.encode(key.public_key().as_ref()))
    }
    pub fn sign(&self, org: &str, nonce: &str) -> io::Result<String> {
        decode(nonce)?;
        let key = Ed25519KeyPair::from_pkcs8(&self.key).map_err(|_| invalid())?;
        let payload = payload(
            org,
            &self.request,
            &self.public_key()?,
            self.login.as_deref().ok_or_else(invalid)?,
            nonce,
        )?;
        Ok(B64.encode(key.sign(payload.as_bytes()).as_ref()))
    }
}

fn payload(org: &str, request: &str, public: &str, login: &str, nonce: &str) -> io::Result<String> {
    if ![org, request, public, login, nonce]
        .into_iter()
        .all(valid_id)
    {
        return Err(invalid());
    }
    Ok([
        "VideoHub-Matrix/workstation/v1",
        org,
        request,
        public,
        login,
        nonce,
    ]
    .join("\n"))
}

pub(super) enum Vault {
    Windows(DpapiVault),
    #[cfg(debug_assertions)]
    Isolated(Box<test_vault::Encrypted>),
}

impl Vault {
    pub fn open(root: &Path, config: &Config, workspace: &str) -> io::Result<Self> {
        let purpose = format!(
            "matrix/device/v1\n{}\n{}\n{}",
            config.settings.root, config.settings.organization_id, workspace
        );
        #[cfg(debug_assertions)]
        if let Some(key) = config.test_key {
            return Ok(Self::Isolated(Box::new(test_vault::Encrypted::new(
                root, key, purpose,
            )?)));
        }
        Ok(Self::Windows(DpapiVault::new(
            root.join("device"),
            &purpose,
        )))
    }
    pub fn load(&self) -> io::Result<Option<Proof>> {
        let bytes = match self {
            Self::Windows(v) => v.read()?,
            #[cfg(debug_assertions)]
            Self::Isolated(v) => v.read()?,
        };
        bytes
            .map(|v| serde_json::from_slice(&v).map_err(|_| invalid()))
            .transpose()
    }
    pub fn save(&self, p: &Proof) -> io::Result<()> {
        let bytes = serde_json::to_vec(p)?;
        match self {
            Self::Windows(v) => v.write(&bytes),
            #[cfg(debug_assertions)]
            Self::Isolated(v) => v.write(&bytes),
        }
    }
}

#[cfg(debug_assertions)]
mod test_vault;
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(windows)]
    #[test]
    fn windows_proof_preserves_request_and_key_only_in_the_bound_workspace() {
        let tmp = tempfile::tempdir().unwrap();
        let config = Config {
            settings: Install {
                root: "https://matrix.example.test".into(),
                organization_id: "matrix-a".into(),
            },
            name: "test".into(),
            #[cfg(debug_assertions)]
            test_key: None,
        };
        let original = Proof::new("test").unwrap();
        Vault::open(tmp.path(), &config, "workspace-a")
            .unwrap()
            .save(&original)
            .unwrap();
        let bytes = fs::read(tmp.path().join("device/credentials.dpapi")).unwrap();
        assert!(!bytes.windows(original.key.len()).any(|s| s == original.key));
        let saved = Vault::open(tmp.path(), &config, "workspace-a")
            .unwrap()
            .load()
            .unwrap()
            .unwrap();
        assert!(
            saved.request == original.request
                && saved.public_key().unwrap() == original.public_key().unwrap()
        );
        assert!(
            Vault::open(tmp.path(), &config, "workspace-b")
                .unwrap()
                .load()
                .is_err()
        );
    }
    #[test]
    fn shared_proof_and_install_origins() {
        let f: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../contracts/fixtures/workstation-v1.json"
        ))
        .unwrap();
        let p = &f["pairing"];
        let r = &p["complete"]["request"];
        let line = |k: &str| r[k].as_str().unwrap();
        let msg = payload(
            line("organizationId"),
            line("requestId"),
            line("publicKey"),
            line("loginId"),
            line("nonce"),
        )
        .unwrap();
        assert!(B64.encode(&msg) == p["payloadBase64url"]);
        ring::signature::UnparsedPublicKey::new(
            &ring::signature::ED25519,
            decode(line("publicKey")).unwrap(),
        )
        .verify(msg.as_bytes(), &B64.decode(line("signature")).unwrap())
        .unwrap();
        assert!(payload("bad\norg", "r", "p", "l", "n").is_err());
        for root in [
            "http://127.0.0.1:49191",
            "http://example.test",
            "https://example.test/path",
            "https://user@example.test",
            "https://example.test?x",
            "https://example.test#x",
        ] {
            assert!(
                Install {
                    root: root.into(),
                    organization_id: "org".into()
                }
                .verify(false)
                .is_err()
            );
        }
        Install {
            root: "https://matrix.example.test".into(),
            organization_id: "org".into(),
        }
        .verify(false)
        .unwrap();
    }
}
