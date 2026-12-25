use super::{Result, date, invalid};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const DAY: i128 = 86_400_000;
const OFFSET: i128 = 8 * 3_600_000;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SummaryCounts {
    pub total: String,
    pub today: String,
    pub week: String,
    pub live_action: String,
    pub animation: String,
    pub ai_animation: String,
    pub unknown_listing: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceSummary {
    pub version: u32,
    pub timezone: String,
    pub as_of: String,
    pub today_start: String,
    pub week_start: String,
    pub valid_until: String,
    pub counts: SummaryCounts,
    #[serde(skip_deserializing)]
    pub valid_for_ms: u64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope {
    protocol_version: u32,
    profile: String,
    resource_library_version: u32,
    data: ResourceSummary,
}
fn millis(value: &str) -> Result<i128> {
    if !date(value) {
        return Err(invalid());
    }
    time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339)
        .map(|at| at.unix_timestamp_nanos() / 1_000_000)
        .map_err(|_| invalid())
}
fn count(value: &str) -> Result<u128> {
    if value.is_empty()
        || value.len() > 20
        || !value.bytes().all(|c| c.is_ascii_digit())
        || (value.len() > 1 && value.starts_with('0'))
    {
        return Err(invalid());
    }
    value.parse().map_err(|_| invalid())
}
pub(super) fn decode(body: Value, profile: &str) -> Result<ResourceSummary> {
    let envelope: Envelope = serde_json::from_value(body).map_err(|_| invalid())?;
    if envelope.protocol_version != 5
        || envelope.resource_library_version != 1
        || envelope.profile != profile
    {
        return Err(invalid());
    }
    let mut summary = envelope.data;
    let server = millis(&summary.as_of)?;
    let today = (server + OFFSET).div_euclid(DAY) * DAY - OFFSET;
    let until = millis(&summary.valid_until)?;
    let counts = &summary.counts;
    let total = count(&counts.total)?;
    if summary.version != 2
        || summary.timezone != "Asia/Shanghai"
        || millis(&summary.today_start)? != today
        || millis(&summary.week_start)? != server - 7 * DAY
        || until <= server
        || until > (server + 60_000).min(today + DAY)
        || count(&counts.live_action)? + count(&counts.animation)? + count(&counts.ai_animation)?
            != total
        || count(&counts.today)? > count(&counts.week)?
        || count(&counts.week)? + count(&counts.unknown_listing)? > total
    {
        return Err(invalid());
    }
    summary.valid_for_ms = u64::try_from(until - server).map_err(|_| invalid())?;
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn example() -> Value {
        serde_json::from_str(include_str!(
            "../../../../../contracts/fixtures/resource-summary-v2.json"
        ))
        .unwrap()
    }
    #[test]
    fn summary_contract_checks_counts_and_server_time_without_local_wall_clock() {
        let summary = decode(example(), "staging").unwrap();
        assert_eq!(summary.counts.today, "1");
        assert_eq!(summary.valid_for_ms, 60_000);
        for (path, value) in [
            ("todayStart", "2026-11-05T00:00:00.000Z"),
            ("weekStart", "2026-10-28T08:00:00.000Z"),
            ("validUntil", "2026-11-05T08:02:00.000Z"),
        ] {
            let mut body = example();
            body["data"][path] = value.into();
            assert_eq!(
                decode(body, "staging").unwrap_err().code,
                "resource_protocol"
            );
        }
        for (field, value) in [("total", "6"), ("week", "0"), ("today", "01")] {
            let mut body = example();
            body["data"]["counts"][field] = value.into();
            assert!(decode(body, "staging").is_err());
        }
        assert!(decode(example(), "production").is_err());
    }
    #[test]
    fn summary_preserves_twenty_digit_counts() {
        let mut body = example();
        for field in ["total", "liveAction"] {
            body["data"]["counts"][field] = "99999999999999999999".into();
        }
        for field in [
            "today",
            "week",
            "animation",
            "aiAnimation",
            "unknownListing",
        ] {
            body["data"]["counts"][field] = "0".into();
        }
        assert_eq!(
            decode(body, "staging").unwrap().counts.total,
            "99999999999999999999"
        );
    }
}
