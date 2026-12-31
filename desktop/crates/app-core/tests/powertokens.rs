use serde_json::Value;
use videohub_matrix_core::{
    collection::{Ledger, powertokens::*},
    reconnect::{Assignment, Session},
};

fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../contracts/fixtures/powertokens-v1.json"
    ))
    .unwrap()
}
fn time(s: &Value) -> i64 {
    time::OffsetDateTime::parse(
        s.as_str().unwrap(),
        &time::format_description::well_known::Rfc3339,
    )
    .unwrap()
    .unix_timestamp()
}
struct Fake {
    clock: i64,
    renewals: Vec<Option<u64>>,
    registered: Vec<String>,
    attempts: usize,
    lookups: usize,
    reply: Outcome,
    denied: bool,
    allowed: bool,
}
impl Fake {
    fn new() -> Self {
        Self {
            clock: time(&fixture()["grant"]["issuedAt"]),
            renewals: vec![],
            registered: vec![],
            attempts: 0,
            lookups: 0,
            reply: Outcome::Unclear,
            denied: false,
            allowed: true,
        }
    }
}
impl PowerTokens for Fake {
    fn issue(&mut self, session: &Session, generation: Option<u64>) -> Option<Lease> {
        self.renewals.push(generation);
        if self.denied {
            return None;
        }
        Some(Lease::new(
            &session.workspace.workstation_id,
            generation.unwrap_or(0) + 1,
            self.clock,
            self.clock + 86400,
            "fixture-only-test-token".to_owned(),
        ))
    }
    fn register(&mut self, _session: &Session, request: &Registration) -> Option<Order> {
        self.registered.push(request.model.clone());
        if self.denied {
            return None;
        }
        Some(Order {
            id: format!("order-{}", self.registered.len()),
            max_micro_cny: fixture()["order"]["maxMicroCny"].as_str().unwrap().into(),
            lookup_only: false,
        })
    }
    fn submit(
        &mut self,
        _session: &Session,
        token: &str,
        order: &Order,
        request: &Registration,
        input: &[u8],
    ) -> Outcome {
        assert!(token == "fixture-only-test-token");
        assert!(request.matches(input));
        assert_eq!(order.max_micro_cny, "50000");
        if !self.allowed {
            return Outcome::Refused;
        }
        self.attempts += 1;
        self.reply
    }
    fn lookup(&mut self, _session: &Session, id: &str) -> Outcome {
        assert_eq!(id, "order-1");
        self.lookups += 1;
        self.reply
    }
}
fn input() -> Analysis<'static> {
    Analysis {
        task: "analysis-1",
        assignment: "assignment-7",
        revision: "v2",
        operation: "screen",
        model: "primary",
        backup: Some("secondary"),
        input: b"test-input",
    }
}
fn setup(tmp: &tempfile::TempDir, fresh: bool) -> (Ledger, Session) {
    let db = Ledger::open(
        &tmp.path().join("models"),
        fresh,
        "test",
        "org",
        "device",
        &[Assignment {
            assignment_id: "assignment-7".into(),
            creator_uid: "00123".into(),
            platform: "douyin".into(),
        }],
    )
    .unwrap();
    let s = db.bind("station-a".into(), "session".into()).unwrap();
    db.set_ready("assignment-7", true).unwrap();
    (db, s)
}
#[test]
fn automatic_renewal_and_unknown_response_use_existing_order_even_after_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let (db, s) = setup(&tmp, true);
    let mut relay = Fake::new();
    let mut client = Client::new(&s);
    assert_eq!(
        client
            .run(
                &db,
                &s,
                &mut relay,
                input(),
                time(&fixture()["grant"]["issuedAt"])
            )
            .unwrap(),
        Outcome::Unclear
    );
    relay.clock = time(&fixture()["renewed"]["issuedAt"]);
    let now = relay.clock;
    assert!(client.maintain(&s, &mut relay, now));
    assert!(client.maintain(&s, &mut relay, now));
    assert_eq!(relay.renewals, [None, Some(1)]);
    drop(db);
    drop(client);
    let (db, s) = setup(&tmp, false);
    let mut client = Client::new(&s);
    relay.reply = Outcome::Complete;
    assert_eq!(
        client.run(&db, &s, &mut relay, input(), now).unwrap(),
        Outcome::Complete
    );
    assert_eq!((relay.attempts, relay.lookups), (1, 1));
    assert_eq!(relay.registered, ["primary"]);
    assert_eq!(
        client.run(&db, &s, &mut relay, input(), now).unwrap(),
        Outcome::Complete
    );
    assert_eq!(relay.lookups, 1);
    let mut other = input();
    other.input = b"different";
    assert!(client.run(&db, &s, &mut relay, other, now).is_err());
    let stored = std::fs::read(tmp.path().join("models")).unwrap();
    for s in ["test-input", "fixture-only-test-token"] {
        assert!(!stored.windows(s.len()).any(|b| b == s.as_bytes()))
    }
}
#[test]
fn backup_needs_positive_non_execution_and_a_fresh_budget_check() {
    for reply in [Outcome::Unclear, Outcome::Refused, Outcome::NotExecutedFree] {
        let tmp = tempfile::tempdir().unwrap();
        let (db, s) = setup(&tmp, true);
        let mut relay = Fake::new();
        let mut client = Client::new(&s);
        relay.reply = reply;
        let now = relay.clock;
        client.run(&db, &s, &mut relay, input(), now).unwrap();
        client.run(&db, &s, &mut relay, input(), now).unwrap();
        let n = if reply == Outcome::NotExecutedFree {
            2
        } else {
            1
        };
        assert_eq!(relay.registered.len(), n);
        assert_eq!(relay.attempts, n);
    }
}
#[test]
fn disabled_expired_or_denied_cannot_start_another_attempt() {
    let tmp = tempfile::tempdir().unwrap();
    let (db, s) = setup(&tmp, true);
    let mut relay = Fake::new();
    let mut client = Client::new(&s);
    let now = relay.clock;
    assert!(client.maintain(&s, &mut relay, now));
    relay.denied = true;
    assert!(!client.maintain(&s, &mut relay, now + 86400));
    assert!(
        client
            .run(&db, &s, &mut relay, input(), now + 86400)
            .is_err()
    );
    relay.denied = false;
    let mut changed = s.clone();
    changed.session_id = "another".into();
    assert!(!client.maintain(&changed, &mut relay, now));
    db.pause().unwrap();
    assert!(client.run(&db, &s, &mut relay, input(), now).is_err());
    assert_eq!(relay.attempts, 0);
    assert!(relay.registered.is_empty());
}
#[test]
fn per_order_refusal_cannot_switch_model() {
    let tmp = tempfile::tempdir().unwrap();
    let (db, s) = setup(&tmp, true);
    let mut relay = Fake::new();
    let mut client = Client::new(&s);
    let now = relay.clock;
    relay.allowed = false;
    assert_eq!(
        client.run(&db, &s, &mut relay, input(), now).unwrap(),
        Outcome::Refused
    );
    assert_eq!(relay.attempts, 0);
    assert_eq!(relay.registered, ["primary"]);
}
