use super::*;
use crate::publisher::SecretStorage;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub(in crate::publisher) struct LegacyGoogleApplication {
    pub client: GoogleClient,
    pub label: String,
    pub created_at: f64,
    pub updated_at: f64,
}

/// Decrypted data exists only during the explicit, owner-checked claim.
pub(in crate::publisher) struct LegacyGoogleLibrary {
    pub applications: Vec<LegacyGoogleApplication>,
    pub bindings: Vec<(String, String)>,
}

struct EncryptedApplication {
    id: String,
    label: String,
    ciphertext: Vec<u8>,
    created_at: f64,
    updated_at: f64,
}

pub(in crate::publisher) struct LegacyGoogleSnapshot {
    applications: Vec<EncryptedApplication>,
    bindings: Vec<(String, String)>,
}

fn invalid() -> Error {
    Error::business(
        "legacy_google_invalid",
        "历史 Google 应用库或账号关联无效，未认领；原文件保留。",
    )
}

impl LegacyGoogleLibrary {
    pub fn snapshot(db: &Connection) -> Result<LegacyGoogleSnapshot> {
        let exists = |table: &str| -> Result<bool> {
            Ok(db
                .query_row(
                    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1",
                    [table],
                    |_| Ok(true),
                )
                .optional()?
                .unwrap_or(false))
        };
        let mut applications = Vec::new();
        if exists("google_applications")? {
            let columns: Vec<String> = db
                .prepare("SELECT name FROM pragma_table_info('google_applications') ORDER BY cid")?
                .query_map([], |r| r.get(0))?
                .collect::<std::result::Result<_, _>>()?;
            if columns
                != [
                    "client_id",
                    "label",
                    "encrypted_secret",
                    "created_at",
                    "updated_at",
                ]
            {
                return Err(invalid());
            }
            let mut query = db.prepare("SELECT client_id,label,encrypted_secret,created_at,updated_at FROM google_applications ORDER BY rowid")?;
            applications = query
                .query_map([], |row| {
                    Ok(EncryptedApplication {
                        id: row.get(0)?,
                        label: row.get(1)?,
                        ciphertext: row.get(2)?,
                        created_at: row.get(3)?,
                        updated_at: row.get(4)?,
                    })
                })?
                .collect::<std::result::Result<Vec<_>, _>>()?;
        }
        let bindings = if exists("google_account_applications")? {
            // A future reference format must not be silently discarded during a legacy claim.
            let columns:Vec<String>=db.prepare("SELECT name FROM pragma_table_info('google_account_applications') ORDER BY cid")?.query_map([],|r|r.get(0))?.collect::<std::result::Result<_,_>>()?;
            let original = columns == ["account_id", "client_id"];
            let frozen = columns == ["account_id", "client_id", "credential_key"];
            if !original && (!frozen || db.query_row("SELECT EXISTS(SELECT 1 FROM google_account_applications WHERE credential_key<>'')", [], |r|r.get::<_,bool>(0))?) {
                return Err(invalid());
            }
            db.prepare(
                "SELECT account_id,client_id FROM google_account_applications ORDER BY rowid",
            )?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<std::result::Result<Vec<_>, _>>()?
        } else {
            Vec::new()
        };
        Ok(LegacyGoogleSnapshot {
            applications,
            bindings,
        })
    }
}

impl LegacyGoogleSnapshot {
    pub fn append_fingerprint(&self, body: &mut Vec<Value>) {
        if self.applications.is_empty() && self.bindings.is_empty() {
            return;
        }
        let applications: Vec<_> = self
            .applications
            .iter()
            .map(|a| {
                let hex: String = a.ciphertext.iter().map(|b| format!("{b:02x}")).collect();
                json!([a.id, a.label, hex, a.created_at, a.updated_at])
            })
            .collect();
        body.push(json!(applications));
        body.push(json!(self.bindings));
    }

    pub fn decrypt(
        self,
        source: &dyn SecretStorage,
        owner: Option<&Owner>,
        accounts: &[crate::publisher::GoogleAccount],
    ) -> Result<LegacyGoogleLibrary> {
        let ids: BTreeSet<_> = self.applications.iter().map(|a| a.id.as_str()).collect();
        if ids.len() != self.applications.len()
            || self.bindings.iter().any(|(account, id)| {
                !ids.contains(id.as_str()) || !accounts.iter().any(|a| &a.id == account)
            })
        {
            return Err(invalid());
        }
        let mut applications = Vec::new();
        for app in self.applications {
            if !app.created_at.is_finite() || !app.updated_at.is_finite() {
                return Err(invalid());
            }
            let plaintext =
                source.unseal(&app.ciphertext, &google_application_entropy(&app.id, owner))?;
            let secret = String::from_utf8(plaintext).map_err(|_| invalid())?;
            applications.push(LegacyGoogleApplication {
                client: validate_google_client(&app.id, &secret)?,
                label: app.label,
                created_at: app.created_at,
                updated_at: app.updated_at,
            });
        }
        Ok(LegacyGoogleLibrary {
            applications,
            bindings: self.bindings,
        })
    }
}
