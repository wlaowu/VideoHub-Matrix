use super::*;
use crate::pairing::{Session, Workspace, http::Api};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};

async fn receive(peer: &TcpListener, path: &str, identity: &str) -> (TcpStream, Value) {
    let mut reader = BufReader::new(
        timeout(Duration::from_secs(5), peer.accept())
            .await
            .unwrap()
            .unwrap()
            .0,
    );
    let mut headers = String::new();
    while !headers.ends_with("\r\n\r\n") {
        assert_ne!(reader.read_line(&mut headers).await.unwrap(), 0)
    }
    assert_eq!(
        headers.lines().next().unwrap(),
        format!("POST {path} HTTP/1.1")
    );
    let mut auth = headers
        .lines()
        .filter(|l| l.to_ascii_lowercase().starts_with("authorization:"));
    assert!(
        auth.next()
            .is_some_and(|l| l.split_once(": ").unwrap().1 == format!("Bearer {identity}"))
            && auth.next().is_none()
    );
    let n = headers
        .to_ascii_lowercase()
        .lines()
        .find_map(|l| l.strip_prefix("content-length: "))
        .unwrap()
        .parse()
        .unwrap();
    let mut bytes = vec![0; n];
    reader.read_exact(&mut bytes).await.unwrap();
    (reader.into_inner(), serde_json::from_slice(&bytes).unwrap())
}
async fn answer(mut sock: TcpStream, status: u16, body: Value) {
    let body = body.to_string();
    sock.write_all(format!("HTTP/1.1 {status} Test\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",body.len()).as_bytes()).await.unwrap();
}
fn service(peer: &TcpListener, root: &Path, id: &str) -> (Service, watch::Sender<View>) {
    let identity = Workspace {
        workspace_id: format!("ws-{id}"),
        organization_id: "org".into(),
        workstation_id: id.into(),
    };
    let access = Access {
        session: Session {
            workspace: identity,
            session_id: format!("session-{id}"),
        },
        token: format!("device-{id}"),
        expiry: OffsetDateTime::now_utc() + time::Duration::hours(1),
    };
    let (tx, state) = watch::channel(View {
        instance: "instance".into(),
        stamp: "test".into(),
        phase: Phase::Connected,
        organization_id: "org".into(),
        device_name: id.into(),
        display_name: None,
        display_name_source: None,
        machine_name: None,
        auto_apply_at: None,
        profile_revision: None,
        profile_status: None,
        approved_at: None,
        bound_at: None,
        first_bound_at: None,
        first_bound_at_unknown: false,
        last_bound_at: None,
        workstation_id: Some(id.into()),
        code: None,
        expires_at: None,
        revision: Some("1".into()),
        assignments: vec![],
        retired: 0,
        holds: vec![],
        key_version: Some("k1".into()),
        policy_unavailable: false,
        last_heartbeat: None,
        events: true,
        can_logout: true,
    });
    let base = format!("http://{}/api/account/v1", peer.local_addr().unwrap());
    (
        Service {
            root: root.to_owned(),
            binding: id.into(),
            client: Api::new(&base).unwrap().client,
            base,
            access,
            state,
            refresh: Default::default(),
            policy: crate::foundation::RequestPolicy::default(),
            breaker: crate::foundation::CircuitBreaker::new(
                &crate::foundation::RequestPolicy::default(),
            )
            .unwrap(),
            cached: None,
            recheck: None,
            deferred: Default::default(),
            confirmed_candidates: Default::default(),
            policy_snapshot: None,
            last_action: None,
        },
        tx,
    )
}

#[tokio::test]
async fn same_account_two_devices_have_separate_sessions_single_shared_key_and_no_send_after_revocation()
 {
    let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let provider = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let key = Uuid::new_v4().to_string();
    for id in ["a", "b", "revoked", "denied"] {
        let temp = tempfile::tempdir().unwrap();
        let (mut svc, state) = service(&matrix, temp.path(), id);
        let mut db = svc.ledger("tikhub").unwrap();
        let ws = json!({"version":1,"workstationId":id,"provider":"tikhub","policyVersion":"p","batchId":"b","keyVersion":"k1","truncated":false,"jobs":[],"creators":[]});
        let view = CollectionView::parse(&serde_json::to_vec(&ws).unwrap(), id).unwrap();
        let work = svc.execute(
            &mut db,
            &view,
            Action::Search {
                source: Source::Search,
                query: "短剧".into(),
            },
            false,
        );
        let remote = async {
            let session = format!("device-{id}");
            let (auth, q) =
                receive(&matrix, "/api/account/v1/collection/authorize", &session).await;
            assert!(!q.to_string().contains(&key));
            answer(auth,201,json!({"version":1,"decision":"GRANTED","orderId":"o","requestId":q["requestId"],"executionId":"e","keyVersion":"k1","reservedUsdMicros":"0"})).await;
            let (dispatch, mut d) =
                receive(&matrix, "/api/account/v1/collection/dispatch", &session).await;
            assert_eq!(
                d,
                json!({"version":1,"orderId":"o","requestId":q["requestId"],"executionId":"e","keyVersion":"k1","provider":"tikhub"})
            );
            if id == "denied" {
                answer(dispatch, 403, json!({"version":1,"code":"STATION_DENIED"})).await;
                return;
            }
            if id == "revoked" {
                state.send_modify(|v| v.phase = Phase::Disabled)
            }
            d["apiKey"] = json!(key);
            answer(dispatch, 200, d).await;
            if id == "revoked" {
                return;
            }
            let (direct, payload) = receive(
                &provider,
                "/api/v1/douyin/search/fetch_video_search_v5",
                &key,
            )
            .await;
            assert_eq!(payload["keyword"], "短剧");
            assert!(!payload.to_string().contains(&session));
            answer(direct,200,json!({"code":200,"request_id":"test","data":{"status_code":0,"has_more":0,"data":[{"aweme_info":{"aweme_id":"00234","author":{"uid":"0012345678901234567890123","sec_uid":"fixture"}}}]}})).await;
            let (reply, r) =
                receive(&matrix, "/api/account/v1/collection/receipts", &session).await;
            assert!(!r.to_string().contains(&key));
            assert_eq!(r["items"][0]["creatorUid"], "0012345678901234567890123");
            answer(reply,200,json!({"version":1,"orderId":"o","executionId":"e","receiptId":r["receiptId"],"result":"ACK","billing":"ESTIMATED","estimatedUsdMicros":null,"nextPosition":null})).await;
        };
        let (result, ()) =
            tokio::join!(LOOPBACK.scope(provider.local_addr().unwrap(), work), remote);
        assert_eq!(result.is_ok(), matches!(id, "a" | "b"));
        assert!(
            timeout(Duration::from_millis(100), provider.accept())
                .await
                .is_err()
        );
        assert!(
            !std::fs::read(temp.path().join("native-collection-tikhub.sqlite3"))
                .unwrap()
                .windows(key.len())
                .any(|b| b == key.as_bytes())
        );
    }
}
