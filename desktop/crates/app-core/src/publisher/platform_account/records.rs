use super::*;
use std::collections::BTreeSet;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BillingKind {
    Summary,
    Ledger,
    History,
}
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CommerceKind {
    Orders,
    Order,
    Refunds,
    Catalog,
}
#[derive(Serialize)]
pub struct AccountRecords {
    pub owner: Owner,
    pub kind: &'static str,
    pub data: Value,
}

fn integer(v: &Value, min: i64, max: i64) -> bool {
    v.as_i64().is_some_and(|n| (min..=max).contains(&n))
}
fn credits(v: &Value) -> bool {
    integer(v, 0, 1_000_000_000_000)
}
fn identifier(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 128
            && s.as_bytes()[0].is_ascii_alphanumeric()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
    })
}
fn one_of(v: &Value, values: &[&str]) -> bool {
    v.as_str().is_some_and(|s| values.contains(&s))
}
fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.len() == fields.len() && fields.iter().all(|k| m.contains_key(*k)))
}
fn locator(v: &Value) -> bool {
    exact(v, &["source", "id"]) && v["source"] == "business" && identifier(&v["id"])
}
fn date(v: &Value, nullable: bool) -> bool {
    nullable && v.is_null()
        || v.as_str()
            .is_some_and(|s| s.len() <= 50 && epoch(s).is_ok())
}
fn diagnostic(v: &Value) -> bool {
    v.is_null() || v.as_str().is_some_and(|s| s.chars().count() <= 128)
}
fn rows(v: &Value, limit: usize, valid: impl Fn(&Value) -> bool) -> bool {
    v.as_array()
        .is_some_and(|a| a.len() <= limit && a.iter().all(valid))
}
fn unique(v: &Value) -> bool {
    v.as_array().is_some_and(|a| {
        a.iter()
            .map(|r| r["id"].as_str())
            .collect::<BTreeSet<_>>()
            .len()
            == a.len()
    })
}
fn order(v: &Value) -> bool {
    exact(
        v,
        &[
            "id",
            "source",
            "productId",
            "priceVersionId",
            "catalogVersionId",
            "optionId",
            "credits",
            "amountMinor",
            "currency",
            "paymentState",
            "creditState",
            "createdAt",
            "expiresAt",
            "paidAt",
            "ledgerId",
            "diagnosticCode",
            "canPay",
        ],
    ) && ["id", "priceVersionId", "catalogVersionId", "optionId"]
        .iter()
        .all(|k| identifier(&v[k]))
        && v["source"] == "business"
        && v["productId"] == PRODUCT
        && v["priceVersionId"] == v["catalogVersionId"]
        && integer(&v["credits"], 1, 100_000_000)
        && integer(&v["amountMinor"], 1, 10_000_000_000)
        && v["currency"] == "CNY"
        && one_of(
            &v["paymentState"],
            &["unpaid", "unknown", "paid", "closed", "refunded"],
        )
        && one_of(
            &v["creditState"],
            &["pending", "applied", "review", "refunded"],
        )
        && date(&v["createdAt"], false)
        && date(&v["expiresAt"], false)
        && date(&v["paidAt"], true)
        && (v["ledgerId"].is_null() || identifier(&v["ledgerId"]))
        && diagnostic(&v["diagnosticCode"])
        && v["canPay"] == false
        && epoch(v["expiresAt"].as_str().unwrap_or_default()).unwrap_or(0.0)
            > epoch(v["createdAt"].as_str().unwrap_or_default()).unwrap_or(0.0)
        && (!one_of(&v["paymentState"], &["paid", "refunded"]) || !v["paidAt"].is_null())
        && ((v["creditState"] == "refunded") == (v["paymentState"] == "refunded"))
        && (!one_of(&v["creditState"], &["applied", "refunded"]) || !v["ledgerId"].is_null())
        && (!one_of(&v["creditState"], &["pending", "review"]) || v["ledgerId"].is_null())
        && (v["creditState"] != "applied" || v["paymentState"] == "paid")
}
fn refund(v: &Value, id: &Value, parent: Option<&Value>) -> bool {
    exact(
        v,
        &[
            "id",
            "orderId",
            "productId",
            "state",
            "credits",
            "amountMinor",
            "createdAt",
            "finishedAt",
            "diagnosticCode",
        ],
    ) && identifier(&v["id"])
        && v["orderId"] == *id
        && v["productId"] == PRODUCT
        && one_of(
            &v["state"],
            &[
                "pending",
                "unknown",
                "confirmed",
                "succeeded",
                "failed",
                "review",
            ],
        )
        && integer(&v["credits"], 1, 100_000_000)
        && integer(&v["amountMinor"], 1, 10_000_000_000)
        && date(&v["createdAt"], false)
        && date(&v["finishedAt"], true)
        && (!v["finishedAt"].is_null() == one_of(&v["state"], &["succeeded", "failed"]))
        && diagnostic(&v["diagnosticCode"])
        && parent
            .is_none_or(|p| v["credits"] == p["credits"] && v["amountMinor"] == p["amountMinor"])
}
impl DesktopAccount {
    pub fn billing(&self, kind: BillingKind, cursor: Option<Value>) -> Result<AccountRecords> {
        let (name, suffix) = match kind {
            BillingKind::Summary => ("summary", "summary"),
            BillingKind::Ledger => ("ledger", "ledger/query"),
            BillingKind::History => ("history", "ai-history/query"),
        };
        let mut body = json!({"limit":20});
        if let Some(cursor) = cursor {
            let field = match kind {
                BillingKind::Ledger if integer(&cursor, 1, 1_000_000_000_000) => "beforeVersion",
                BillingKind::History if identifier(&cursor) => "beforeRequestId",
                _ => return Err(Error::business("validation", "分页编号无效，请刷新记录。")),
            };
            body[field] = cursor;
        }
        let state = self.lock()?;
        let record = Self::session(&state)?;
        let data = exchange(
            self.gateway.as_ref(),
            &state.preferences,
            &record.origin,
            if name == "summary" { "GET" } else { "POST" },
            &format!("/products/publisher/credits/{suffix}"),
            if name == "summary" { None } else { Some(&body) },
            Some(&record.token),
        )?;
        let valid = data["billingVersion"] == 1
            && data["productId"] == PRODUCT
            && match kind {
                BillingKind::Summary => {
                    ["availableCredits", "heldCredits", "spentCredits", "version"]
                        .iter()
                        .all(|k| credits(&data[k]))
                        && one_of(&data["billingMode"], &["unpriced", "trial"])
                        && data["canRecharge"] == false
                        && data["operatorExempt"].is_boolean()
                }
                BillingKind::Ledger => {
                    rows(&data["entries"], 20, |r| {
                        r["createdAt"]
                            .as_str()
                            .is_some_and(|s| s.chars().count() <= 50)
                            && r["kind"].as_str().is_some_and(|s| {
                                !s.is_empty()
                                    && s.len() <= 40
                                    && s.as_bytes()[0].is_ascii_lowercase()
                                    && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'_')
                            })
                            && ["availableDelta", "heldDelta", "spentDelta"]
                                .iter()
                                .all(|k| integer(&r[k], -1_000_000_000_000, 1_000_000_000_000))
                            && ["availableAfter", "heldAfter", "spentAfter"]
                                .iter()
                                .all(|k| credits(&r[k]))
                            && integer(&r["version"], 1, 1_000_000_000_000)
                    }) && (data["nextBeforeVersion"].is_null()
                        || integer(&data["nextBeforeVersion"], 1, 1_000_000_000_000))
                }
                BillingKind::History => {
                    rows(&data["requests"], 20, |r| {
                        r["createdAt"]
                            .as_str()
                            .is_some_and(|s| s.chars().count() <= 50)
                            && r["requestId"]
                                .as_str()
                                .is_some_and(|s| (1..=128).contains(&s.chars().count()))
                            && one_of(&r["operation"], &["title", "cover", "avatar", "banner"])
                            && one_of(
                                &r["state"],
                                &[
                                    "prepared",
                                    "queued",
                                    "running",
                                    "succeeded",
                                    "failed",
                                    "unknown",
                                ],
                            )
                            && one_of(&r["mode"], &["unpriced", "trial", "exempt", "live"])
                            && credits(&r["chargedCredits"])
                            && (r["quotedCredits"].is_null() || credits(&r["quotedCredits"]))
                            && r["usage"].is_object()
                            && ["inputTokens", "outputTokens", "totalTokens"]
                                .iter()
                                .all(|k| r["usage"][k].is_null() || credits(&r["usage"][k]))
                    }) && (data["nextBeforeRequestId"].is_null()
                        || identifier(&data["nextBeforeRequestId"]))
                }
            };
        if !valid {
            return Err(protocol_error());
        }
        Ok(AccountRecords {
            owner: Owner {
                origin: record.origin.clone(),
                product_id: PRODUCT.into(),
                account_id: record.snapshot.account.id.clone(),
            },
            kind: name,
            data,
        })
    }
    pub fn commerce(&self, kind: CommerceKind, cursor: Option<Value>) -> Result<AccountRecords> {
        if match kind {
            CommerceKind::Order | CommerceKind::Refunds => !cursor.as_ref().is_some_and(locator),
            CommerceKind::Orders => cursor.as_ref().is_some_and(|v| !locator(v)),
            CommerceKind::Catalog => cursor.is_some(),
        } {
            return Err(Error::business(
                "validation",
                "订单或分页编号无效，请刷新后重试。",
            ));
        }
        let (name, suffix) = match kind {
            CommerceKind::Orders => ("orders", "orders/query"),
            CommerceKind::Order => ("order", "orders/lookup"),
            CommerceKind::Refunds => ("refunds", "refunds/query"),
            CommerceKind::Catalog => ("catalog", "catalog"),
        };
        let mut body = if name == "orders" {
            json!({"limit":20})
        } else {
            cursor.clone().unwrap_or(Value::Null)
        };
        if name == "orders"
            && let Some(c) = &cursor
        {
            body["before"] = c.clone();
        }
        let state = self.lock()?;
        let record = Self::session(&state)?;
        let reply = self.gateway.request(
            &record.origin,
            &state.preferences.proxy,
            if name == "catalog" { "GET" } else { "POST" },
            &format!("/products/publisher/commerce/{suffix}"),
            if name == "catalog" { None } else { Some(&body) },
            Some(&record.token),
        )?;
        let version = reply.body.get("commerceVersion") == Some(&json!(1));
        let data = checked_reply(reply)?;
        let valid = version
            && data["productId"] == PRODUCT
            && data["accountId"] == record.snapshot.account.id
            && match kind {
                CommerceKind::Orders => {
                    exact(&data, &["productId", "accountId", "orders", "nextBefore"])
                        && rows(&data["orders"], 20, order)
                        && unique(&data["orders"])
                        && (data["nextBefore"].is_null()
                            || locator(&data["nextBefore"])
                                && data["orders"]
                                    .as_array()
                                    .and_then(|a| a.last())
                                    .is_some_and(|r| r["id"] == data["nextBefore"]["id"]))
                }
                CommerceKind::Order | CommerceKind::Refunds => {
                    let id = &cursor.as_ref().ok_or_else(protocol_error)?["id"];
                    let parent = if name == "order" {
                        Some(&data["order"])
                    } else {
                        None
                    };
                    data["legacyRefundRecordsAvailable"] == false
                        && rows(&data["refunds"], 1, |r| refund(r, id, parent))
                        && if let Some(o) = parent {
                            exact(
                                &data,
                                &[
                                    "productId",
                                    "accountId",
                                    "order",
                                    "refunds",
                                    "legacyRefundRecordsAvailable",
                                ],
                            ) && order(o)
                                && o["id"] == *id
                                && ((o["creditState"] == "refunded")
                                    == (data["refunds"][0]["state"] == "succeeded"))
                        } else {
                            exact(
                                &data,
                                &[
                                    "productId",
                                    "accountId",
                                    "source",
                                    "orderId",
                                    "refunds",
                                    "legacyRefundRecordsAvailable",
                                ],
                            ) && data["source"] == "business"
                                && data["orderId"] == *id
                        }
                }
                CommerceKind::Catalog => {
                    exact(
                        &data,
                        &[
                            "productId",
                            "accountId",
                            "available",
                            "versionId",
                            "currency",
                            "options",
                        ],
                    ) && data["available"] == false
                        && (data["versionId"].is_null() || identifier(&data["versionId"]))
                        && data["currency"] == "CNY"
                        && rows(&data["options"], 20, |r| {
                            exact(r, &["id", "credits", "amountMinor"])
                                && identifier(&r["id"])
                                && integer(&r["credits"], 1, 100_000_000)
                                && integer(&r["amountMinor"], 1, 10_000_000_000)
                        })
                        && unique(&data["options"])
                        && (data["versionId"].is_null()
                            == data["options"].as_array().is_some_and(|a| a.is_empty()))
                }
            };
        if !valid {
            return Err(protocol_error());
        }
        Ok(AccountRecords {
            owner: Owner {
                origin: record.origin.clone(),
                product_id: PRODUCT.into(),
                account_id: record.snapshot.account.id.clone(),
            },
            kind: name,
            data,
        })
    }
}
