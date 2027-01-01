use super::*;

#[tokio::test]
async fn name_collision_revision_conflict_and_lost_write_are_local_and_never_replayed() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _events, initial) = online(&root, &server).await;
    for (status, code, expected) in [
        (400, "INVALID_INPUT", "invalidName"),
        (409, "DISPLAY_NAME_TAKEN", "nameTaken"),
    ] {
        let (result, ()) = tokio::join!(
            profile_command(&root, &initial, rename("冲突名", R1)),
            async {
                let write = authenticated(&server, "profile").await;
                assert_eq!(write.body["displayName"], "冲突名");
                write.reply(status, &json!({"version":1,"code":code})).await;
            }
        );
        assert!(matches!(result,Err(e) if e==expected));
        assert!(json!(published_events(&root).await) == json!(initial));
    }
    let (stale, ()) = tokio::join!(
        profile_command(&root, &initial, rename("并发", R1)),
        async {
            authenticated(&server, "profile")
                .await
                .reply(
                    409,
                    &json!({"version":1,"code":"PROFILE_REVISION_CONFLICT"}),
                )
                .await;
            let read = authenticated(&server, "profile").await;
            assert_eq!(read.body, json!({"version":1}));
            read.reply(200, &card("另一编辑者", "ADMIN", R2)).await;
        }
    );
    assert!(matches!(stale,Err(e) if e=="revisionConflict"));
    let external = published_events(&root).await;
    assert_eq!(json!(external)["displayName"], "另一编辑者");
    assert!(
        profile_command(&root, &external, rename("迟到", R1))
            .await
            .is_err()
    );
    quiet(&server).await;
    let (saved, ()) = tokio::join!(
        profile_command(&root, &external, rename("读回结果", R2)),
        async {
            let write = authenticated(&server, "profile").await;
            assert_eq!(write.body["displayName"], "读回结果");
            drop(write);
            let read = authenticated(&server, "profile").await;
            assert_eq!(read.body, json!({"version":1}));
            read.reply(200, &card("读回结果", "USER", "9007199254740995"))
                .await;
        }
    );
    assert_eq!(json!(saved.unwrap())["displayName"], "读回结果");
    quiet(&server).await;
}

#[tokio::test]
async fn invalid_or_cross_session_replies_never_replace_confirmed_names_or_grants() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _events, initial) = online(&root, &server).await;
    for (key, bad) in [
        ("workstationId", json!("other")),
        ("sessionId", json!("expired")),
        ("version", json!(2)),
        ("profileRevision", json!(42)),
        ("profileRevision", json!("01")),
        ("profileRevision", json!("87")),
        ("profileRevision", json!(R1)),
        ("machineName", json!("\u{200b}")),
        ("displayNameSource", json!("ROOT")),
        ("displayName", json!("x\u{202e}")),
        ("firstBoundAt", Value::Null),
        ("lastBoundAt", json!("31/12/2026")),
        ("architecture", json!("x32")),
        ("extra", Value::Null),
        ("missing", Value::Null),
    ] {
        let mut body = card("未确认", "ADMIN", R2);
        if key == "missing" {
            body.as_object_mut().unwrap().remove("lastBoundAt");
        } else {
            body[key] = bad;
        }
        act(&root, Phase::Connected, Action::Retry).await;
        assignments_at(&server, "87").await;
        sync(&server).await;
        authenticated(&server, "profile")
            .await
            .reply(200, &body)
            .await;
        let v = json!(published_events(&root).await);
        assert_eq!(v["profileStatus"], "UNAVAILABLE", "{key}");
        for name in [
            "displayName",
            "profileRevision",
            "displayNameSource",
            "firstBoundAt",
            "assignments",
            "revision",
            "holds",
        ] {
            assert_eq!(v[name], json!(initial)[name], "{key}/{name}");
        }
    }
    act(&root, Phase::Connected, Action::Retry).await;
    assignments_at(&server, "87").await;
    sync(&server).await;
    authenticated(&server, "profile")
        .await
        .reply(200, &card("确认", "ADMIN", R2))
        .await;
    assert_eq!(json!(published_events(&root).await)["displayName"], "确认");
}

#[tokio::test]
async fn unauthorized_profile_write_cannot_relogin_or_publish_a_name() {
    for (http, phase) in [(401, Phase::Invalid), (403, Phase::Disabled)] {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("station");
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (child, _events, initial) = online(&root, &server).await;
        let (result, ()) = tokio::join!(
            profile_command(&root, &initial, rename("拒绝", R1)),
            async {
                authenticated(&server, "profile")
                    .await
                    .reply(http, &json!({"version":1,"code":"STATION_DENIED"}))
                    .await;
                if http == 403 {
                    let check = incoming(&server).await;
                    check.check("POST", "workstations/pairing/status");
                    let id = check.body["requestId"].clone();
                    check.reply(200,&json!({"version":1,"requestId":id,"state":"DISABLED","code":null,"expiresAt":null})).await;
                }
            }
        );
        assert!(result.is_err());
        let current = view(&root, phase).await;
        assert!(!current.events && current.assignments.is_empty());
        assert_eq!(json!(current)["displayName"], "一号站");
        drop(child);
        let _again = start_profile(&root, &server, Some("new"));
        let restored = view(&root, phase).await;
        assert_eq!(json!(restored)["displayName"], "一号站");
        quiet(&server).await;
    }
}

#[tokio::test]
async fn throttled_write_keeps_the_session_and_recovers_by_read_only() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join("station");
    let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let (_child, _events, initial) = online(&root, &server).await;
    let (result, ()) = tokio::join!(
        profile_command(&root, &initial, rename("受限", R1)),
        async {
            let mut write = authenticated(&server, "profile").await;
            write.socket.write_all(b"HTTP/1.1 429 Too Many Requests\r\nRetry-After: 2\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await.unwrap();
        }
    );
    assert!(matches!(result,Err(e) if e=="rateLimited"));
    let limited = published_events(&root).await;
    assert_eq!(json!(limited)["profileStatus"], "LIMITED");
    assert_eq!(json!(limited)["displayName"], "一号站");
    assert!(
        profile_command(&root, &limited, rename("受限", R1))
            .await
            .is_err()
    );
    assert!(
        timeout(Duration::from_secs(1), server.accept())
            .await
            .is_err()
    );
    let read = authenticated(&server, "profile").await;
    assert_eq!(read.body, json!({"version":1}));
    read.reply(200, &card("已核对", "ADMIN", R2)).await;
    quiet(&server).await;
    let recovered = json!(published_events(&root).await);
    assert_eq!(recovered["profileStatus"], "READY");
    assert_eq!(recovered["displayName"], "已核对");
    assert_eq!(recovered["assignments"], json!(initial)["assignments"]);
}
