use super::*;
use serde_json::json;

#[test]
fn machine_name_fallback_is_short_and_bound_to_the_original_public_key() {
    let prefix = if cfg!(debug_assertions) {
        "开发工作站-"
    } else {
        "工作站-"
    };
    let other = Proof::new("").unwrap();
    for input in [
        "",
        "  ",
        "\twrong",
        "host\u{0085}",
        "bad\u{2028}name",
        "\u{2029}",
        &"a".repeat(81),
    ] {
        let original = Proof::new(input).unwrap();
        let suffix = original
            .name
            .strip_prefix(prefix)
            .expect("expected an environment-specific default");
        assert_eq!(suffix.len(), 10);
        let bytes = decode(&original.public_key().unwrap()).unwrap();
        let hash = ring::digest::digest(&ring::digest::SHA256, &bytes);
        let expected = hash.as_ref()[..5]
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<String>();
        assert!(suffix == expected && original.name != other.name);
        let restored: Proof = serde_json::from_value(json!(original)).unwrap();
        assert!(
            restored.name == original.name
                && restored.public_key().unwrap() == original.public_key().unwrap()
        );
    }
    assert_eq!(Proof::new("ROOM-17").unwrap().name, "ROOM-17");
}

#[test]
fn legacy_proof_keeps_original_key_application_station_and_assignment() {
    let original = Proof::new("原名").unwrap();
    let old = json!({"key":original.key, "request":original.request,"name":"原名", "applied":true,
        "login":null, "station":"station-a", "stopped":null,"assignments":{
            "current":{"a":{"assignmentId":"a","platform":"douyin","creatorUid":"0123"}},
            "retired":["old"], "revision":"87"}, "recovery":null});
    let recovered: Proof = serde_json::from_value(old.clone()).unwrap();
    assert!(
        recovered.request == original.request
            && recovered.public_key().unwrap() == original.public_key().unwrap()
    );
    assert_eq!(recovered.station.as_deref(), Some("station-a"));
    assert_eq!(recovered.name, "原名");
    assert_eq!(recovered.assignments.current["a"].creator_uid, "0123");
    assert!(recovered.assignments.retired.contains("old") && !recovered.can_display_assignments());
    let mut future = old;
    future["unknown"] = json!(true);
    assert!(serde_json::from_value::<Proof>(future).is_err());
}
