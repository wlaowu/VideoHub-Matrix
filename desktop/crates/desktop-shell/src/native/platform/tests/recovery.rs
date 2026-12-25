use super::*;
use serde_json::json;

#[test]
fn recovery_http_routes_keep_password_payload_separate_from_session_authority() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let examples: Value = serde_json::from_str(include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../contracts/fixtures/license-recovery-v1.json"
    )))
    .unwrap();
    let expected = examples.clone();
    let worker = thread::spawn(move || {
        for (path, kind) in [
            ("/recovery/code", "code"),
            ("/recovery/confirm", "confirmed"),
            ("/status", "status"),
        ] {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut bytes = Vec::new();
            let (header_end, length) = loop {
                let mut chunk = [0; 2048];
                let size = socket.read(&mut chunk).unwrap();
                assert!(size > 0);
                bytes.extend_from_slice(&chunk[..size]);
                assert!(bytes.len() < 8192);
                if let Some(end) = bytes.windows(4).position(|v| v == b"\r\n\r\n") {
                    let header = String::from_utf8_lossy(&bytes[..end]);
                    let length = header
                        .lines()
                        .find_map(|line| {
                            line.to_lowercase()
                                .strip_prefix("content-length:")
                                .and_then(|v| v.trim().parse::<usize>().ok())
                        })
                        .unwrap_or(0);
                    break (end + 4, length);
                }
            };
            while bytes.len() < header_end + length {
                let mut chunk = [0; 2048];
                let size = socket.read(&mut chunk).unwrap();
                assert!(size > 0);
                bytes.extend_from_slice(&chunk[..size]);
                assert!(bytes.len() < 8192);
            }
            let header = String::from_utf8_lossy(&bytes[..header_end]).to_lowercase();
            let method = if kind == "status" { "get" } else { "post" };
            assert!(header.starts_with(&format!(
                "{method} /api/v5/products/publisher/license{path} "
            )));
            if kind == "status" {
                assert!(header.contains("authorization: bearer synthetic-session"));
                assert_eq!(length, 0);
            } else {
                assert!(!header.contains("authorization:"));
                let body: Value =
                    serde_json::from_slice(&bytes[header_end..header_end + length]).unwrap();
                assert_eq!(body["password"], "synthetic-password");
                assert_eq!(body["installationId"], "native-installation");
                assert!(header.contains("content-type: application/json"));
                if kind == "confirmed" {
                    assert_eq!(body["code"], "123456");
                    assert_eq!(body["revision"], expected["code"]["revision"]);
                    assert_eq!(body["operationId"], "00000000-0000-4000-8000-000000000001");
                }
            }
            let body = json!({"protocolVersion":5,"productsVersion":1,"recoveryVersion":1,"profile":"staging","requestId":"native-recovery","data":expected[kind]}).to_string();
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
        }
    });
    let body = json!({"email":"recover@example.test","password":"synthetic-password","installationId":"native-installation","platform":"windows","appVersion":"0.6.0"});
    for (path, kind) in [
        ("/recovery/code", "code"),
        ("/recovery/confirm", "confirmed"),
        ("/status", "status"),
    ] {
        let status = kind == "status";
        let mut input = body.clone();
        if kind == "confirmed" {
            input["revision"] = examples["code"]["revision"].clone();
            input["operationId"] = json!("00000000-0000-4000-8000-000000000001");
            input["code"] = json!("123456");
        }
        let reply = PlatformHttp
            .request(
                &origin,
                "",
                if status { "GET" } else { "POST" },
                &format!("/products/publisher/license{path}"),
                if status { None } else { Some(&input) },
                if status {
                    Some("synthetic-session")
                } else {
                    None
                },
            )
            .unwrap();
        assert_eq!(reply.status, 200);
        assert_eq!(reply.body["recoveryVersion"], 1);
        assert_eq!(reply.body["data"], examples[kind]);
    }
    worker.join().unwrap();
}
