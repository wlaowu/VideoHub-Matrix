use super::*;

#[tokio::test]
async fn approval_while_stopped_keeps_the_original_application_name_on_the_bound_station() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let child = start(&root, &server, "原申请名称");
    let apply = incoming(&server).await;
    apply.check("POST", "workstations/pairing/apply");
    let mut response = sample()["apply"]["response"].clone();
    response["requestId"] = apply.body["requestId"].clone();
    let original_name = apply.body["deviceName"].clone();
    let key = apply.body["publicKey"].clone();
    apply.reply(200, &response).await;
    view(&root, Phase::Pending).await;
    drop(child);

    let _child = start(&root, &server, "重启后的配置");
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    assert!(status.body["publicKey"] == key && status.body["requestId"] == response["requestId"]);
    assert!(status.body.get("deviceName").is_none());
    response["state"] = json!("APPROVED");
    response["code"] = Value::Null;
    status.reply(200, &response).await;
    let login = complete(&server, &mut response).await;
    assert!(login.body["publicKey"] == key);
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let _events = stream(&server).await;
    let bound = json!(published_events(&root).await);
    assert_eq!(bound["workstationId"], "station-a");
    assert_eq!(
        bound["assignments"],
        sample()["assignments"]["response"]["assignments"]
    );
    assert_eq!(bound["deviceName"], original_name);
}

#[tokio::test]
async fn reapply_preserves_name_and_key_but_replaces_the_rejected_request() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let child = start(&root, &server, "原申请名称");
    let apply = incoming(&server).await;
    let request = apply.body.clone();
    apply.reply(200, &json!({"version":1, "requestId": request["requestId"], "state":"REJECTED", "code":null,"expiresAt":null})).await;
    view(&root, Phase::Rejected).await;
    drop(child);
    let _child = start(&root, &server, "重启后的配置");
    act(&root, Phase::Rejected, Action::Reapply).await;
    let second = incoming(&server).await;
    second.check("POST", "workstations/pairing/apply");
    assert!(second.body["publicKey"] == request["publicKey"]);
    assert!(second.body["requestId"] != request["requestId"]);
    assert_eq!(second.body["deviceName"], request["deviceName"]);
}

fn start_profile(path: &Path, server: &TcpListener, machine: Option<&str>) -> Worker {
    let config = json!({"root":format!("http://{}",server.local_addr().unwrap()),
        "organizationId":"matrix-a", "deviceName":"Matrix 开发工作站",
        "profileEnabled":true, "machineName":machine,
        "vaultKey":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"});
    Worker(
        Command::new(env!("CARGO_BIN_EXE_videohub-matrix-daemon"))
            .arg("--station-lab")
            .arg(path)
            .env("VIDEOHUB_PAIRING_LAB", config.to_string())
            .spawn()
            .unwrap(),
    )
}

async fn naming(root: &Path, child: &mut Worker) -> View {
    timeout(Duration::from_secs(3), async {
        loop {
            assert!(
                child.0.try_wait().unwrap().is_none(),
                "profile-enabled station exited before naming"
            );
            if let Ok(v) = pairing::request(root, Action::Snapshot, None).await
                && json!(v)["phase"] == "NAMING"
            {
                return v;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("no pre-application editor")
}

#[tokio::test]
async fn unattended_apply_uses_the_same_key_based_default_as_the_initial_view() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut child = start_profile(&root, &server, Some("bad\u{0085}name"));
    let before = json!(naming(&root, &mut child).await);
    assert!(before["autoApplyAt"].is_string());
    assert!(before["machineName"].is_null());
    assert!(
        before["displayName"]
            .as_str()
            .unwrap()
            .starts_with("开发工作站-")
    );
    assert!(
        timeout(Duration::from_secs(8), server.accept())
            .await
            .is_err()
    );
    let apply = incoming(&server).await;
    apply.check("POST", "workstations/pairing/apply");
    let device = &apply.body["profile"];
    assert_eq!(device["displayName"], before["displayName"]);
    assert_eq!(device["displayNameSource"], "AUTO");
    assert_eq!(device["machineName"], Value::Null);
    assert_eq!(device["environment"], "development");
    assert_eq!(device["platform"], "windows");
    assert_eq!(device["clientVersion"], env!("CARGO_PKG_VERSION"));
    assert_eq!(apply.body["deviceName"], device["displayName"]);
    assert!(before.get("publicKey").is_none() && before.get("sessionId").is_none());
    let public = B64
        .decode(apply.body["publicKey"].as_str().unwrap())
        .unwrap();
    let hash = ring::digest::digest(&ring::digest::SHA256, &public);
    let fingerprint = hash.as_ref()[..5]
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<String>();
    assert_eq!(device["displayName"], format!("开发工作站-{fingerprint}"));
}

async fn profile_command(root: &Path, current: &View, command: Value) -> Result<View, String> {
    pairing::station_profile(
        root,
        &stamp(current),
        serde_json::from_value(command).unwrap(),
    )
    .await
}

async fn submit_name(root: &Path, current: &View, name: &str) {
    let next = profile_command(root, current, json!({"type":"apply","displayName":name}))
        .await
        .unwrap();
    assert_eq!(json!(next)["phase"], "STARTING");
}

#[tokio::test]
async fn paused_editor_survives_restart_and_taken_name_only_reopens_the_same_application() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut child = start_profile(&root, &server, None);
    let current = naming(&root, &mut child).await;
    let editing = profile_command(&root, &current, json!({"type":"edit"}))
        .await
        .unwrap();
    assert!(json!(editing)["autoApplyAt"].is_null());
    assert!(
        timeout(Duration::from_secs(11), server.accept())
            .await
            .is_err()
    );
    drop(child);
    let mut child = start_profile(&root, &server, Some("host-B"));
    let persisted = naming(&root, &mut child).await;
    assert!(json!(persisted)["autoApplyAt"].is_null());
    assert_eq!(
        json!(persisted)["displayName"],
        json!(current)["displayName"]
    );
    assert!(
        profile_command(&root, &current, json!({"type":"apply","displayName":"old"}))
            .await
            .is_err()
    );
    for invalid in [
        "",
        " ",
        "bad\nname",
        "x\u{2028}y",
        "\u{0085}",
        &"𠮷".repeat(81),
    ] {
        assert!(
            matches!(profile_command(&root,&persisted,json!({"type":"apply","displayName":invalid})).await, Err(e) if e=="invalidName")
        );
    }
    submit_name(&root, &persisted, "上海剪辑-01").await;
    let apply = incoming(&server).await;
    apply.check("POST", "workstations/pairing/apply");
    assert_eq!(apply.body["profile"]["machineName"], "host-B");
    assert_eq!(apply.body["profile"]["displayNameSource"], "USER");
    let first = apply.body.clone();
    apply
        .reply(409, &json!({"version":1,"code":"DISPLAY_NAME_TAKEN"}))
        .await;
    let again = naming(&root, &mut child).await;
    assert!(json!(again)["autoApplyAt"].is_null());
    assert_eq!(json!(again)["profileStatus"], "TAKEN");
    submit_name(&root, &again, &"𠮷".repeat(80)).await;
    let retry = incoming(&server).await;
    retry.check("POST", "workstations/pairing/apply");
    assert!(
        retry.body["requestId"] == first["requestId"]
            && retry.body["publicKey"] == first["publicKey"]
    );
    assert_eq!(retry.body["profile"]["displayName"], "𠮷".repeat(80));
}

fn card(name: &str, source: &str, revision: &str) -> Value {
    json!({"version":1,"workstationId":"station-a","sessionId":"session-2","displayName":name,
           "displayNameSource":source,"profileRevision":revision,"machineName":"ROOM-17","platform":"windows",
           "architecture":"x64","clientVersion":"3.0.0-dev.1","environment":"development",
           "approvedAt":"2026-12-30T06:00:01.000Z","boundAt":"2026-12-30T06:00:02.000Z",
           "firstBoundAt":"2026-12-30T06:00:02.000Z","lastBoundAt":null})
}

async fn login_profile(root: &Path, server: &TcpListener) -> (Worker, Wire, Value) {
    let mut child = start_profile(root, server, Some("ROOM-17"));
    let v = naming(root, &mut child).await;
    assert_eq!(json!(v)["displayName"], "ROOM-17");
    submit_name(root, &v, "一号站").await;
    let apply = incoming(server).await;
    apply.check("POST", "workstations/pairing/apply");
    let first = apply.body.clone();
    assert_eq!(first["profile"]["displayName"], "一号站");
    assert_eq!(first["deviceName"], "一号站");
    assert_eq!(first["profile"]["displayNameSource"], "USER");
    let mut response = sample()["apply"]["response"].clone();
    response["requestId"] = first["requestId"].clone();
    apply.reply(200, &response).await;
    let login = approve(root, server, &mut response).await;
    assert!(login.body["publicKey"] == first["publicKey"]);
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(server).await;
    let profile = authenticated(server, "profile").await;
    assert_eq!(profile.body["version"], 1);
    assert_eq!(profile.body["device"]["machineName"], "ROOM-17");
    assert!(profile.body["device"].get("displayName").is_none());
    (child, profile, first)
}

async fn online(root: &Path, server: &TcpListener) -> (Worker, Wire, View) {
    let (child, profile, _) = login_profile(root, server).await;
    profile
        .reply(200, &card("一号站", "USER", "9007199254740993"))
        .await;
    let events = stream(server).await;
    let v = published_events(root).await;
    assert_eq!(json!(v)["profileRevision"], "9007199254740993");
    (child, events, v)
}

const R1: &str = "9007199254740993";
const R2: &str = "9007199254740994";
fn rename(name: &str, revision: &str) -> Value {
    json!({"type":"rename","displayName":name,"profileRevision":revision})
}

#[tokio::test]
async fn rename_uses_only_the_session_and_profile_revision_and_reconnect_reads_admin_changes() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, events, initial) = online(&root, &server).await;
    let (saved, ()) = tokio::join!(
        profile_command(&root, &initial, rename("改名", R1)),
        async {
            let request = authenticated(&server, "profile").await;
            assert_eq!(
                request.body,
                json!({"version":1,"displayName":"改名","profileRevision":R1})
            );
            request.reply(200, &card("改名", "USER", R2)).await;
        }
    );
    let after = json!(saved.unwrap());
    let before = json!(initial);
    for key in [
        "instance",
        "workstationId",
        "revision",
        "assignments",
        "holds",
        "retired",
        "events",
        "canLogout",
        "firstBoundAt",
    ] {
        assert_eq!(before[key], after[key], "{key}");
    }
    assert!(after.get("sessionId").is_none() && after.get("accessToken").is_none());
    assert_eq!(after["displayName"], "改名");
    assert_eq!(after["profileRevision"], R2);
    assert!(
        profile_command(&root, &initial, rename("迟到", R1))
            .await
            .is_err()
    );
    drop(events);
    assignments_at(&server, "87").await;
    sync(&server).await;
    let read = authenticated(&server, "profile").await;
    assert_eq!(read.body, json!({"version":1}));
    read.reply(200, &card("管理员改名", "ADMIN", "9007199254740995"))
        .await;
    let _again = stream(&server).await;
    let current = json!(published_events(&root).await);
    assert_eq!(current["displayNameSource"], "ADMIN");
    assert_eq!(current["displayName"], "管理员改名");
    assert_eq!(current["assignments"], before["assignments"]);
}

#[tokio::test]
async fn invisible_or_bidi_names_never_leave_ipc_but_family_emoji_can_apply() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut child = start_profile(&root, &server, Some("ROOM-17"));
    let v = naming(&root, &mut child).await;
    let edit = profile_command(&root, &v, json!({"type":"edit"}))
        .await
        .unwrap();
    for name in [
        "\u{200b}",
        "机器\u{202e}01",
        "\u{2060}",
        "a\u{2060}b",
        "\u{00ad}",
        "\u{200d}",
        "x\u{feff}",
        "\u{061c}a",
        "\u{200f}01",
        "\u{2066}0",
    ] {
        let res = profile_command(&root, &edit, json!({"type":"apply","displayName":name})).await;
        assert!(
            matches!(res,Err(e) if e=="invalidName"),
            "invisible or bidi name was not refused at IPC"
        );
    }
    quiet(&server).await;
    submit_name(&root, &edit, "👨‍👩‍👧‍👦").await;
    let apply = incoming(&server).await;
    apply.check("POST", "workstations/pairing/apply");
    assert_eq!(apply.body["profile"]["displayName"], "👨‍👩‍👧‍👦");
    assert_eq!(apply.body["profile"]["displayNameSource"], "USER");
}

#[tokio::test]
async fn invalid_profile_returns_to_editor_without_downgrading_or_retrying() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut child = start_profile(&root, &server, None);
    let v = naming(&root, &mut child).await;
    submit_name(&root, &v, "候选名").await;
    let apply = incoming(&server).await;
    let first = apply.body.clone();
    apply
        .reply(400, &json!({"version":1,"code":"INVALID_PROFILE"}))
        .await;
    let state = timeout(Duration::from_secs(2), async {
        loop {
            let next = pairing::request(&root, Action::Snapshot, None)
                .await
                .unwrap();
            if next.phase != Phase::Starting {
                break json!(next);
            }
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(state["phase"], "NAMING");
    assert_eq!(state["profileStatus"], "INVALID_PROFILE");
    assert!(state["autoApplyAt"].is_null());
    assert!(
        timeout(Duration::from_millis(2300), server.accept())
            .await
            .is_err()
    );
    let retry = naming(&root, &mut child).await;
    submit_name(&root, &retry, "调整后").await;
    let next = incoming(&server).await;
    assert!(
        first["requestId"] == next.body["requestId"]
            && first["publicKey"] == next.body["publicKey"]
    );
    assert_eq!(next.body["profile"]["displayName"], "调整后");
}

#[tokio::test]
async fn only_explicit_legacy_invalid_input_retries_without_metadata_and_unsupported_is_read_only()
{
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut child = start_profile(&root, &server, None);
    let v = naming(&root, &mut child).await;
    submit_name(&root, &v, "一号站").await;
    let apply = incoming(&server).await;
    let mut expected = apply.body.clone();
    assert!(
        expected
            .as_object_mut()
            .unwrap()
            .remove("profile")
            .is_some()
    );
    apply
        .reply(400, &json!({"version":1,"code":"INVALID_INPUT"}))
        .await;
    let fallback = incoming(&server).await;
    fallback.check("POST", "workstations/pairing/apply");
    assert!(fallback.body == expected);
    let mut response = sample()["apply"]["response"].clone();
    response["requestId"] = expected["requestId"].clone();
    fallback.reply(200, &response).await;
    let login = approve(&root, &server, &mut response).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    authenticated(&server, "profile")
        .await
        .reply(404, &json!({}))
        .await;
    let _stream = stream(&server).await;
    let current = published_events(&root).await;
    assert_eq!(json!(current)["profileStatus"], "UNSUPPORTED");
    assert_eq!(json!(current)["displayName"], "一号站");
    assert!(!current.assignments.is_empty());
    assert!(
        profile_command(&root, &current, rename("本地不应保存", "0"))
            .await
            .is_err()
    );
    quiet(&server).await;
}

#[tokio::test]
async fn ambiguous_apply_checks_the_original_without_downgrade_even_after_restart() {
    for legacy in [false, true] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("station");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut child = start_profile(&root, &server, None);
        let v = naming(&root, &mut child).await;
        submit_name(&root, &v, "原申请").await;
        let apply = incoming(&server).await;
        let expected = apply.body.clone();
        if legacy {
            apply
                .reply(400, &json!({"version":1,"code":"INVALID_INPUT"}))
                .await;
            let fallback = incoming(&server).await;
            assert!(fallback.body.get("profile").is_none());
            drop(fallback);
        } else {
            drop(apply);
        }
        view(&root, Phase::Offline).await;
        drop(child);
        let _again = start_profile(&root, &server, Some("changed"));
        let check = incoming(&server).await;
        check.check("POST", "workstations/pairing/status");
        assert!(
            check.body["requestId"] == expected["requestId"]
                && check.body["publicKey"] == expected["publicKey"]
        );
        assert!(check.body.get("deviceName").is_none() && check.body.get("profile").is_none());
        let mut response = sample()["apply"]["response"].clone();
        response["requestId"] = expected["requestId"].clone();
        check.reply(200, &response).await;
        assert_eq!(
            json!(view(&root, Phase::Pending).await)["displayName"],
            "原申请"
        );
        quiet(&server).await;
    }
}

#[tokio::test]
async fn rebind_keeps_admin_identity_even_when_the_application_uses_an_edited_hint() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (child, profile, first) = login_profile(&root, &server).await;
    let mut original = card("管理员站名", "ADMIN", R1);
    profile.reply(200, &original).await;
    let _events = stream(&server).await;
    let bound = published_events(&root).await;
    assert_eq!(json!(bound)["displayName"], "管理员站名");
    drop(child);
    let mut child = start_profile(&root, &server, Some("another-room"));
    let status = incoming(&server).await;
    status.check("POST", "workstations/pairing/status");
    status.reply(200,&json!({"version":1,"requestId":first["requestId"],"state":"UNBOUND","code":null,"expiresAt":null})).await;
    act(&root, Phase::Unbound, Action::Reapply).await;
    let edit = naming(&root, &mut child).await;
    assert_eq!(json!(edit)["displayName"], "管理员站名");
    submit_name(&root, &edit, "重新申请的提示名").await;
    let apply = incoming(&server).await;
    assert!(
        apply.body["requestId"] != first["requestId"]
            && apply.body["publicKey"] == first["publicKey"]
    );
    assert_eq!(apply.body["profile"]["displayNameSource"], "USER");
    assert_eq!(apply.body["profile"]["displayName"], "重新申请的提示名");
    let mut response = sample()["apply"]["response"].clone();
    response["requestId"] = apply.body["requestId"].clone();
    apply.reply(200, &response).await;
    let login = approve(&root, &server, &mut response).await;
    login.reply(200, &sample()["complete"]["response"]).await;
    ready(&server).await;
    let read = authenticated(&server, "profile").await;
    original["machineName"] = json!("another-room");
    original["lastBoundAt"] = json!("2026-12-31T11:15:00.000Z");
    read.reply(200, &original).await;
    let _stream = stream(&server).await;
    let after = json!(published_events(&root).await);
    assert_eq!(after["displayName"], "管理员站名");
    assert_eq!(after["displayNameSource"], "ADMIN");
    assert_eq!(after["firstBoundAt"], json!(bound)["firstBoundAt"]);
    assert_eq!(after["lastBoundAt"], original["lastBoundAt"]);
}

mod recovery;
