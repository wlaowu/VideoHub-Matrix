use super::{
    AiConnection, AiImageReference, DesktopAccount, Error, Result, Workspace, compatibility::digest,
};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::atomic::AtomicBool;
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct BillingRecord {
    pub request_id: String,
    pub task_id: String,
    pub operation: String,
    pub phase: String,
    pub fingerprint: String,
    pub key_fingerprint: String,
    pub command: Value,
    pub quote: Quote,
    pub receipt: Option<Value>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Quote {
    pub id: String,
    pub price_version: String,
    pub operation: String,
    pub phase: String,
    pub quoted_credits: u64,
    pub mode: String,
    pub expires_at: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublisherPrices {
    pub title: Option<u64>,
    pub cover: Option<u64>,
    pub avatar: Option<u64>,
    pub banner: Option<u64>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublisherTariff {
    pub version: String,
    pub mode: String,
    pub prices: PublisherPrices,
    pub quote_ttl_seconds: u64,
    pub managed_ai_base: String,
    pub billing_base: String,
    pub requires_dedicated_key: bool,
    pub gift_first: bool,
}
impl PublisherTariff {
    fn valid(&self) -> bool {
        identifier(&self.version)
            && ["trial", "live"].contains(&self.mode.as_str())
            && self.quote_ttl_seconds == 120
            && self.billing_base == "/api/v5/products/publisher/billing"
            && self.gift_first
            && [
                self.prices.title,
                self.prices.cover,
                self.prices.avatar,
                self.prices.banner,
            ]
            .into_iter()
            .flatten()
            .all(|n| n <= 1_000_000_000_000)
    }
}
impl Quote {
    fn validate(&self, c: &PublisherTariff, operation: &str, phase: &str) -> Result<()> {
        let price = match operation {
            "title" => c.prices.title,
            "cover" => c.prices.cover,
            "avatar" => c.prices.avatar,
            "banner" => c.prices.banner,
            _ => return Err(protocol()),
        };
        let expected = if phase == "prompt" {
            0
        } else {
            price.unwrap_or(0)
        };
        let mode = if price.is_none() {
            "unpriced"
        } else {
            c.mode.as_str()
        };
        if self.quoted_credits != expected
            || self.price_version != c.version
            || self.operation != operation
            || self.phase != phase
            || !identifier(&self.id)
            || (self.mode != mode && self.mode != "exempt")
            || time::OffsetDateTime::parse(
                &self.expires_at,
                &time::format_description::well_known::Rfc3339,
            )
            .is_err()
        {
            return Err(protocol());
        }
        Ok(())
    }
}
fn identifier(v: &str) -> bool {
    !v.is_empty()
        && v.len() <= 128
        && v.as_bytes()[0].is_ascii_alphanumeric()
        && v.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
}
fn protocol() -> Error {
    Error::business(
        "publisher_billing_protocol",
        "发布积分响应不兼容，已保留原请求编号，请升级或联系管理员。",
    )
}
pub(super) fn tariff(value: Value, origin: &str) -> Result<PublisherTariff> {
    let c: PublisherTariff = serde_json::from_value(value).map_err(|_| protocol())?;
    if !c.valid() || c.managed_ai_base != format!("{origin}/ai/v1") {
        return Err(protocol());
    }
    Ok(c)
}
#[derive(Clone)]
pub(super) enum TextFormat {
    Classic,
    Publication(Value),
    SourceCleanup,
    SourceCleanupV2(Value),
    SourceCleanupV3(Value),
    SourceDescription,
    SourceMaterials,
    ChannelProfile { names: bool },
}
impl TextFormat {
    fn name(&self) -> &'static str {
        match self {
            Self::Classic => "classic",
            Self::Publication(_) => "publication",
            Self::SourceCleanup => "source_cleanup",
            Self::SourceCleanupV2(_) => "source_cleanup_v2",
            Self::SourceCleanupV3(_) => "source_cleanup_v3",
            Self::SourceDescription => "source_description_v1",
            Self::SourceMaterials => "source_materials_v1",
            Self::ChannelProfile { .. } => "channel_profile",
        }
    }
}
#[derive(Clone)]
pub(super) struct Generation<'a> {
    pub task: &'a str,
    pub operation: &'a str,
    pub phase: &'a str,
    pub format: TextFormat,
    pub payload: &'a Value,
    pub reference: Option<AiImageReference<'a>>,
    pub request_id: &'a str,
}
impl DesktopAccount {
    pub(super) fn managed_ai(&self, store: &Workspace, connection: &AiConnection) -> Result<bool> {
        if store
            .owner()
            .is_some_and(super::platform_account::valid_youtube_owner)
        {
            self.reject_legacy_ai_endpoint(&connection.base_url)?;
            return Ok(false);
        }
        Ok(store
            .owner()
            .is_some_and(|o| connection.base_url == format!("{}/ai/v1", o.origin))
            && self.owner()? == *store.owner().ok_or_else(protocol)?)
    }
    pub(super) fn publisher_tariff(&self, store: &Workspace) -> Result<PublisherTariff> {
        let origin = store.owner().ok_or_else(protocol)?.origin.clone();
        tariff(
            self.publisher_exchange(store, "GET", "config", None, None, &AtomicBool::new(false))?,
            &origin,
        )
    }
    fn publisher_quote(
        &self,
        store: &Workspace,
        connection: &AiConnection,
        command: &Value,
        operation: &str,
        phase: &str,
        stop: &AtomicBool,
    ) -> Result<Quote> {
        // A publication can change between the config read and quote creation.
        // Unused quotes expire and never execute a generation.
        for _ in 0..2 {
            let config = self.publisher_tariff(store)?;
            let quote: Quote = serde_json::from_value(self.publisher_exchange(
                store,
                "POST",
                "ai/quote",
                Some(command),
                Some(&connection.key),
                stop,
            )?)
            .map_err(|_| protocol())?;
            if quote.price_version == config.version {
                quote.validate(&config, operation, phase)?;
                return Ok(quote);
            }
        }
        Err(Error::business(
            "publisher_price_changed",
            "平台价格正在更新，请稍后重试。",
        ))
    }
    pub(super) fn billed_generation(
        &self,
        store: &Workspace,
        connection: &AiConnection,
        g: Generation<'_>,
        stop: &AtomicBool,
    ) -> Result<Option<Value>> {
        if !self.managed_ai(store, connection)? {
            return Ok(None);
        }
        let mut input = g.payload.as_object().cloned().ok_or_else(protocol)?;
        if matches!(
            g.format,
            TextFormat::SourceDescription | TextFormat::SourceMaterials
        ) {
            // The legacy Publisher gateway supplies and validates its own material schema.
            input.remove("text");
        }
        input.insert(
            "kind".into(),
            json!(if g.operation == "title" || g.phase == "prompt" {
                "responses"
            } else if g.reference.is_some() {
                "edit"
            } else {
                "image"
            }),
        );
        if let Some(reference) = g.reference {
            let mime = if reference.bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "image/png"
            } else if reference.bytes.starts_with(b"RIFF")
                && reference.bytes.get(8..12) == Some(b"WEBP")
            {
                "image/webp"
            } else {
                "image/jpeg"
            };
            input.insert("reference".into(),json!({"mime":mime,"base64":base64::engine::general_purpose::STANDARD.encode(reference.bytes)}));
        }
        if input.contains_key("n") {
            input.insert("n".into(), json!(1));
        }
        let mut command = json!({"taskId":g.task,"operation":g.operation,"phase":g.phase,"textFormat":g.format.name(),"requestId":g.request_id,"input":input});
        match &g.format {
            TextFormat::Publication(options)
            | TextFormat::SourceCleanupV2(options)
            | TextFormat::SourceCleanupV3(options) => command["copyOptions"] = options.clone(),
            TextFormat::ChannelProfile { names } => {
                command["channelOptions"] = json!({"names":names})
            }
            _ => {}
        }
        let mut record = store.billing_request(g.request_id)?;
        if let Some(previous) = record.as_ref() {
            // Frozen original input and predecessor survive restarts.
            command["supersedes"] = previous
                .command
                .get("supersedes")
                .cloned()
                .unwrap_or(Value::Null);
            if command["supersedes"].is_null() {
                command
                    .as_object_mut()
                    .ok_or_else(protocol)?
                    .remove("supersedes");
            }
        } else if let Some(previous) = store.billing_previous(g.task, g.operation, g.phase)? {
            command["supersedes"] = json!(previous.request_id);
        }
        let fingerprint = digest(serde_json::to_string(&command)?.as_bytes());
        let key_fingerprint = digest(connection.key.as_bytes());
        if let Some(r) = record.as_ref()
            && (r.fingerprint != fingerprint || r.key_fingerprint != key_fingerprint)
        {
            return Err(Error::business(
                "publisher_request_changed",
                "原请求的内容或Key已改变，请恢复原配置后核对结果。",
            ));
        }
        if record.is_none() {
            if matches!(
                g.format,
                TextFormat::SourceCleanup
                    | TextFormat::SourceCleanupV2(_)
                    | TextFormat::SourceCleanupV3(_)
                    | TextFormat::SourceDescription
                    | TextFormat::SourceMaterials
                    | TextFormat::ChannelProfile { .. }
            ) {
                let projection = matches!(g.format, TextFormat::SourceCleanupV3(_))
                    && g.payload["input"]
                        .as_str()
                        .and_then(|text| serde_json::from_str::<Value>(text).ok())
                        .is_some_and(|input| input["cleanupProjectionVersion"] == 1);
                let supported = self
                    .publisher_exchange(
                        store,
                        "GET",
                        if matches!(
                            g.format,
                            TextFormat::SourceDescription | TextFormat::SourceMaterials
                        ) {
                            "formats?version=5"
                        } else if projection {
                            "formats?version=4"
                        } else if matches!(g.format, TextFormat::SourceCleanupV3(_)) {
                            "formats?version=3"
                        } else if matches!(g.format, TextFormat::SourceCleanupV2(_)) {
                            "formats?version=2"
                        } else {
                            "formats"
                        },
                        None,
                        None,
                        stop,
                    )
                    .map_err(|e| {
                        if (matches!(
                            g.format,
                            TextFormat::SourceCleanupV2(_)
                                | TextFormat::SourceCleanupV3(_)
                                | TextFormat::SourceDescription
                                | TextFormat::SourceMaterials
                        ) && e.code == "INPUT_INVALID")
                            || matches!(
                                e.code.as_str(),
                                "ROUTE_NOT_FOUND"
                                    | "publisher_billing_protocol"
                                    | "PUBLISHER_BILLING_UNAVAILABLE"
                            )
                        {
                            Error::business(
                                "ai_format_unsupported",
                                "当前平台尚不支持本次文字格式，请更新平台后再生成。",
                            )
                        } else {
                            e
                        }
                    })?;
                if supported["version"]
                    != if matches!(
                        g.format,
                        TextFormat::SourceDescription | TextFormat::SourceMaterials
                    ) {
                        5
                    } else if projection {
                        4
                    } else if matches!(g.format, TextFormat::SourceCleanupV3(_)) {
                        3
                    } else if matches!(g.format, TextFormat::SourceCleanupV2(_)) {
                        2
                    } else {
                        1
                    }
                    || (projection && supported["cleanupProjectionVersion"] != 1)
                    || (matches!(
                        g.format,
                        TextFormat::SourceDescription | TextFormat::SourceMaterials
                    ) && (supported["materialModesVersion"] != 1
                        || supported["textReferenceImages"] != true))
                    || !supported["textFormats"]
                        .as_array()
                        .is_some_and(|formats| formats.iter().any(|v| v == g.format.name()))
                {
                    return Err(Error::business(
                        "ai_format_unsupported",
                        "当前平台未声明支持本次文字格式，未发送生成请求。",
                    ));
                }
            }
            let quote =
                self.publisher_quote(store, connection, &command, g.operation, g.phase, stop)?;
            let r = BillingRecord {
                request_id: g.request_id.into(),
                task_id: g.task.into(),
                operation: g.operation.into(),
                phase: g.phase.into(),
                fingerprint,
                key_fingerprint,
                command,
                quote,
                receipt: None,
            };
            store.save_billing_request(&r)?;
            record = Some(r);
        }
        let mut r = record.ok_or_else(protocol)?;
        let attempt = self.publisher_exchange(
            store,
            "POST",
            "ai/execute",
            Some(&json!({"quoteId":r.quote.id,"command":r.command})),
            Some(&connection.key),
            stop,
        );
        let result = match attempt {
            Ok(v) => v,
            Err(e) if ["QUOTE_EXPIRED", "PRICE_VERSION_CHANGED"].contains(&e.code.as_str()) => {
                let q = self.publisher_quote(
                    store,
                    connection,
                    &r.command,
                    &r.operation,
                    &r.phase,
                    stop,
                )?;
                r.quote = q;
                store.save_billing_request(&r)?;
                self.publisher_exchange(
                    store,
                    "POST",
                    "ai/execute",
                    Some(&json!({"quoteId":r.quote.id,"command":r.command})),
                    Some(&connection.key),
                    stop,
                )?
            }
            Err(e) => {
                // Only a confirmed owned status permits a fresh logical generation. A failed status read keeps the original pending intent.
                if !stop.load(std::sync::atomic::Ordering::SeqCst)
                    && let Ok(status) = self.publisher_exchange(
                        store,
                        "POST",
                        "ai/status",
                        Some(&json!({"requestId":r.request_id})),
                        Some(&connection.key),
                        stop,
                    )
                    && status["requestId"] == r.request_id
                    && status["priceVersion"] == r.quote.price_version
                    && status["state"] == "failed"
                    && status["chargedCredits"] == 0
                {
                    r.receipt = Some(status);
                    store.save_billing_request(&r)?;
                }
                return Err(e);
            }
        };
        let receipt = &result["request"];
        if receipt["requestId"] != r.request_id
            || receipt["priceVersion"] != r.quote.price_version
            || receipt["operation"] != r.operation
            || receipt["phase"] != r.phase
            || receipt["quotedCredits"] != r.quote.quoted_credits
            || receipt["state"] != "succeeded"
            || receipt["chargedCredits"]
                .as_u64()
                .is_none_or(|n| n > r.quote.quoted_credits)
            || !result["result"].is_object()
        {
            return Err(protocol());
        }
        r.receipt = Some(receipt.clone());
        store.save_billing_request(&r)?;
        Ok(Some(result["result"].clone()))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tariff_requires_explicit_prices_and_platform_origin() {
        let c = json!({"version":"trial-v1","mode":"trial","prices":{"title":null,"cover":0,"avatar":10,"banner":20},"quoteTtlSeconds":120,"managedAiBase":"https://platform.example/ai/v1","billingBase":"/api/v5/products/publisher/billing","requiresDedicatedKey":false,"giftFirst":true});
        let parsed = tariff(c.clone(), "https://platform.example").unwrap();
        assert_eq!(parsed.prices.title, None);
        assert_eq!(parsed.prices.cover, Some(0));
        assert!(tariff(c.clone(), "https://evil.example").is_err());
        let mut extra = c.clone();
        extra["internalNote"] = json!("reject");
        assert!(tariff(extra, "https://platform.example").is_err());
        let mut bad = c;
        bad["prices"]["title"] = json!(-1);
        assert!(tariff(bad, "https://platform.example").is_err());
    }
}

#[derive(Clone, Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum PublisherBillingCommand {
    View,
    Tariff,
    Config,
    Wallet,
    Packages,
    Consent,
    Confirm {
        version: String,
    },
    Ledger {
        category: Option<String>,
        cursor: Option<String>,
        limit: Option<u32>,
        from: Option<String>,
        to: Option<String>,
    },
    Orders {
        cursor: Option<String>,
    },
    History {
        cursor: Option<String>,
    },
    Create {
        option_id: String,
        price_version: String,
        request_id: String,
    },
    Get {
        id: String,
    },
    ByKey {
        request_id: String,
    },
    Pay {
        id: String,
    },
    Refresh {
        id: String,
    },
}
fn amount(v: &Value) -> bool {
    v.as_u64().is_some_and(|n| n <= 1_000_000_000_000)
}
fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.len() == fields.len() && fields.iter().all(|k| m.contains_key(*k)))
}
const CATEGORIES: [&str; 14] = [
    "recharge",
    "recharge_bonus",
    "manual_gift",
    "compensation",
    "correction_credit",
    "correction_debit",
    "historical_adjustment",
    "ai_hold",
    "ai_charge",
    "ai_release",
    "service_refund",
    "topup_refund_hold",
    "topup_refund_clawback",
    "topup_refund_release",
];
fn wallet(v: &Value) -> bool {
    let fields = [
        "availableCredits",
        "heldCredits",
        "spentCredits",
        "version",
        "giftCredits",
        "paidCredits",
        "legacyCredits",
        "fetchedAt",
    ];
    exact(v, &fields)
        && fields[..7].iter().all(|k| amount(&v[*k]))
        && v["fetchedAt"].as_str().is_some()
        && v["giftCredits"]
            .as_u64()
            .unwrap_or(u64::MAX)
            .checked_add(v["paidCredits"].as_u64().unwrap_or(u64::MAX))
            .and_then(|n| n.checked_add(v["legacyCredits"].as_u64().unwrap_or(u64::MAX)))
            == v["availableCredits"].as_u64()
}
fn entry(v: &Value) -> bool {
    exact(
        v,
        &[
            "id",
            "category",
            "kind",
            "delta",
            "balanceBefore",
            "balanceAfter",
            "availableDelta",
            "availableAfter",
            "heldDelta",
            "heldAfter",
            "spentDelta",
            "spentAfter",
            "walletVersion",
            "description",
            "createdAt",
            "taskId",
            "operation",
            "orderId",
            "reversalOf",
        ],
    ) && v["id"].as_str().is_some_and(identifier)
        && v["category"]
            .as_str()
            .is_some_and(|s| CATEGORIES.contains(&s))
        && [
            "balanceBefore",
            "balanceAfter",
            "availableAfter",
            "heldAfter",
            "spentAfter",
            "walletVersion",
        ]
        .iter()
        .all(|k| amount(&v[*k]))
        && ["delta", "availableDelta", "heldDelta", "spentDelta"]
            .iter()
            .all(|k| {
                v[*k]
                    .as_i64()
                    .is_some_and(|n| (-1_000_000_000_000..=1_000_000_000_000).contains(&n))
            })
        && v["description"]
            .as_str()
            .is_some_and(|s| s.chars().count() <= 500)
        && v["balanceBefore"]
            .as_i64()
            .and_then(|n| n.checked_add(v["delta"].as_i64().unwrap_or(i64::MAX)))
            == v["balanceAfter"].as_i64()
}
fn ledger(v: &Value) -> bool {
    exact(v, &["items", "nextCursor"])
        && v["items"]
            .as_array()
            .is_some_and(|a| a.len() <= 100 && a.iter().all(entry))
        && (v["nextCursor"].is_null() || v["nextCursor"].as_str().is_some_and(identifier))
}
fn order(v: &Value) -> bool {
    exact(
        v,
        &[
            "id",
            "optionId",
            "priceVersion",
            "currency",
            "amountMinor",
            "baseCredits",
            "bonusCredits",
            "totalCredits",
            "paymentState",
            "creditState",
            "createdAt",
            "expiresAt",
            "paidAt",
            "ledgerId",
            "diagnosticCode",
            "canPay",
        ],
    ) && ["id", "optionId", "priceVersion"]
        .iter()
        .all(|k| v[*k].as_str().is_some_and(identifier))
        && v["currency"] == "CNY"
        && ["amountMinor", "baseCredits", "bonusCredits", "totalCredits"]
            .iter()
            .all(|k| amount(&v[*k]))
        && v["baseCredits"]
            .as_u64()
            .and_then(|n| n.checked_add(v["bonusCredits"].as_u64().unwrap_or(u64::MAX)))
            == v["totalCredits"].as_u64()
        && v["canPay"].is_boolean()
        && ["unpaid", "unknown", "paid", "closed", "refunded"]
            .iter()
            .any(|s| v["paymentState"] == *s)
        && ["pending", "applied", "review", "refunded"]
            .iter()
            .any(|s| v["creditState"] == *s)
}
fn orders(v: &Value) -> bool {
    exact(v, &["items", "nextCursor"])
        && v["items"]
            .as_array()
            .is_some_and(|a| a.len() <= 100 && a.iter().all(order))
        && (v["nextCursor"].is_null() || v["nextCursor"].as_str().is_some_and(identifier))
}
fn packages(v: &Value) -> bool {
    exact(v, &["available", "reason", "priceVersion", "items"])
        && v["available"].is_boolean()
        && v["reason"]
            .as_str()
            .is_some_and(|s| s.chars().count() <= 500)
        && v["priceVersion"].as_str().is_some_and(identifier)
        && v["items"].as_array().is_some_and(|a| {
            a.len() <= 20
                && a.iter().all(|p| {
                    exact(
                        p,
                        &[
                            "id",
                            "name",
                            "amountMinor",
                            "baseCredits",
                            "bonusCredits",
                            "enabled",
                            "totalCredits",
                            "currency",
                        ],
                    ) && p["id"].as_str().is_some_and(identifier)
                        && p["name"]
                            .as_str()
                            .is_some_and(|s| !s.is_empty() && s.chars().count() <= 80)
                        && p["enabled"] == true
                        && p["currency"] == "CNY"
                        && ["amountMinor", "baseCredits", "bonusCredits", "totalCredits"]
                            .iter()
                            .all(|k| amount(&p[*k]))
                        && p["baseCredits"].as_u64().and_then(|n| {
                            n.checked_add(p["bonusCredits"].as_u64().unwrap_or(u64::MAX))
                        }) == p["totalCredits"].as_u64()
                })
        })
}
fn history(v: &Value) -> bool {
    exact(v, &["items", "nextCursor"])
        && (v["nextCursor"].is_null() || v["nextCursor"].as_str().is_some_and(identifier))
        && v["items"].as_array().is_some_and(|a| {
            a.len() <= 100
                && a.iter().all(|r| {
                    exact(
                        r,
                        &[
                            "requestId",
                            "taskId",
                            "operation",
                            "phase",
                            "priceVersion",
                            "state",
                            "mode",
                            "quotedCredits",
                            "chargedCredits",
                            "resultAvailable",
                            "errorCode",
                            "usage",
                            "createdAt",
                        ],
                    ) && ["requestId", "taskId", "priceVersion"]
                        .iter()
                        .all(|k| r[*k].as_str().is_some_and(identifier))
                        && ["title", "cover", "avatar", "banner"]
                            .iter()
                            .any(|s| r["operation"] == *s)
                        && [
                            "prepared",
                            "queued",
                            "running",
                            "succeeded",
                            "failed",
                            "unknown",
                        ]
                        .iter()
                        .any(|s| r["state"] == *s)
                        && amount(&r["quotedCredits"])
                        && amount(&r["chargedCredits"])
                        && r["resultAvailable"].is_boolean()
                })
        })
}
impl DesktopAccount {
    pub(super) fn billing_command(
        &self,
        store: Option<&Workspace>,
        command: PublisherBillingCommand,
    ) -> Result<Value> {
        let stop = AtomicBool::new(false);
        let session = self.billing_session(store)?;
        let workspace = || {
            store.ok_or_else(|| {
                Error::business(
                    "workspace_not_ready",
                    "工作区暂不可用，当前可查看积分与记录。",
                )
            })
        };
        let config = || {
            tariff(
                self.publisher_account_exchange(&session, "GET", "config", None, None, &stop)?,
                &session.owner().origin,
            )
        };
        let (kind, data) = match command {
            PublisherBillingCommand::Config => ("config", serde_json::to_value(config()?)?),
            PublisherBillingCommand::Wallet => {
                let value =
                    self.publisher_account_exchange(&session, "GET", "wallet", None, None, &stop)?;
                if !wallet(&value) {
                    return Err(protocol());
                }
                ("wallet", value)
            }
            PublisherBillingCommand::Packages => {
                let value = self
                    .publisher_account_exchange(&session, "GET", "packages", None, None, &stop)?;
                if !packages(&value) {
                    return Err(protocol());
                }
                ("packages", value)
            }
            PublisherBillingCommand::Consent => (
                "consent",
                json!({"available":store.is_some(),"confirmedVersion":store.map(|s|s.billing_consent()).transpose()?.flatten()}),
            ),
            PublisherBillingCommand::Tariff => (
                "tariff",
                json!({"tariff":config()?,"confirmedVersion":workspace()?.billing_consent()?}),
            ),
            PublisherBillingCommand::View => {
                let tariff = config()?;
                let w =
                    self.publisher_account_exchange(&session, "GET", "wallet", None, None, &stop)?;
                let p = self
                    .publisher_account_exchange(&session, "GET", "packages", None, None, &stop)?;
                let l =
                    self.publisher_account_exchange(&session, "GET", "ledger", None, None, &stop)?;
                let o =
                    self.publisher_account_exchange(&session, "GET", "orders", None, None, &stop)?;
                let h =
                    self.publisher_account_exchange(&session, "GET", "history", None, None, &stop)?;
                if !wallet(&w) || !packages(&p) || !ledger(&l) || !orders(&o) || !history(&h) {
                    return Err(protocol());
                }
                (
                    "view",
                    json!({"tariff":tariff,"wallet":w,"packages":p,"ledger":l,"orders":o,"history":h,"confirmedVersion":workspace()?.billing_consent()?}),
                )
            }
            PublisherBillingCommand::Confirm { version } => {
                let workspace = workspace()?;
                let c = config()?;
                if version != c.version {
                    return Err(Error::business(
                        "publisher_price_changed",
                        "价格已改变，请刷新后重新确认。",
                    ));
                }
                workspace.confirm_billing(&version)?;
                ("confirmed", json!({"version":version}))
            }
            PublisherBillingCommand::Ledger {
                category,
                cursor,
                limit,
                from,
                to,
            } => {
                let parse_time = |value: &str| {
                    time::OffsetDateTime::parse(
                        value,
                        &time::format_description::well_known::Rfc3339,
                    )
                    .map_err(|_| Error::business("validation", "请选择有效的积分日期区间。"))
                };
                let start = from.as_deref().map(parse_time).transpose()?;
                let end = to.as_deref().map(parse_time).transpose()?;
                if start.zip(end).is_some_and(|(a, b)| a > b) {
                    return Err(Error::business("validation", "开始日期不能晚于结束日期。"));
                }
                let mut q = url::form_urlencoded::Serializer::new(String::from("ledger?"));
                let limit = limit.unwrap_or(20);
                if !(1..=100).contains(&limit) {
                    return Err(Error::business("validation", "每次查询数量须为1至100条。"));
                }
                q.append_pair("limit", &limit.to_string());
                if let Some(value) = from {
                    q.append_pair("from", &value);
                }
                if let Some(value) = to {
                    q.append_pair("to", &value);
                }
                if let Some(c) = category {
                    if !CATEGORIES.contains(&c.as_str()) {
                        return Err(protocol());
                    }
                    q.append_pair("category", &c);
                }
                if let Some(c) = cursor {
                    if !identifier(&c) {
                        return Err(protocol());
                    }
                    q.append_pair("cursor", &c);
                }
                let v = self.publisher_account_exchange(
                    &session,
                    "GET",
                    &q.finish(),
                    None,
                    None,
                    &stop,
                )?;
                if !ledger(&v) {
                    return Err(protocol());
                }
                ("ledger", v)
            }
            PublisherBillingCommand::History { cursor } => {
                let mut q = String::from("history?limit=20");
                if let Some(c) = cursor {
                    if !identifier(&c) {
                        return Err(protocol());
                    }
                    q.push_str("&cursor=");
                    q.push_str(&c);
                }
                let v = self.publisher_account_exchange(&session, "GET", &q, None, None, &stop)?;
                if !history(&v) {
                    return Err(protocol());
                }
                ("history", v)
            }
            PublisherBillingCommand::Orders { cursor } => {
                let mut q = String::from("orders?limit=20");
                if let Some(c) = cursor {
                    if !identifier(&c) {
                        return Err(protocol());
                    }
                    q.push_str("&cursor=");
                    q.push_str(&c);
                }
                let v = self.publisher_account_exchange(&session, "GET", &q, None, None, &stop)?;
                if !orders(&v) {
                    return Err(protocol());
                }
                ("orders", v)
            }
            PublisherBillingCommand::Create {
                option_id,
                price_version,
                request_id,
            } => {
                if ![&option_id, &price_version, &request_id]
                    .iter()
                    .all(|s| identifier(s))
                {
                    return Err(protocol());
                }
                let body = json!({"optionId":option_id,"priceVersion":price_version,"idempotencyKey":request_id});
                let v = self.publisher_account_exchange(
                    &session,
                    "POST",
                    "orders/create",
                    Some(&body),
                    None,
                    &stop,
                )?;
                if !order(&v) {
                    return Err(protocol());
                }
                ("order", v)
            }
            PublisherBillingCommand::ByKey { request_id } => {
                if !identifier(&request_id) {
                    return Err(protocol());
                }
                let v = self.publisher_account_exchange(
                    &session,
                    "POST",
                    "orders/by-key",
                    Some(&json!({"idempotencyKey":request_id})),
                    None,
                    &stop,
                )?;
                if !order(&v) {
                    return Err(protocol());
                }
                ("order", v)
            }
            c => {
                let (path, id) = match c {
                    PublisherBillingCommand::Get { id } => ("orders/get", id),
                    PublisherBillingCommand::Refresh { id } => ("orders/refresh", id),
                    PublisherBillingCommand::Pay { id } => ("orders/payment", id),
                    _ => return Err(protocol()),
                };
                if !identifier(&id) {
                    return Err(protocol());
                }
                let v = self.publisher_account_exchange(
                    &session,
                    "POST",
                    path,
                    Some(&json!({"id":id})),
                    None,
                    &stop,
                )?;
                if path == "orders/payment" {
                    let Some(raw) = v["url"].as_str() else {
                        return Err(protocol());
                    };
                    let u = url::Url::parse(raw).map_err(|_| protocol())?;
                    if !exact(&v, &["order", "url"])
                        || !order(&v["order"])
                        || v["order"]["id"] != id
                        || u.scheme() != "https"
                        || !u.username().is_empty()
                        || u.password().is_some()
                        || !u.host_str().is_some_and(|h| {
                            h == "openapi.alipay.com" || h == "openapi-sandbox.dl.alipaydev.com"
                        })
                    {
                        return Err(protocol());
                    }
                    ("payment", v)
                } else {
                    if !order(&v) || v["id"] != id {
                        return Err(protocol());
                    }
                    ("order", v)
                }
            }
        };
        self.validate_billing_session(&session)?;
        Ok(json!({"owner":session.owner(),"kind":kind,"data":data}))
    }
}
