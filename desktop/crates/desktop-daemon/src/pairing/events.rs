use super::http::{Failure, Result};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    version: u8,
    revision: String,
    scope: String,
}

#[derive(Default)]
pub(super) struct Frames {
    bytes: Vec<u8>,
    change: bool,
    data: Option<Vec<u8>>,
}

#[derive(Default)]
pub(super) struct Hint {
    pub revision: Option<u128>,
    pub eligibility: bool,
}

pub(super) fn revision(s: &str) -> Result<u128> {
    let value = s.parse::<u128>().map_err(|_| Failure::Invalid)?;
    if value.to_string() != s {
        return Err(Failure::Invalid);
    }
    Ok(value)
}

impl Frames {
    // TCP chunks need not correspond to SSE lines or UTF-8 characters.
    pub fn push(&mut self, chunk: &[u8]) -> Result<Hint> {
        let mut hint = Hint::default();
        for b in chunk {
            if *b != b'\n' {
                if self.bytes.len() >= 8192 {
                    return Err(Failure::Invalid);
                }
                self.bytes.push(*b);
                continue;
            }
            let line = self.bytes.strip_suffix(b"\r").unwrap_or(&self.bytes);
            if line.is_empty() {
                if self.change {
                    let data = self.data.take().ok_or(Failure::Invalid)?;
                    if !data.starts_with(b"{") {
                        return Err(Failure::Invalid);
                    }
                    let v: Change = serde_json::from_slice(&data).map_err(|_| Failure::Invalid)?;
                    if v.version != 1 || !matches!(v.scope.as_str(), "assignments" | "eligibility")
                    {
                        return Err(Failure::Invalid);
                    }
                    hint.eligibility |= v.scope == "eligibility";
                    hint.revision = hint.revision.max(Some(revision(&v.revision)?));
                }
                self.change = false;
                self.data = None;
            } else if let Some(name) = line.strip_prefix(b"event:") {
                self.change = name.trim_ascii() == b"change";
            } else if let Some(data) = line.strip_prefix(b"data:")
                && self.data.replace(data.trim_ascii().to_vec()).is_some()
            {
                return Err(Failure::Invalid);
            }
            self.bytes.clear();
        }
        Ok(hint)
    }
}
