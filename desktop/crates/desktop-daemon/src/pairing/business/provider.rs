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
    policy: &crate::foundation::RequestPolicy,
    breaker: &mut crate::foundation::CircuitBreaker,
) -> io::Result<Response> {
    match (provider, key) {
        #[cfg(debug_assertions)]
        ("mock", None) => Ok(Response {
            status: 200,
            body: serde_json::to_vec(&mock(intent).map_err(|_| invalid())?)?,
            retry_after: None,
            scope: None,
        }),
        ("tikhub", Some(key)) => tikhub::send(client, key, intent, policy, breaker).await,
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
    let mut leads = vec![];
    let items = match intent.endpoint.as_str() {
        "mock.discovery.page" => {
            let query = params["query"].as_str().ok_or("INVALID_PAGE")?;
            let source = if query.starts_with("HOT:") {
                "HOT"
            } else if query.starts_with("SIMILAR:") || query.starts_with("RELATED:") {
                "SIMILAR"
            } else {
                "SEARCH"
            };
            let page = match intent.position {
                Position::V5 { page, .. } => page,
                _ => 0,
            };
            if page == 1 {
                next =
                    json!({"page":2,"offset":"0010","search_id":"search_0","backtrace":"trace_0"});
            }
            (1..=3).filter_map(|i|{
                let index=if page>1{i+2}else{i};
                let topic=if source=="HOT"&&i==1{"hot-overlap"}else{query};
                let uid=id(&format!("search/{topic}/{index}"));
                if query.strip_prefix("SIMILAR:")==Some(uid.as_str()){return None;}
                leads.push(json!({"uid":uid,"workId":id(&format!("hit/{topic}/{index}")),"secUserId":format!("mock_{uid}"),"account":format!("demo_{uid}"),"name":format!("示例作者 {index}")}));
                Some(json!({"platform":"douyin","creatorUid":uid,"source":source}))
            }).collect()
        }
        "mock.creator.resolve" => {
            let kind = params["type"].as_str().ok_or("INVALID_PAGE")?;
            let value = params["value"].as_str().ok_or("INVALID_PAGE")?;
            (0..if matches!(kind,"NICKNAME"|"AUTO"){2}else{1}).map(|n|{
             let sec=format!("demo_{}",id(&format!("lookup/{kind}/{value}/{n}")));
             let name=if matches!(kind,"NICKNAME"|"AUTO"){value.to_owned()}else{format!("演示博主 {}",n+1)};
             let work=match kind{"VIDEO"=>Some(value.to_owned()),"SHORT_LINK"=>Some(id(value)),_=>None};
             json!({"platform":"douyin","creatorUid":id(&format!("profile/{sec}")),"secUserId":sec,"handle":(kind=="HANDLE").then_some(value),"displayName":name,"avatar":null,"followers":null,"workId":work})
          }).collect()
        }
        "mock.creator.profile" => {
            let sec = params["secUserId"].as_str().ok_or("INVALID_PAGE")?;
            vec![
                json!({"platform":"douyin","creatorUid":sec.strip_prefix("mock_").filter(|v|model::decimal(v)).map(str::to_owned).unwrap_or_else(||id(&format!("profile/{sec}"))),"secUserId":sec,"source":"IMPORT","displayName":format!("示例博主 {}",sec.chars().take(24).collect::<String>())}),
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
        json!({"providerRequestId":Uuid::new_v4().to_string(),"items":items,"localLeads":leads,"hasMore":!next.is_null(),"nextPosition":next}),
    )
}
