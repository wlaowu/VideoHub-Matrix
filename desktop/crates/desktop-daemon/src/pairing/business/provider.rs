use super::*;
use crate::receipt::Response;
use videohub_matrix_core::collection::{Position, invalid};

mod tikhub;

pub(super) fn supported(provider: &str, intent: &Intent) -> Outcome<()> {
    if cfg!(debug_assertions) && provider == "mock" {
        return Ok(());
    }
    if provider == "tikhub" && tikhub::supported(intent) {
        return Ok(());
    }
    Err("disabled")
}

pub(super) async fn request(
    client: &reqwest::Client,
    provider: &str,
    key: Option<&str>,
    intent: &Intent,
) -> io::Result<Response> {
    match (provider, key) {
        #[cfg(debug_assertions)]
        ("mock", None) => Ok(Response {
            status: 200,
            body: serde_json::to_vec(&mock(intent).map_err(|_| invalid())?)?,
            retry_after: None,
            scope: None,
        }),
        ("tikhub", Some(key)) => tikhub::send(client, key, intent).await,
        _ => Err(invalid()),
    }
}

#[cfg(debug_assertions)]
fn mock(intent: &Intent) -> Outcome<Value> {
    use ring::digest::{SHA256, digest};
    fn id(s: &str) -> String {
        let hash = digest(&SHA256, s.as_bytes());
        format!(
            "00{}",
            u64::from_be_bytes(hash.as_ref()[..8].try_into().unwrap())
        )
    }
    let params = &intent.params;
    let cursor = json!(intent.position);
    let first = cursor["cursor"] == "0";
    let mut next = Value::Null;
    let items = match intent.endpoint.as_str() {
        "mock.discovery.page" => {
            let query = params["query"].as_str().ok_or("INVALID_PAGE")?;
            let source = if query.starts_with("HOT:") {
                "HOT"
            } else if query.starts_with("SIMILAR:") {
                "SIMILAR"
            } else {
                "SEARCH"
            };
            (1..=3).map(|i|json!({"platform":"douyin","creatorUid":id(&format!("search/{query}/{i}")),"source":source})).collect()
        }
        "mock.creator.profile" => {
            let sec = params["secUserId"].as_str().ok_or("INVALID_PAGE")?;
            vec![
                json!({"platform":"douyin","creatorUid":id(&format!("profile/{sec}")),"secUserId":sec,"source":"IMPORT","displayName":format!("示例博主 {}",sec.chars().take(24).collect::<String>())}),
            ]
        }
        "mock.creator.page" | "mock.catalog.page" => {
            let uid = params["creatorUid"].as_str().ok_or("INVALID_PAGE")?;
            let catalog = intent.endpoint == "mock.catalog.page";
            if catalog && first {
                next = json!({"cursor":"20"})
            }
            (1..=3).map(|i|{
          let n=i+if first{0}else{3};
          let work=id(&format!("work/{uid}/{n}"));
          if !catalog{return json!({"workId":work})}
          json!({"workId":work,"title":format!("示例短剧 第{n}集"),"episode":n,"publishedAt":"2026-12-29T00:00:00.000Z","durationMs":80000,"mixId":null})
      }).collect()
        }
        _ => return Err("INVALID_PAGE"),
    };
    Ok(
        json!({"providerRequestId":Uuid::new_v4().to_string(),"items":items,"hasMore":!next.is_null(),"nextPosition":next}),
    )
}
