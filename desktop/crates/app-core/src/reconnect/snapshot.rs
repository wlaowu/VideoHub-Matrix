use super::{Assignment, Lookup, Reconnect, Session};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

// Persisted with the device binding. A new assignment for the same creator
// is a new grant, never a continuation of a retired task.
#[derive(Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
pub struct Assignments {
    pub revision: Option<String>,
    pub current: BTreeMap<String, Assignment>,
    pub retired: BTreeSet<String>,
}

impl Assignments {
    pub fn replace(
        &self,
        session: &Session,
        revision: &str,
        rows: Vec<Assignment>,
    ) -> Option<Self> {
        if revision.is_empty()
            || !revision.bytes().all(|n| n.is_ascii_digit())
            || (revision.len() > 1 && revision.starts_with('0'))
            || self
                .revision
                .as_ref()
                .is_some_and(|r| (r.len(), r.as_str()) > (revision.len(), revision))
        {
            return None;
        }
        let mut current = BTreeMap::new();
        let mut creators = BTreeSet::new();
        for row in rows {
            let id = &row.assignment_id;
            if row.platform != "douyin"
                || row.creator_uid.is_empty()
                || !row.creator_uid.bytes().all(|n| n.is_ascii_digit())
                || !crate::collection::valid_id(id)
                || self.retired.contains(id)
                || !creators.insert((row.platform.clone(), row.creator_uid.clone()))
            {
                return None;
            }
            if let Some(original) = self.current.get(id) {
                let mut check = Reconnect::new(session.workspace.clone(), original.clone());
                let request = check.begin(Some(session))?;
                if !check.finish(
                    request,
                    Some(session),
                    Lookup::Success {
                        version: 1,
                        body: &serde_json::to_vec(&row).ok()?,
                    },
                ) {
                    return None;
                }
            }
            if current.insert(id.clone(), row).is_some() {
                return None;
            }
        }
        if self.revision.as_deref() == Some(revision) && self.current != current {
            return None;
        }
        let mut retired = self.retired.clone();
        retired.extend(
            self.current
                .keys()
                .filter(|k| !current.contains_key(*k))
                .cloned(),
        );
        Some(Self {
            revision: Some(revision.into()),
            current,
            retired,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::reconnect::Workspace;
    #[test]
    fn transfer_preserves_other_assignment_and_rejects_stale_revision_and_retired_id() {
        let data: serde_json::Value = serde_json::from_str(include_str!(
            "../../../../contracts/fixtures/workstation-v1.json"
        ))
        .unwrap();
        let a: Assignment = serde_json::from_value(data["assignment"].clone()).unwrap();
        let mut b = a.clone();
        b.creator_uid = "0000456".into();
        b.assignment_id = "other".into();
        let session = Session {
            workspace: Workspace {
                workspace_id: "w".into(),
                organization_id: "m".into(),
                workstation_id: "s".into(),
            },
            session_id: "session".into(),
        };
        let first = Assignments::default()
            .replace(&session, "9", vec![a.clone(), b.clone()])
            .unwrap();
        assert!(first.replace(&session, "9", vec![a.clone()]).is_none());
        assert!(
            first
                .replace(&session, "10", vec![a.clone(), a.clone()])
                .is_none()
        );
        let second = first.replace(&session, "10", vec![b.clone()]).unwrap();
        assert!(second.current.get("other") == Some(&b));
        assert!(
            second
                .replace(&session, "9", vec![a.clone(), b.clone()])
                .is_none()
        );
        assert!(
            second
                .replace(&session, "11", vec![a.clone(), b.clone()])
                .is_none()
        );
        let mut changed = b.clone();
        changed.creator_uid = a.creator_uid.clone();
        assert!(second.replace(&session, "11", vec![changed]).is_none());
        let back = Assignment {
            assignment_id: "assignment-9".into(),
            ..a
        };
        let third = second.replace(&session, "11", vec![b, back]).unwrap();
        assert_eq!(third.current.len(), 2);
        assert!(third.retired.contains("assignment-7"));
    }
}
