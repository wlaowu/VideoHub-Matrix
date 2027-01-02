//! Normalized provider results and retry evidence shared by the authenticated
//! worker and the isolated test harness. Never persist raw HTTP or credentials.
use serde_json::{Value, json};
use std::io;
use time::{OffsetDateTime, macros::format_description};
use uuid::Uuid;
use videohub_matrix_core::collection::{Job, Ledger, Page, Permit, invalid, valid_id};

// Only the two-field Matrix error envelope is definitive. Reject duplicate
// keys, unknown versions, conflicting ACK fields and unrelated identifiers.
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct ReceiptError {
    version: u8,
    code: String,
}

pub fn error_code(bytes: &[u8]) -> io::Result<String> {
    if bytes.trim_ascii_start().first() != Some(&b'{') {
        return Err(invalid());
    }
    let err: ReceiptError = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    if err.version != 1 {
        return Err(invalid());
    }
    Ok(err.code)
}

pub struct Response {
    pub status: u16,
    pub body: Vec<u8>,
    pub retry_after: Option<String>,
    pub scope: Option<&'static str>,
}

pub fn http_error(e: reqwest::Error) -> io::Error {
    if e.is_connect() {
        io::ErrorKind::NotConnected.into()
    } else if e.is_timeout() {
        io::ErrorKind::TimedOut.into()
    } else {
        io::ErrorKind::ConnectionAborted.into()
    }
}
pub struct Report {
    pub body: Value,
    pub deadline: Option<u64>,
    pub raw_position: Option<Value>,
    pub clues: Option<Value>,
}

pub fn retry_at(now: u64, header: Option<&str>) -> u64 {
    if let Some(value) = header {
        if let Ok(seconds) = value.parse::<u64>() {
            return now.saturating_add(seconds.saturating_mul(1000));
        }
        // HTTP-date form of Retry-After is in GMT, independent of local timezone.
        let format = format_description!(
            "[weekday repr:short], [day] [month repr:short] [year] [hour]:[minute]:[second] GMT"
        );
        if let Ok(date) = time::PrimitiveDateTime::parse(value, format) {
            return (date.assume_utc().unix_timestamp().max(0) as u64) * 1000;
        }
    }
    now.saturating_add(60_000)
}

fn iso(ms: u64) -> io::Result<String> {
    let format =
        format_description!("[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z");
    OffsetDateTime::from_unix_timestamp_nanos(i128::from(ms) * 1_000_000)
        .map_err(|_| invalid())?
        .format(format)
        .map_err(|_| invalid())
}

pub fn prepare(
    ledger: &Ledger,
    job: &Job,
    p: &Permit,
    result: io::Result<Response>,
    now: impl Fn() -> io::Result<u64>,
    recovery_sync: bool,
) -> io::Result<Report> {
    let mut body = json!({
        "version":1,"requestId":p.request_id,"orderId":p.order_id,
        "executionId":p.execution_id,"receiptId":Uuid::new_v4().to_string()
    });
    let mut evidence = None;
    let (error, deadline) = match result {
        Ok(r) if r.status == 200 => {
            let data = serde_json::from_slice::<Value>(&r.body).unwrap_or(Value::Null);
            let parsed = if p.paired_grant() {
                Page::paired_provider(&data, &job.intent)
            } else {
                Page::from_provider(&data, &job.intent)
            };
            if data["providerRequestId"].as_str().is_some_and(valid_id)
                && let Ok((page, raw_position)) = parsed
            {
                if ledger.catalog_loop(&job.intent, &page)? {
                    evidence = raw_position;
                } else {
                    body["outcome"] = json!("PAGE");
                    body["providerRequestId"] = data["providerRequestId"].clone();
                    for (k, v) in json!(page).as_object().ok_or_else(invalid)? {
                        body[k] = v.clone();
                    }
                    return Ok(Report {
                        body,
                        deadline: if page.empty_continuation(&job.intent)
                            && data.get("cachePresent").is_none()
                        {
                            Some(now()?.saturating_add(5000))
                        } else {
                            None
                        },
                        raw_position,
                        // Only the paired adapter constructs these two whitelisted arrays.
                        clues: recovery_sync.then(
                            || json!({"leads":data["localLeads"],"types":data["localTypes"]}),
                        ),
                    });
                }
            }
            ("INVALID_PAGE", None)
        }
        Ok(r) => match r.status {
            401 => ("401", None),
            402 => ("402", None),
            403 => {
                if let Some(scope) = r.scope {
                    body["scope"] = json!(scope);
                }
                ("403", None)
            }
            404 => ("404", None),
            429 => {
                let until = retry_at(now()?, r.retry_after.as_deref()).min(253_402_300_799_999);
                if r.retry_after.is_some() || !recovery_sync {
                    body["retryAt"] = json!(iso(until)?);
                }
                if let Some(scope) = r.scope {
                    body["scope"] = json!(scope);
                }
                ("429", Some(until))
            }
            500..=599 => ("500", None),
            _ => ("UNEXPECTED_RESPONSE", None),
        },
        Err(e) if e.kind() == io::ErrorKind::TimedOut => {
            ("READ_TIMEOUT", Some(now()?.saturating_add(300_000)))
        }
        Err(e) if e.kind() == io::ErrorKind::InvalidData => ("INVALID_PAGE", None),
        Err(_) => ("DISCONNECTED", None),
    };
    body["outcome"] = json!("UNKNOWN");
    body["error"] = json!(error);
    Ok(Report {
        body,
        deadline,
        raw_position: evidence,
        clues: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use videohub_matrix_core::collection::Intent;
    #[test]
    fn paired_original_empty_page_keeps_cursor_and_has_a_separate_short_deadline() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../contracts/fixtures/collection-v1.json"
        ))
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        let ledger =
            Ledger::open(&dir.path().join("test"), true, "ws", "org", "device", &[]).unwrap();
        let job = Job {
            intent: Intent::parse(&fixture["catalog"]["first"]["intent"]).unwrap(),
            started: true,
            order: None,
            execution: None,
            receipt: None,
            deadline: None,
            reported: false,
            recovery: None,
        };
        let grant = json!({"version":1,"decision":"GRANTED","requestId":job.intent.request_id,"orderId":"o1","executionId":"e1","keyVersion":"k1","reservedUsdMicros":"0"});
        let p = Permit::paired(grant.to_string().as_bytes(), &job, "k1").unwrap();
        let page = json!({"items":[],"hasMore":true,"nextPosition":{"cursor":"005"},"providerRequestId":"upstream"});
        let send = |raw: Value| {
            prepare(
                &ledger,
                &job,
                &p,
                Ok(Response {
                    body: raw.to_string().into_bytes(),
                    status: 200,
                    retry_after: None,
                    scope: None,
                }),
                || Ok(5000),
                true,
            )
            .unwrap()
        };
        let r = send(page.clone());
        assert_eq!(r.body["outcome"], "PAGE");
        assert_eq!(r.raw_position, Some(json!({"cursor":"005"})));
        assert!((10000..=15000).contains(&r.deadline.unwrap()));
        for next in [Value::Null, json!({"cursor":"0"}), json!({"cursor":"abc"})] {
            let mut bad = page.clone();
            bad["nextPosition"] = next;
            assert_eq!(send(bad).body["error"], "INVALID_PAGE");
        }
        let mut terminal = page;
        terminal["hasMore"] = json!(false);
        let end = send(terminal);
        assert_eq!(end.body["nextPosition"], Value::Null);
        assert_eq!(end.deadline, None);
    }
}
