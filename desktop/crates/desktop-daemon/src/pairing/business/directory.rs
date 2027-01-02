//! Read-only Matrix projections. The caller selects data, never a URL or an organization.
use super::{
    model::{Creator, decimal},
    *,
};
use videohub_matrix_core::collection::valid_catalog_item;

fn known(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|row| row.keys().all(|k| keys.contains(&k.as_str())))
}
fn page_matches(row: &Value, page: u32, size: u32) -> bool {
    row["page"] == page
        && row["pageSize"] == size
        && row["total"].as_u64().is_some_and(|count| {
            row["items"].as_array().is_some_and(|items| {
                items.len() as u64
                    == count
                        .saturating_sub(u64::from(page - 1) * u64::from(size))
                        .min(u64::from(size))
            })
        })
}
fn rating(v: &Value) -> bool {
    v.is_null()
        || (known(
            v,
            &[
                "outcome",
                "workIds",
                "revision",
                "topics",
                "contentTypes",
                "quality",
                "fit",
                "reason",
            ],
        ) && matches!(
            v["outcome"].as_str(),
            Some("PASSED" | "FILTERED" | "PENDING" | "REVIEW")
        ) && v["revision"].as_u64().is_some()
            && v["workIds"].as_array().is_some_and(|ids| {
                !ids.is_empty()
                    && ids.len() <= 20
                    && ids.iter().all(|id| id.as_str().is_some_and(decimal))
            })
            && ["contentTypes", "topics"].iter().all(|key| {
                v[key]
                    .as_array()
                    .is_some_and(|a| a.iter().all(Value::is_string))
            })
            && ["fit", "quality", "reason"]
                .iter()
                .all(|key| v[key].is_string()))
}
// Read-only facts from the current assignment. These never schedule work or grant access.
fn tracking_facts(facts: &Value) -> bool {
    let times = ["lastAttemptAt", "lastSuccessfulCheckAt", "nextCheckAt"];
    facts.as_object().is_some_and(|o| o.len() == 6)
        && times.into_iter().all(|key| {
            facts.get(key).is_some_and(|value| {
                value.is_null() || value.as_u64().is_some_and(|n| n <= 8_640_000_000_000_000)
            })
        })
        && facts
            .get("currentRunId")
            .is_some_and(|value| value.is_null() || value.as_str().is_some_and(valid_id))
        && facts.get("failureReason").is_some_and(|value| {
            value.is_null()
                || value
                    .as_str()
                    .is_some_and(|s| !s.is_empty() && !s.contains('\0'))
        })
        && facts["hasGap"].is_boolean()
}

fn parse_creator(item: &Value, station: &str) -> Outcome<Creator> {
    let mut row = item.clone();
    let obj = row.as_object_mut().ok_or("invalid")?;
    let control = obj.remove("control").ok_or("invalid")?;
    if !known(
        &control,
        &[
            "revision",
            "reason",
            "blocked",
            "screening",
            "firstSource",
            "firstStationId",
            "issues",
            "completion",
            "lastCheckedAt",
            "hasGap",
            "trackingPaused",
            "tracking",
        ],
    ) || !control["blocked"].is_boolean()
        || control
            .get("trackingPaused")
            .is_some_and(|v| !v.is_boolean())
        || control
            .get("tracking")
            .filter(|facts| !facts.is_null())
            .is_some_and(|facts| {
                item["workstationId"] != station
                    || control["blocked"] == true
                    || item["catalog"]["blocked"] == true
                    || control["screening"] == "REVIEW"
                    || !tracking_facts(facts)
            })
        || !rating(&obj.remove("assessment").ok_or("invalid")?)
        || obj.remove("eligible").is_none_or(|v| !v.is_boolean())
    {
        return Err("invalid");
    }
    let c: Creator = serde_json::from_value(row.clone()).map_err(|_| "invalid")?;
    if !c.valid(station) || json!(c) != row {
        return Err("invalid");
    }
    Ok(c)
}
impl Service {
    pub(super) async fn shared_read(
        &mut self,
        command: &Action,
        view: &CollectionView,
    ) -> Outcome<Option<Value>> {
        let data = match command {
            Action::DiscoveryPolicy {} => {
                let source = self.read("creators/policy", None).await?;
                if !source["revision"].is_u64()
                    || !source["sampleSize"]
                        .as_u64()
                        .is_some_and(|n| (1..=20).contains(&n))
                    || !source["automatic"].is_boolean()
                    || !source["matrixDay"].is_string()
                    || !source["timeZone"].is_string()
                {
                    return Err("invalid");
                }
                self.policy_snapshot = Some(videohub_matrix_core::foundation::PolicySnapshot {
                    schema_version: 1,
                    revision: source["revision"].as_u64().unwrap_or_default().to_string(),
                    environment: if self.base.starts_with("http://") {
                        videohub_matrix_core::foundation::RuntimeEnvironment::Development
                    } else {
                        videohub_matrix_core::foundation::RuntimeEnvironment::Production
                    },
                    flags: videohub_matrix_core::foundation::FeatureFlags {
                        catalog_fallback: source["catalogFallback"] == true,
                        source_classification: source["sourceClassification"] != false,
                        foundation_health: true,
                    },
                    captured_at_ms: super::orders::now_ms().map_err(|_| "unavailable")?,
                });
                json!({"version":1,"revision":source["revision"],"sampleSize":source["sampleSize"],"automatic":source["automatic"],"matrixDay":source["matrixDay"],"timeZone":source["timeZone"],"days":source["days"]})
            }
            Action::Directory {
                page,
                page_size,
                filter,
                source,
                query,
            } => {
                let mut url = reqwest::Url::parse(&format!("{}/creators/directory", self.base))
                    .map_err(|_| "invalid")?;
                url.query_pairs_mut()
                    .append_pair("page", &page.to_string())
                    .append_pair("pageSize", &page_size.to_string())
                    .append_pair("filter", filter)
                    .append_pair("source", source)
                    .append_pair("query", query.trim());
                let result = self
                    .read(
                        &format!("creators/directory?{}", url.query().ok_or("invalid")?),
                        None,
                    )
                    .await?;
                if !known(&result, &["version", "page", "pageSize", "total", "items"])
                    || !page_matches(&result, *page, *page_size)
                {
                    return Err("invalid");
                }
                let mut available = HashSet::new();
                let mut seen = HashSet::new();
                for item in result["items"].as_array().ok_or("invalid")? {
                    let c = parse_creator(item, &view.workstation_id)?;
                    if !seen.insert(c.uid.clone())
                        || c.assignment_id.as_ref().is_some_and(|id| {
                            !self
                                .state
                                .borrow()
                                .assignments
                                .iter()
                                .any(|a| a.assignment_id == *id && a.creator_uid == c.uid)
                        })
                    {
                        return Err("stale");
                    }
                    if item["eligible"] == true && c.workstation_id.is_none() {
                        available.insert(c.uid);
                    }
                }
                if self.confirmed_candidates.len() > 500 {
                    self.confirmed_candidates.clear()
                }
                self.confirmed_candidates.extend(available);
                result
            }
            Action::CreatorDetail {
                creator_uid,
                page,
                page_size,
            } => {
                let result=self.read(&format!("creators/detail?creatorUid={creator_uid}&page={page}&pageSize={page_size}"),None).await?;
                if !known(
                    &result,
                    &[
                        "version",
                        "creatorUid",
                        "page",
                        "pageSize",
                        "total",
                        "items",
                        "assessment",
                        "sources",
                        "focus",
                        "sampleWorkIds",
                    ],
                ) || !page_matches(&result, *page, *page_size)
                    || result["creatorUid"] != *creator_uid
                    || !rating(&result["assessment"])
                    || !result["items"].as_array().is_some_and(|items| {
                        items.iter().all(|item| valid_catalog_item(item, true))
                    })
                    || !result["sampleWorkIds"].as_array().is_some_and(|ids| {
                        ids.len() <= 20 && ids.iter().all(|id| id.as_str().is_some_and(decimal))
                    })
                    || !result["focus"]
                        .as_array()
                        .is_some_and(|ids| ids.iter().all(|id| id.as_str().is_some_and(decimal)))
                    || !result["sources"].as_array().is_some_and(|items| {
                        items.len() <= 100
                            && items.iter().all(|s| {
                                known(
                                    s,
                                    &[
                                        "source",
                                        "workstationId",
                                        "createdAt",
                                        "first",
                                        "keyword",
                                        "secUserId",
                                        "seedUid",
                                        "seedWorkId",
                                        "workId",
                                        "boardId",
                                        "day",
                                        "kind",
                                    ],
                                ) && s.as_object().is_some_and(|o| {
                                    o.values()
                                        .all(|v| v.is_string() || v.is_u64() || v.is_boolean())
                                })
                            })
                    })
                {
                    return Err("invalid");
                }
                result
            }
            _ => return Ok(None),
        };
        Ok(Some(data))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn directory_only_accepts_owner_tracking_facts_and_legacy_rows() {
        let mut row = json!({
            "uid":"123", "owner":"QA", "workstationId":"station-a", "assignmentId":"assignment-a",
            "sources":["IMPORT"], "lastSeen":null, "completed":0, "nextPosition":null,
            "control":{"blocked":false,"lastCheckedAt":null}, "eligible":false, "assessment":null
        });
        assert!(parse_creator(&row, "station-a").is_ok());
        row["control"]["tracking"] = Value::Null;
        assert!(parse_creator(&row, "station-a").is_ok());
        for value in [json!(false), json!(0), json!(""), json!([]), json!({})] {
            row["control"]["tracking"] = value;
            assert!(parse_creator(&row, "station-a").is_err());
        }
        row["control"]["trackingPaused"] = json!(false);
        row["control"]["tracking"] = json!({
            "lastAttemptAt":10, "lastSuccessfulCheckAt":null, "nextCheckAt":null,
            "currentRunId":"run-a", "failureReason":null, "hasGap":false
        });
        assert!(parse_creator(&row, "station-a").is_ok());
        for (key, value) in [
            ("unexpected", json!(true)),
            ("hasGap", json!(1)),
            ("lastAttemptAt", json!(-1)),
            ("currentRunId", json!([])),
            ("currentRunId", json!("bad id")),
            ("nextCheckAt", json!(8_640_000_000_000_001u64)),
            ("lastSuccessfulCheckAt", json!("now")),
            ("failureReason", json!("")),
            ("failureReason", json!("x\0y")),
            ("failureReason", json!({})),
        ] {
            let mut broken = row.clone();
            broken["control"]["tracking"][key] = value;
            assert!(parse_creator(&broken, "station-a").is_err());
        }
        let mut incomplete = row.clone();
        incomplete["control"]["tracking"]
            .as_object_mut()
            .unwrap()
            .remove("hasGap");
        assert!(parse_creator(&incomplete, "station-a").is_err());
        for (key, value) in [("blocked", json!(true)), ("screening", json!("REVIEW"))] {
            let mut restricted = row.clone();
            restricted["control"][key] = value;
            assert!(parse_creator(&restricted, "station-a").is_err());
        }
        let mut blocked = row.clone();
        blocked["catalog"] = json!({"secUserId":"creator","displayName":"测试作者","blocked":true,
            "status":"COMPLETE","screening":"PASSED","pages":1,"items":[]});
        assert!(parse_creator(&blocked, "station-a").is_err());
        row["control"]["trackingPaused"] = json!("false");
        assert!(parse_creator(&row, "station-a").is_err());
        row["control"]["trackingPaused"] = json!(true);
        row["assignmentId"] = Value::Null;
        assert!(parse_creator(&row, "station-b").is_err());
        row["control"]["tracking"] = Value::Null;
        assert!(parse_creator(&row, "station-b").is_ok());
        row["control"].as_object_mut().unwrap().remove("tracking");
        assert!(parse_creator(&row, "station-b").is_ok());
        row["control"]["firstDisplayNameSnapshot"] = json!("admin only");
        assert!(parse_creator(&row, "station-b").is_err());
    }
}
