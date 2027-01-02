//! Drive real debug workers against two independent, loopback-only peers.
mod boundaries;
mod catalog;
mod discovery;
mod edge;
mod permissions;
mod provider;
mod receipts;
mod startup;

use super::common::*;

use rusqlite::{Connection, OpenFlags};
use serde_json::{Value, json};
use std::{cell::RefCell, collections::BTreeMap, path::PathBuf, time::Duration};
use tokio::{
    net::TcpListener,
    time::{sleep, timeout},
};

struct Lab {
    _dir: tempfile::TempDir,
    path: PathBuf,
    matrix: TcpListener,
    provider: TcpListener,
    packets: RefCell<BTreeMap<String, usize>>,
    config: Value,
    sample: Value,
}

impl Lab {
    async fn new(scope: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("station");
        let matrix = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let provider = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let sample = fixture();
        let assignments = if scope == "assigned" {
            json!([sample["workstation"]["sync"]["response"]["assignment"]])
        } else {
            json!([])
        };
        let config = json!({
            "matrix":matrix.local_addr().unwrap(),"organizationId":"matrix-a","identityRef":"verified-device-a",
            "assignments":assignments,"provider":provider.local_addr().unwrap(),"keyVersion":"k1","mockKey":uuid::Uuid::new_v4().to_string(),
            "requests":[sample[scope]["authorize"]["request"]],"nowMs":1000
        });
        Self {
            _dir: dir,
            path,
            matrix,
            provider,
            packets: RefCell::default(),
            sample,
            config,
        }
    }
    async fn launch(&self) -> Worker {
        let mut startup = cfg!(windows).then(|| startup::Startup::before_spawn(&self.path));
        let mut child = spawn(&self.path, &self.config);
        for route in ["register", "heartbeat"] {
            let w = match startup.take() {
                Some(startup) => startup.registration(&self.matrix, &mut child).await,
                None => incoming(&self.matrix).await,
            };
            let row = &self.sample["workstation"][route];
            w.check("POST", row["path"].as_str().unwrap());
            assert_eq!(w.body, row["request"]);
            w.reply(200, &row["response"]).await;
        }
        child
    }
    async fn next(&self) -> Wire {
        loop {
            let w = incoming(&self.matrix).await;
            if !w
                .headers
                .starts_with("POST /api/account/v1/workstations/sync ")
            {
                return w;
            }
            let kind = if w.body.get("assignmentId").is_some() {
                "sync"
            } else {
                "heartbeat"
            };
            let row = &self.sample["workstation"][kind];
            assert_eq!(w.body, row["request"]);
            w.reply(200, &row["response"]).await;
        }
    }
    fn db(&self) -> Connection {
        Connection::open_with_flags(
            self.path.join("collection.sqlite3"),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap()
    }
    async fn authorize(&self) -> Wire {
        let authorize_timeout = if cfg!(windows) {
            Duration::from_secs(10)
        } else {
            Duration::from_secs(3)
        };
        let w = timeout(authorize_timeout, self.next())
            .await
            .expect("worker did not request a Matrix order");
        w.check("POST", "collection/authorize");
        assert_eq!(w.body, self.config["requests"][0]);
        let intent: String = self
            .db()
            .query_row(
                "SELECT intent FROM jobs WHERE id=?",
                [self.config["requests"][0]["requestId"].as_str().unwrap()],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&intent).unwrap(), w.body);
        w
    }
    async fn packet(&self) -> Wire {
        tokio::select! {
            w=incoming(&self.provider)=>{
                assert!(w.headers.starts_with("POST /mock/page HTTP/1.1"));
                let id=w.body["executionId"].as_str().unwrap().to_owned();
                let mut packets=self.packets.borrow_mut();
                let count=packets.entry(id).or_default();
                *count+=1;
                assert_eq!(*count,1,"duplicate delivery of an execution to the mock provider");
                w
            },
            unexpected=self.next()=>panic!("unexpected Matrix route {}",unexpected.headers.lines().next().unwrap())
        }
    }
    async fn send(&self) -> Wire {
        let scope = self.config["requests"][0]["scope"].as_str().unwrap();
        let grant = &self.sample[scope]["authorize"]["response"];
        self.authorize().await.reply(201, grant).await;
        let packet = self.packet().await;
        assert_eq!(packet.body["executionId"], grant["executionId"]);
        let sent: bool = self
            .db()
            .query_row(
                "SELECT sent FROM executions WHERE id=?",
                [grant["executionId"].as_str().unwrap()],
                |r| r.get(0),
            )
            .unwrap();
        assert!(sent);
        packet
    }
    async fn page(&self) -> Wire {
        let page = &self.sample["assigned"]["receipt"]["request"];
        self.send().await.reply(200,&json!({"providerRequestId":page["providerRequestId"],"items":page["items"],"nextPosition":page["nextPosition"],"hasMore":true})).await;
        let w = self.next().await;
        w.check("POST", "collection/receipts");
        let mut expected = page.clone();
        expected["receiptId"] = w.body["receiptId"].clone();
        assert_eq!(w.body, expected);
        let saved: String = self
            .db()
            .query_row("SELECT receipt FROM executions", [], |r| r.get(0))
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&saved).unwrap(), expected);
        assert_eq!(self.position(), self.config["requests"][0]["position"]);
        w
    }
    fn position(&self) -> Value {
        let s: String = self
            .db()
            .query_row(
                "SELECT position FROM jobs WHERE id=?",
                [self.config["requests"][0]["requestId"].as_str().unwrap()],
                |r| r.get(0),
            )
            .unwrap();
        serde_json::from_str(&s).unwrap()
    }
    // A completed socket write does not imply a committed SQLite ACK.
    async fn wait_reported(&self, execution: &str) {
        timeout(Duration::from_secs(2), async {
            while !self
                .db()
                .query_row(
                    "SELECT reported FROM executions WHERE id=?",
                    [execution],
                    |row| row.get::<_, bool>(0),
                )
                .unwrap()
            {
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("receipt confirmation did not commit");
    }
    async fn no_packet(&self) {
        assert!(
            timeout(Duration::from_millis(180), self.provider.accept())
                .await
                .is_err()
        );
    }
    async fn recheck(&self) {
        let w = incoming(&self.matrix).await;
        w.check("POST", "workstations/sync");
        let kind = if self.config["requests"][0]["scope"] == "assigned" {
            "sync"
        } else {
            "heartbeat"
        };
        let row = &self.sample["workstation"][kind];
        assert_eq!(w.body, row["request"]);
        w.reply(200, &row["response"]).await;
    }
    async fn advanced(&self) {
        self.committed(&json!({"cursor":"00030"})).await;
    }
    async fn committed(&self, position: &Value) {
        self.recheck().await;
        // Windows CI can spend several seconds waking the daemon between the
        // sync response and the persisted cursor. Keep the assertion bounded,
        // while preserving the tighter Linux timeout.
        let settle_timeout = if cfg!(windows) {
            Duration::from_secs(5)
        } else {
            Duration::from_secs(2)
        };
        timeout(settle_timeout, async {
            while &self.position() != position {
                sleep(Duration::from_millis(10)).await
            }
        })
        .await
        .unwrap();
    }
}

// The daemon allocates a fresh receipt ID. Compare every other field exactly.
fn assert_receipt(w: &Wire, expected: &Value) {
    w.check("POST", "collection/receipts");
    let id = w.body["receiptId"].as_str().unwrap();
    uuid::Uuid::try_parse(id).unwrap();
    let mut expected = expected.clone();
    expected["receiptId"] = json!(id);
    assert_eq!(w.body, expected);
}
