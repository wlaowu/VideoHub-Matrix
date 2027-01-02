//! Paired collection and the regular station heartbeat share one listener.
//! No background reader: every other request stays in the scripted order.
use super::*;
use tokio::time::{Instant, timeout_at};

const HEARTBEAT: &str = "POST /api/account/v1/workstations/heartbeat HTTP/1.1";
const RECOVERY: &str = "POST /api/account/v1/workstations/sync HTTP/1.1";
const ASSIGNMENTS: &str = "POST /api/account/v1/workstations/assignments HTTP/1.1";

fn check_session(w: &Wire) {
    let mut auth = w.headers.lines().filter_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("authorization")
            .then(|| value.trim())
    });
    assert!(
        auth.next().is_some_and(|value| value
            .split_once(' ')
            .is_some_and(|(scheme, token)| scheme.eq_ignore_ascii_case("bearer")
                && token == "fixture-only-not-a-credential"))
            && auth.next().is_none(),
        "unexpected device authorization"
    );
    assert!(!w.headers.to_ascii_lowercase().contains("x-lab"));
}

async fn heartbeat(w: Wire) {
    w.check("POST", "workstations/heartbeat");
    let fixture = &sample()["heartbeat"];
    assert_eq!(w.body, fixture["request"], "invalid heartbeat body");
    w.reply(200, &fixture["response"]).await;
}

fn check_recovery(w: &Wire) {
    w.check("POST", "workstations/sync");
    assert_eq!(
        w.body,
        common::fixture()["workstation"]["recovery"]["request"],
        "invalid recovery body"
    );
}

pub(super) async fn api(server: &TcpListener, method: &str, path: &str) -> Wire {
    // One budget for the expected request, including all interleaved traffic.
    timeout(Duration::from_secs(5), async {
        loop {
            let w = incoming(server).await;
            check_session(&w);
            match w.headers.lines().next() {
                Some(HEARTBEAT) => heartbeat(w).await,
                Some(RECOVERY) if path != "workstations/sync" => {
                    check_recovery(&w);
                    w.reply(
                        200,
                        &common::fixture()["workstation"]["recovery"]["response"],
                    )
                    .await;
                }
                Some(ASSIGNMENTS) if path != "workstations/assignments" => {
                    let fixture = &sample()["assignments"];
                    assert_eq!(w.body, fixture["request"]);
                    w.reply(200, &fixture["response"]).await;
                }
                _ => {
                    w.check(method, path);
                    return w;
                }
            }
        }
    })
    .await
    .expect("timed out waiting for the expected Matrix request")
}

// Explicit permission changes must supply their own holds and must not be
// intercepted by the normal collection responder.
pub(super) async fn assignments(server: &TcpListener) {
    let w = api(server, "POST", "workstations/assignments").await;
    let fixture = &sample()["assignments"];
    assert_eq!(w.body, fixture["request"]);
    w.reply(200, &fixture["response"]).await;
}
pub(super) async fn recovery(server: &TcpListener) -> Wire {
    let w = api(server, "POST", "workstations/sync").await;
    check_recovery(&w);
    w
}

pub(super) async fn quiet(server: &TcpListener) {
    let deadline = Instant::now() + Duration::from_millis(400);
    while let Ok(accepted) = timeout_at(deadline, server.accept()).await {
        let (socket, _) = accepted.unwrap();
        timeout_at(deadline, async {
            let w = common::incoming_from(server, Some(socket)).await;
            check_session(&w);
            heartbeat(w).await;
        })
        .await
        .expect("unexpected unfinished request during quiet interval");
    }
}
