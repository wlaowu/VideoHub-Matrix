use super::*;
use crate::native::secure::{DpapiVault, reject_link};
use serde::Deserialize;
use std::{fs, path::PathBuf};
use videobuddy_youtube_core::publisher::{
    GoogleClient, GoogleToken, SecretStorage, UploadSession, now,
};

#[derive(Deserialize)]
struct Context {
    workspace: PathBuf,
    video_path: PathBuf,
    job_id: String,
    account_id: String,
    channel_id: String,
    credential_key: String,
    proxy: String,
    size: u64,
    paused: bool,
    #[serde(default)]
    video_id: Option<String>,
}

#[test]
#[ignore = "explicit opt-in only; inspects one existing upload using zero-byte status and metadata requests"]
fn existing_upload_server_status_read_only() {
    inspect_existing_upload(false);
}

#[test]
#[ignore = "explicit opt-in only; transmits at most one non-final 8 MiB chunk to an existing stopped upload"]
fn existing_upload_bounded_transfer_probe() {
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_UPLOAD_TRANSFER_PROBE").as_deref(),
        Ok("1")
    );
    inspect_existing_upload(true);
}

fn inspect_existing_upload(transfer_probe: bool) {
    assert_eq!(
        std::env::var("VIDEO_PUBLISHER_UPLOAD_INSPECTION").as_deref(),
        Ok("1")
    );
    let context: Context = serde_json::from_str(
        &std::env::var("VIDEO_PUBLISHER_UPLOAD_INSPECTION_CONTEXT").expect("inspection context"),
    )
    .expect("valid inspection context");
    assert!(
        context.paused,
        "pause the selected upload before inspecting its server checkpoint"
    );
    let root = PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("Windows app data"))
        .join("com.example.VideoBuddy-YouTube/publisher/profiles");
    reject_link(&context.workspace).expect("ordinary workspace path");
    assert!(
        context
            .workspace
            .canonicalize()
            .unwrap()
            .starts_with(root.canonicalize().unwrap())
    );
    assert!(context.size > 0);
    let secure = context.workspace.join("secure");
    let encrypted_before = fs::read(secure.join("credentials.dpapi")).expect("existing vault");
    let vault = DpapiVault::new(secure.clone(), "VideoPublisherDesktop.Workspace.v1");
    let mut entries: BTreeMap<String, Value> =
        serde_json::from_slice(&vault.read().expect("DPAPI read")).expect("credential map");
    let saved: UploadSession = serde_json::from_value(
        entries
            .remove(&format!("upload_{}", context.job_id))
            .expect("existing upload checkpoint"),
    )
    .expect("upload checkpoint");
    assert!(saved.google_account_id.as_deref() == Some(context.account_id.as_str()));
    assert!(saved.channel_id.as_deref() == Some(context.channel_id.as_str()));
    let stat = context
        .video_path
        .metadata()
        .expect("selected video metadata");
    assert_eq!(stat.len(), context.size);
    let modified = stat
        .modified()
        .unwrap()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let fingerprint = saved
        .fingerprint
        .as_deref()
        .expect("original file fingerprint");
    let mut parts = fingerprint.rsplitn(3, '|');
    assert!(parts.next().and_then(|v| v.parse::<u128>().ok()) == Some(modified));
    assert!(parts.next().and_then(|v| v.parse::<u64>().ok()) == Some(context.size));
    let original_path = PathBuf::from(parts.next().expect("fingerprint path"));
    assert!(original_path.canonicalize().unwrap() == context.video_path.canonicalize().unwrap());
    session(&saved.url).expect("official HTTPS upload address");
    let (mut token, client): (GoogleToken, Option<GoogleClient>) =
        if context.credential_key.is_empty() {
            (
                serde_json::from_value(
                    entries
                        .remove(&format!("google_token_{}", context.account_id))
                        .expect("account token"),
                )
                .expect("token shape"),
                entries
                    .remove("google_client")
                    .map(|v| serde_json::from_value(v).expect("client shape")),
            )
        } else {
            let credentials = entries
                .remove(&context.credential_key)
                .expect("fixed account credentials");
            assert!(credentials["account_id"].as_str() == Some(context.account_id.as_str()));
            (
                serde_json::from_value(credentials["token"].clone()).expect("fixed token shape"),
                Some(
                    serde_json::from_value(credentials["client"].clone())
                        .expect("fixed client shape"),
                ),
            )
        };
    let stop = AtomicBool::new(false);
    let refreshed = token.expires_at <= now() + 30.0;
    if refreshed {
        let client = client.expect("matching client for token refresh");
        let form = BTreeMap::from([
            ("client_id".into(), client.client_id),
            ("client_secret".into(), client.client_secret),
            ("refresh_token".into(), token.refresh_token),
            ("grant_type".into(), "refresh_token".into()),
        ]);
        let reply = GoogleHttp
            .token(&context.proxy, &form, &stop)
            .unwrap_or_else(|e| panic!("token refresh failed: {}", e.code));
        assert_eq!(reply.status, 200, "token refresh HTTP status");
        token = serde_json::from_value(reply.body).expect("refreshed token shape");
    }
    let connection = GoogleConnection {
        token: token.access_token,
        proxy: context.proxy.clone(),
    };
    if let Some(video_id) = &context.video_id {
        assert!(
            !transfer_probe,
            "metadata inspection must not transfer media"
        );
        assert!(
            video_id.len() == 11
                && video_id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
        );
        let reply = GoogleHttp
            .perform(
                &connection,
                GoogleOperation::Videos {
                    ids: vec![video_id.clone()],
                    details: VideoDetails::Processing,
                },
                &stop,
            )
            .unwrap_or_else(|error| panic!("video inspection failed: {}", error.code));
        let items = reply.body["items"].as_array();
        let item = items.and_then(|items| items.first());
        let inventory = GoogleHttp
            .perform(
                &connection,
                GoogleOperation::Videos {
                    ids: vec![video_id.clone()],
                    details: VideoDetails::Inventory,
                },
                &stop,
            )
            .unwrap_or_else(|error| panic!("inventory inspection failed: {}", error.code));
        let channels = GoogleHttp
            .perform(
                &connection,
                GoogleOperation::ChannelsMine { page: None },
                &stop,
            )
            .unwrap_or_else(|error| panic!("channel inspection failed: {}", error.code));
        let report = serde_json::json!({
            "status": reply.status, "mediaBytesSent": 0,
            "itemsCount": items.map(Vec::len),
            "snippetPresent": item.is_some_and(|item| item["snippet"].is_object()),
            "channelMatch": item.is_some_and(|item| item["snippet"]["channelId"].as_str() == Some(context.channel_id.as_str())),
            "uploadStatus": item.map(|item| &item["status"]["uploadStatus"]),
            "processing": item.map(|item| &item["processingDetails"]["processingStatus"]),
            "visibility": item.map(|item| &item["status"]["privacyStatus"]),
            "inventoryStatus": inventory.status,
            "inventoryItems": inventory.body["items"].as_array().map(Vec::len),
            "inventoryChannelMatch": inventory.body["items"].as_array().is_some_and(|items| items.iter().any(|item| item["snippet"]["channelId"].as_str() == Some(context.channel_id.as_str()))),
            "channelsStatus": channels.status,
            "authorizedChannelMatch": channels.body["items"].as_array().is_some_and(|items| items.iter().any(|item| item["id"].as_str() == Some(context.channel_id.as_str()))),
        });
        assert!(
            fs::read(secure.join("credentials.dpapi")).unwrap() == encrypted_before,
            "read-only inspection must preserve the original credential vault"
        );
        println!("UPLOADED_VIDEO_INSPECTION {report}");
        return;
    }
    let reply = GoogleHttp
        .perform(
            &connection,
            GoogleOperation::UploadStatus {
                url: saved.url.clone(),
                size: context.size,
            },
            &stop,
        )
        .unwrap_or_else(|e| panic!("upload inspection failed: {}", e.code));
    let mut report = serde_json::json!({
        "status": reply.status, "totalBytes": context.size,
        "accountAndChannelMatch": true, "localFileFingerprintMatch": true,
        "tokenRefreshedInMemory": refreshed, "mediaBytesSent": 0,
    });
    match reply.status {
        308 => {
            let received = if reply.range.is_empty() {
                0
            } else {
                reply
                    .range
                    .strip_prefix("bytes=0-")
                    .and_then(|v| v.parse::<u64>().ok())
                    .and_then(|v| v.checked_add(1))
                    .expect("valid server range")
            };
            assert!(received <= context.size);
            report["serverReceivedBytes"] = serde_json::json!(received);
            report["serverReceivedPercent"] =
                serde_json::json!(received as f64 / context.size as f64 * 100.0);
            report["videoComplete"] = serde_json::json!(false);
            if transfer_probe {
                report["boundedTransfer"] =
                    measure_existing_chunk(&context, &connection, &saved.url, received);
                report.as_object_mut().unwrap().remove("mediaBytesSent");
                report["probeMode"] = serde_json::json!("bounded-existing-transfer");
            }
        }
        200 | 201 => {
            let id = reply.body["id"].as_str().expect("completed video ID");
            assert!(
                id.len() == 11
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
            );
            let details = GoogleHttp
                .perform(
                    &connection,
                    GoogleOperation::Videos {
                        ids: vec![id.into()],
                        details: VideoDetails::Processing,
                    },
                    &stop,
                )
                .unwrap_or_else(|e| panic!("video inspection failed: {}", e.code));
            assert_eq!(details.status, 200, "video inspection HTTP status");
            let item = details.body["items"]
                .as_array()
                .and_then(|v| v.first())
                .expect("video metadata");
            assert!(item["snippet"]["channelId"].as_str() == Some(context.channel_id.as_str()));
            report["videoComplete"] = serde_json::json!(true);
            report["channelVerified"] = serde_json::json!(true);
            report["processing"] = item["processingDetails"]["processingStatus"].clone();
            report["visibility"] = item["status"]["privacyStatus"].clone();
        }
        404 | 410 => {
            report["sessionExpired"] = serde_json::json!(true);
        }
        _ => panic!("upload inspection HTTP status: {}", reply.status),
    }
    assert!(fs::read(secure.join("credentials.dpapi")).unwrap() == encrypted_before);
    report["originalVaultUnchanged"] = serde_json::json!(true);
    println!("UPLOAD_SERVER_INSPECTION {report}");
}

fn measure_existing_chunk(
    context: &Context,
    connection: &GoogleConnection,
    url: &str,
    received: u64,
) -> Value {
    use std::{
        io::{Read, Seek, SeekFrom},
        sync::{Arc, mpsc},
        time::Instant,
    };
    let length = 8 * 1024 * 1024;
    assert!(
        context.size.saturating_sub(received) > length,
        "The diagnostic must leave the upload incomplete"
    );
    let mut file = fs::File::open(&context.video_path).expect("existing bound video");
    file.seek(SeekFrom::Start(received)).unwrap();
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes).unwrap();
    let stop = Arc::new(AtomicBool::new(false));
    let deadline_stop = stop.clone();
    let (finished, deadline) = mpsc::channel();
    let watchdog = std::thread::spawn(move || {
        if deadline.recv_timeout(Duration::from_secs(45)).is_err() {
            deadline_stop.store(true, Ordering::SeqCst);
        }
    });
    let started = Instant::now();
    let mut submitted = 0;
    let reply = GoogleHttp.perform_with_progress(
        connection,
        GoogleOperation::UploadChunk {
            url: url.into(),
            size: context.size,
            offset: received,
            bytes,
        },
        &stop,
        &mut |count, _| {
            submitted = count;
            Ok(())
        },
    );
    let transfer_seconds = started.elapsed().as_secs_f64();
    let _ = finished.send(());
    watchdog.join().unwrap();
    let request_status = reply.as_ref().ok().map(|reply| reply.status);
    let error_code = reply.as_ref().err().map(|error| error.code.clone());
    // The previous request has ended before the zero-body checkpoint query begins.
    let checked = GoogleHttp
        .perform(
            connection,
            GoogleOperation::UploadStatus {
                url: url.into(),
                size: context.size,
            },
            &AtomicBool::new(false),
        )
        .unwrap_or_else(|error| panic!("probe checkpoint failed: {}", error.code));
    assert_eq!(checked.status, 308, "The upload must remain incomplete");
    let after = checked
        .range
        .strip_prefix("bytes=0-")
        .and_then(|end| end.parse::<u64>().ok())
        .and_then(|end| end.checked_add(1))
        .expect("valid confirmed range");
    assert!(after >= received && after <= received + length);
    serde_json::json!({
        "maximumMediaBytes": length,
        "httpBodySubmittedBytes": submitted,
        "confirmedBeforeBytes": received,
        "confirmedAfterBytes": after,
        "confirmedGrowthBytes": after - received,
        "transferSeconds": transfer_seconds,
        "confirmedGrowthBytesPerSecond": (after - received) as f64 / transfer_seconds,
        "requestStatus": request_status,
        "errorCode": error_code,
        "deadlineSeconds": 45,
        "videoStillIncomplete": true,
    })
}
