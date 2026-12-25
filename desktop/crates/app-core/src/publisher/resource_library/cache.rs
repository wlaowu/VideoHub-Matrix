use super::*;
use std::collections::BTreeSet;
pub(crate) mod store;
#[cfg(test)]
mod tests;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum CacheAction {
    #[default]
    Load,
    Check,
    Reload,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResourceCacheOptions {
    #[serde(default)]
    pub theater: crate::publisher::Theater,
    #[serde(default)]
    pub action: CacheAction,
    pub detail_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogCacheInfo {
    pub supported: bool,
    pub update_available: bool,
    pub stale: bool,
    pub content_at: String,
    pub checked_at: String,
    pub check_after_ms: u64,
    pub unavailable_ids: Vec<String>,
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Metadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub discovery: Option<DiscoveryContext>,
    pub protocol_version: u32,
    pub profile: String,
    pub resource_library_version: u32,
    pub resource_cache_version: u32,
    pub request_id: String,
    pub namespace: String,
    pub page_version: String,
    pub catalog_version: String,
    pub server_time: String,
    pub fresh_for_ms: u64,
    pub max_stale_age_ms: u64,
    pub authorization_valid_until: String,
    pub valid_until: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    #[serde(flatten)]
    pub metadata: Metadata,
    pub data: ResourcePage<CatalogVideo>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Check {
    #[serde(flatten)]
    pub metadata: Metadata,
    pub changed: bool,
    pub unavailable_ids: Vec<String>,
    pub visible_items: Vec<VisibleItem>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct VisibleItem {
    pub id: String,
    pub expires_at: String,
}

pub(crate) fn millis(value: &str) -> Result<i128> {
    if !date(value) {
        return Err(invalid());
    }
    Ok(
        time::OffsetDateTime::parse(value, &time::format_description::well_known::Rfc3339)
            .map_err(|_| invalid())?
            .unix_timestamp_nanos()
            / 1_000_000,
    )
}

impl Metadata {
    pub fn validate(&self, profile: &str) -> Result<()> {
        if let Some(discovery) = &self.discovery
            && (discovery.version != 1
                || discovery.metrics.len() > 20
                || millis(&discovery.as_of)? != millis(&self.server_time)?
                || millis(&discovery.as_of)? - millis(&discovery.window_start)? != 7 * 86_400_000)
        {
            return Err(invalid());
        }
        let hex = |value: &str| {
            value.len() == 64
                && value
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        };
        if self.protocol_version != 5
            || self.resource_library_version != 1
            || self.resource_cache_version != 1
            || self.profile != profile
            || uuid::Uuid::parse_str(&self.request_id).is_err()
            || !self.namespace.strip_prefix("v1:").is_some_and(hex)
            || !hex(&self.page_version)
            || !count(&Some(self.catalog_version.clone()))
            || self.fresh_for_ms > 60_000
            || self.max_stale_age_ms > 300_000
            || self.fresh_for_ms > self.max_stale_age_ms
            || millis(&self.authorization_valid_until)? <= millis(&self.server_time)?
            || self.valid_until.as_ref().is_some_and(|value| {
                millis(value).map_or(true, |at| {
                    at <= millis(&self.server_time).unwrap_or(i128::MAX)
                })
            })
        {
            return Err(invalid());
        }
        Ok(())
    }

    pub fn display_ms(&self) -> Result<u64> {
        let server = millis(&self.server_time)?;
        let authorization = millis(&self.authorization_valid_until)?;
        let visible = self
            .valid_until
            .as_ref()
            .map(|value| millis(value))
            .transpose()?
            .unwrap_or(i128::MAX);
        u64::try_from((authorization.min(visible) - server).max(0))
            .map(|duration| duration.min(self.max_stale_age_ms))
            .map_err(|_| invalid())
    }
}

fn validate_keys(body: &Value, additional: &[&str]) -> Result<()> {
    let metadata = [
        "discovery",
        "protocolVersion",
        "profile",
        "resourceLibraryVersion",
        "resourceCacheVersion",
        "requestId",
        "namespace",
        "pageVersion",
        "catalogVersion",
        "serverTime",
        "freshForMs",
        "maxStaleAgeMs",
        "authorizationValidUntil",
        "validUntil",
    ];
    let object = body.as_object().ok_or_else(invalid)?;
    if metadata
        .iter()
        .chain(additional)
        .any(|key| *key != "discovery" && !object.contains_key(*key))
        || object
            .keys()
            .any(|key| !metadata.contains(&key.as_str()) && !additional.contains(&key.as_str()))
    {
        return Err(invalid());
    }
    Ok(())
}

fn validate_discovery(page: &Page, filters: &CatalogQuery) -> Result<()> {
    let Some(board) = filters.discovery else {
        return if page.metadata.discovery.is_none() {
            Ok(())
        } else {
            Err(invalid())
        };
    };
    let context = page.metadata.discovery.as_ref().ok_or_else(invalid)?;
    let at = millis(&context.as_of)?;
    if context.version != 1
        || context.board != board
        || at != millis(&page.metadata.server_time)?
        || at - millis(&context.window_start)? != 7 * 86_400_000
        || context.metrics.len() != page.data.items.len()
        || context.metrics.len() > 20
    {
        return Err(invalid());
    }
    for (index, (metric, item)) in context.metrics.iter().zip(&page.data.items).enumerate() {
        if metric.id != item.id
            || metric.rank != u64::from(filters.page - 1) * 20 + index as u64 + 1
            || metric
                .checked_at
                .as_ref()
                .is_some_and(|v| millis(v).map_or(true, |v| v > at))
        {
            return Err(invalid());
        }
        match (&metric.observed_from, &metric.observed_to, &metric.growth) {
            (Some(from), Some(to), growth) => {
                let from = millis(from)?;
                let to = millis(to)?;
                if from < millis(&context.window_start)?
                    || to < from
                    || to > at
                    || metric.checked_at != metric.observed_to
                {
                    return Err(invalid());
                }
                if to > from {
                    if !growth.as_ref().is_some_and(|v| {
                        let n = v.strip_prefix('-').unwrap_or(v);
                        !n.is_empty() && n.len() <= 20 && n.bytes().all(|b| b.is_ascii_digit())
                    }) {
                        return Err(invalid());
                    }
                } else if growth.is_some() || board == DiscoveryBoard::Growth7d {
                    return Err(invalid());
                }
            }
            (None, None, None) if board != DiscoveryBoard::Growth7d => {}
            _ => return Err(invalid()),
        }
        if board == DiscoveryBoard::Latest && item.catalog_published_at.is_none()
            || board == DiscoveryBoard::Views && item.view_count.is_none()
        {
            return Err(invalid());
        }
    }
    Ok(())
}

pub(crate) fn decode_page(body: Value, profile: &str, filters: &CatalogQuery) -> Result<Page> {
    validate_keys(&body, &["data"])?;
    let page: Page = serde_json::from_value(body.clone()).map_err(|_| invalid())?;
    page.metadata.validate(profile)?;
    validate_discovery(&page, filters)?;
    let mut legacy = body;
    let object = legacy.as_object_mut().ok_or_else(invalid)?;
    for key in [
        "discovery",
        "resourceCacheVersion",
        "requestId",
        "namespace",
        "pageVersion",
        "catalogVersion",
        "freshForMs",
        "maxStaleAgeMs",
        "authorizationValidUntil",
    ] {
        object.remove(key);
    }
    object.insert(
        "validUntil".into(),
        serde_json::json!(
            page.metadata
                .valid_until
                .as_ref()
                .unwrap_or(&page.metadata.server_time)
        ),
    );
    decode_result(
        &ResourceQuery::Videos {
            filters: filters.clone(),
        },
        legacy,
        profile,
    )?;
    Ok(page)
}

pub(crate) fn decode_check(body: Value, profile: &str, ids: &[String]) -> Result<Check> {
    validate_keys(&body, &["changed", "unavailableIds", "visibleItems"])?;
    let check: Check = serde_json::from_value(body).map_err(|_| invalid())?;
    check.metadata.validate(profile)?;
    let mut returned = BTreeSet::new();
    let mut earliest = None;
    for item in &check.visible_items {
        let expires = millis(&item.expires_at)?;
        if !valid_id(&item.id, false)
            || !ids.contains(&item.id)
            || !returned.insert(item.id.clone())
            || expires <= millis(&check.metadata.server_time)?
        {
            return Err(invalid());
        }
        earliest = Some(earliest.map_or(expires, |previous: i128| previous.min(expires)));
    }
    for id in &check.unavailable_ids {
        if !valid_id(id, false) || !ids.contains(id) || !returned.insert(id.clone()) {
            return Err(invalid());
        }
    }
    if returned.len() != ids.len()
        || returned.len() > 21
        || check
            .metadata
            .valid_until
            .as_ref()
            .map(|value| millis(value))
            .transpose()?
            != earliest
    {
        return Err(invalid());
    }
    Ok(check)
}

pub(crate) fn path(
    filters: &CatalogQuery,
    page: Option<&Page>,
    detail: Option<&str>,
) -> Result<(String, Vec<String>)> {
    if detail.is_some_and(|id| !valid_id(id, false)) {
        return Err(input());
    }
    let original = ResourceQuery::Videos {
        filters: filters.clone(),
    }
    .path()?;
    let (_, encoded) = original.split_once('?').ok_or_else(invalid)?;
    let route = if filters.discovery.is_some() {
        "discovery"
    } else {
        "catalog"
    };
    let Some(page) = page else {
        return Ok((
            format!("/products/publisher/resource-library/{route}/pages?{encoded}"),
            Vec::new(),
        ));
    };
    let mut ids: Vec<_> = page.data.items.iter().map(|item| item.id.clone()).collect();
    if let Some(id) = detail {
        if !valid_id(id, false) {
            return Err(input());
        }
        if !ids.iter().any(|item| item == id) {
            ids.push(id.into());
        }
    }
    if ids.len() > 21 {
        return Err(input());
    }
    let mut query = url::form_urlencoded::Serializer::new(String::new());
    query
        .append_pair("namespace", &page.metadata.namespace)
        .append_pair("pageVersion", &page.metadata.page_version)
        .append_pair("observedIds", &ids.join(","));
    Ok((
        format!(
            "/products/publisher/resource-library/{route}/check?{encoded}&{}",
            query.finish()
        ),
        ids,
    ))
}
