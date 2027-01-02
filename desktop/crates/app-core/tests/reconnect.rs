use serde_json::{Value, json};
use videohub_matrix_core::reconnect::{Assignment, Lookup, Reconnect, Session, Workspace};

fn success(body: &[u8]) -> Lookup<'_> {
    Lookup::Success { version: 1, body }
}

fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../contracts/fixtures/workstation-v1.json"
    ))
    .unwrap()
}

fn session(data: &Value) -> Session {
    Session {
        workspace: Workspace {
            workspace_id: "workspace-a".into(),
            organization_id: data["organizationId"].as_str().unwrap().into(),
            workstation_id: data["station"]["workstationId"].as_str().unwrap().into(),
        },
        session_id: data["station"]["sessionId"].as_str().unwrap().into(),
    }
}

fn task(data: &Value) -> Reconnect {
    let assignment: Assignment = serde_json::from_value(data["assignment"].clone()).unwrap();
    Reconnect::new(session(data).workspace, assignment)
}

#[test]
fn t04_requires_the_exact_v1_creator_including_leading_zeroes() {
    let data = fixture();
    let current = session(&data);
    let mut task = task(&data);
    let version = data["version"].as_u64().unwrap();
    let mut assignment = data["assignment"].clone();
    for (uid, expected) in [
        (json!("0012345678901234567890123456789"), true),
        (json!("12345678901234567890123456789"), false),
        (json!("0012345678901234567890123456788"), false),
    ] {
        assignment["creatorUid"] = uid;
        let request = task.begin(Some(&current)).unwrap();
        let body = serde_json::to_vec(&assignment).unwrap();
        assert_eq!(
            task.finish(
                request,
                Some(&current),
                Lookup::Success {
                    version,
                    body: &body
                }
            ),
            expected
        );
    }
}

#[test]
fn t05_rejects_a_superseded_lookup_even_in_the_same_session() {
    let data = fixture();
    let current = session(&data);
    let mut task = task(&data);
    let reply = serde_json::to_vec(&data["assignment"]).unwrap();
    let old = task.begin(Some(&current)).unwrap();
    let latest = task.begin(Some(&current)).unwrap();
    assert!(!task.finish(old, Some(&current), success(&reply)));
    assert!(task.finish(latest, Some(&current), success(&reply)));

    let old = task.begin(Some(&current)).unwrap();
    let latest = task.begin(Some(&current)).unwrap();
    assert!(!task.finish(latest, Some(&current), Lookup::Disconnected));
    assert!(!task.finish(old, Some(&current), success(&reply)));

    let pending = task.begin(Some(&current)).unwrap();
    assert!(task.begin(None).is_none());
    assert!(!task.finish(pending, Some(&current), success(&reply)));
}

#[test]
fn t05_a_transfer_does_not_rebind_or_block_an_independent_task() {
    let data = fixture();
    let current = session(&data);
    let mut original = task(&data);
    let mut other_data = data.clone();
    other_data["assignment"]["assignmentId"] = json!("assignment-9");
    other_data["assignment"]["creatorUid"] = json!("0088");
    let mut other = task(&other_data);
    let wrong_task = original.begin(Some(&current)).unwrap();
    let independent = other.begin(Some(&current)).unwrap();
    assert_eq!(independent.assignment_id(), "assignment-9");
    let other_reply = serde_json::to_vec(&other_data["assignment"]).unwrap();
    assert!(!other.finish(wrong_task, Some(&current), success(&other_reply)));

    let mut moved = data["assignment"].clone();
    moved["assignmentId"] = data["moved"]["assignmentId"].clone();
    let reply = serde_json::to_vec(&moved).unwrap();
    for _ in 0..2 {
        let request = original.begin(Some(&current)).unwrap();
        assert_eq!(request.assignment_id(), "assignment-7");
        assert!(!original.finish(request, Some(&current), success(&reply)));
    }
    assert!(other.finish(independent, Some(&current), success(&other_reply)));
}

#[test]
fn t05_rechecks_workspace_owner_and_current_session_at_completion() {
    let data = fixture();
    let current = session(&data);
    let mut task = task(&data);
    let body = serde_json::to_vec(&data["assignment"]).unwrap();
    let mut workspace = current.clone();
    workspace.workspace.workspace_id = "workspace-b".into();
    let mut organization = current.clone();
    organization.workspace.organization_id = "matrix-b".into();
    let mut station = current.clone();
    station.workspace.workstation_id = data["moved"]["workstationId"].as_str().unwrap().into();
    for wrong in [workspace, organization, station] {
        assert!(task.begin(Some(&wrong)).is_none());
        let request = task.begin(Some(&current)).unwrap();
        assert!(!task.finish(request, Some(&wrong), success(&body)));
    }
    let old = task.begin(Some(&current)).unwrap();
    let mut renewed = current.clone();
    renewed.session_id = "session-3".into();
    assert!(!task.finish(old, Some(&renewed), success(&body)));
    let lost = task.begin(Some(&renewed)).unwrap();
    assert!(!task.finish(lost, None, success(&body)));
    let fresh = task.begin(Some(&renewed)).unwrap();
    assert!(task.finish(fresh, Some(&renewed), success(&body)));
}

#[test]
fn malformed_local_context_cannot_authorize_even_if_both_sides_match() {
    let data = fixture();
    for invalid in ["", " ", " id", "id\n", "id\0x"] {
        let mut current = session(&data);
        current.workspace.workspace_id = invalid.into();
        let mut local = Reconnect::new(
            current.workspace.clone(),
            serde_json::from_value(data["assignment"].clone()).unwrap(),
        );
        assert!(local.begin(Some(&current)).is_none());
        for path in [
            "/organizationId",
            "/station/workstationId",
            "/station/sessionId",
            "/assignment/assignmentId",
            "/assignment/platform",
            "/assignment/creatorUid",
        ] {
            let mut damaged = data.clone();
            *damaged.pointer_mut(path).unwrap() = json!(invalid);
            assert!(
                task(&damaged).begin(Some(&session(&damaged))).is_none(),
                "{path}"
            );
        }
    }
}

#[test]
fn t04_rejects_scientific_notation_without_converting_opaque_ids() {
    let mut data = fixture();
    for uid in ["1e+23", "-.42E5", "123.E-45", "9.12e34"] {
        data["assignment"]["creatorUid"] = json!(uid);
        assert!(task(&data).begin(Some(&session(&data))).is_none());
    }
    for uid in ["CreatorE2", "123abc", "7e-"] {
        data["assignment"]["creatorUid"] = json!(uid);
        let current = session(&data);
        let mut task = task(&data);
        let request = task.begin(Some(&current)).unwrap();
        let body = serde_json::to_vec(&data["assignment"]).unwrap();
        assert!(task.finish(request, Some(&current), success(&body)));
    }
}

#[test]
fn v1_errors_and_disconnect_pause_until_a_fresh_matching_lookup() {
    let data = fixture();
    let current = session(&data);
    let mut task = task(&data);
    let matching = serde_json::to_vec(&data["assignment"]).unwrap();
    let mut check = |lookup: Lookup<'_>| {
        let request = task.begin(Some(&current)).unwrap();
        task.finish(request, Some(&current), lookup)
    };
    assert!(check(success(&matching)));
    let errors = data["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 4);
    for (error, status) in errors.iter().zip([401, 403, 409, 503]) {
        assert_eq!(error["status"], status);
        let body = serde_json::to_vec(error).unwrap();
        assert!(!check(Lookup::Failure {
            status,
            body: &body
        }));
        assert!(!check(Lookup::Failure {
            status,
            body: &matching
        }));
        assert!(!check(success(&body)));
    }
    assert!(!check(Lookup::Failure {
        status: 500,
        body: &matching
    }));
    assert!(!check(Lookup::Disconnected));
    assert!(!check(Lookup::Success {
        version: 2,
        body: &matching
    }));
    assert!(check(success(&matching)));
}

#[test]
fn a_late_failure_cannot_cancel_a_newer_attempt() {
    let data = fixture();
    let current = session(&data);
    let mut task = task(&data);
    let old = task.begin(Some(&current)).unwrap();
    let latest = task.begin(Some(&current)).unwrap();
    assert!(!task.finish(old, Some(&current), Lookup::Disconnected));
    let body = serde_json::to_vec(&data["assignment"]).unwrap();
    assert!(task.finish(latest, Some(&current), success(&body)));
}

#[test]
fn t04_only_an_unambiguous_assignment_object_can_match() {
    let data = fixture();
    let current = session(&data);
    let mut task = task(&data);
    let mut rejected = |body: &[u8]| {
        let request = task.begin(Some(&current)).unwrap();
        assert!(!task.finish(request, Some(&current), success(body)));
    };
    for (field, value) in [
        ("creatorUid", json!(12345)),
        ("creatorUid", Value::Null),
        ("creatorUid", json!("")),
        ("platform", json!("Douyin")),
        ("platform", json!("tiktok")),
        ("sessionId", data["station"]["sessionId"].clone()),
        ("status", json!(403)),
    ] {
        let mut invalid = data["assignment"].clone();
        invalid[field] = value;
        rejected(&serde_json::to_vec(&invalid).unwrap());
    }
    rejected(b"{");
    rejected(br#"{"assignmentId":"assignment-7","platform":"douyin"}"#);
    rejected(&[0xff]);
    rejected(br#"{"assignmentId":"assignment-7","platform":"douyin","creatorUid":"x","creatorUid":"0012345678901234567890123456789"}"#);
    rejected(br#"["assignment-7","douyin","0012345678901234567890123456789"]"#);
}
