use serde_json::Value;
use std::{
    path::Path,
    process::{Child, Command},
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    time::timeout,
};

pub struct Worker(pub Child);
impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

pub fn spawn(root: &Path, config: &Value) -> Worker {
    Worker(
        Command::new(env!("CARGO_BIN_EXE_videohub-matrix-daemon"))
            .arg("--lab")
            .arg(root)
            .env("VIDEOHUB_COLLECTION_LAB", config.to_string())
            .spawn()
            .unwrap(),
    )
}

pub fn fixture() -> Value {
    serde_json::from_str(include_str!(
        "../../../../contracts/fixtures/collection-v1.json"
    ))
    .unwrap()
}

pub struct Wire {
    pub socket: TcpStream,
    pub headers: String,
    pub body: Value,
}

pub async fn incoming(listener: &TcpListener) -> Wire {
    incoming_from(listener, None).await
}

pub async fn incoming_from(listener: &TcpListener, accepted: Option<TcpStream>) -> Wire {
    let request_timeout = if cfg!(windows) {
        Duration::from_secs(10)
    } else {
        Duration::from_secs(5)
    };
    timeout(request_timeout, async {
        let socket = match accepted {
            Some(socket) => socket,
            None => listener.accept().await.unwrap().0,
        };
        let mut input = BufReader::new(socket);
        let mut headers = String::new();
        while !headers.ends_with("\r\n\r\n") {
            assert_ne!(input.read_line(&mut headers).await.unwrap(), 0);
        }
        let size = headers
            .to_ascii_lowercase()
            .lines()
            .find_map(|l| {
                l.strip_prefix("content-length: ")
                    .map(|v| v.parse().unwrap())
            })
            .unwrap_or(0);
        let mut bytes = vec![0; size];
        input.read_exact(&mut bytes).await.unwrap();
        Wire {
            socket: input.into_inner(),
            headers,
            body: if size == 0 {
                Value::Null
            } else {
                serde_json::from_slice(&bytes).unwrap()
            },
        }
    })
    .await
    .expect("no HTTP request from the worker")
}

impl Wire {
    pub fn check(&self, method: &str, path: &str) {
        assert_eq!(
            self.headers.lines().next().unwrap(),
            format!("{method} /api/account/v1/{path} HTTP/1.1")
        );
    }
    pub async fn reply(mut self, status: u16, body: &Value) {
        let data = body.to_string();
        let reply = format!(
            "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{data}",
            data.len()
        );
        self.socket.write_all(reply.as_bytes()).await.unwrap();
    }
}
