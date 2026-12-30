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
}

fn retry_at(now: u64, header: Option<&str>) -> u64 {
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
            if data["providerRequestId"].as_str().is_some_and(valid_id)
                && let Ok((page, raw_position)) = Page::from_provider(&data, &job.intent)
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
                        deadline: None,
                        raw_position,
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
    })
}
