use super::resources::ResourceRead;
use super::*;
use crate::publisher::resource_library::{
    cache::{
        self,
        store::{Entry, Lease, Saved, Store},
    },
    *,
};
use std::{
    collections::{BTreeMap, BTreeSet},
    time::{Duration, Instant},
};

#[derive(Default)]
pub(super) struct CatalogState {
    store: Store,
    scope: String,
    authorized: bool,
    unsupported: bool,
    sequence: u64,
    active: BTreeMap<String, u64>,
    unavailable: BTreeSet<String>,
    catalog_version: String,
    retry_at: Option<Instant>,
}
impl CatalogState {
    fn scope(&mut self, expected: &str) {
        if self.scope != expected {
            self.store.reset_authority();
            self.scope = expected.into();
            self.authorized = false;
            self.unsupported = false;
            self.active.clear();
            self.unavailable.clear();
            self.catalog_version.clear();
            self.retry_at = None;
        }
    }
    fn display(
        &self,
        entry: &Entry,
        stale: bool,
        unavailable_ids: Vec<String>,
    ) -> Result<ResourceData> {
        let lease = entry.lease.as_ref().ok_or_else(expired)?;
        let remaining = lease
            .expires
            .saturating_duration_since(Instant::now())
            .as_millis();
        if remaining == 0
            || entry
                .saved
                .page
                .data
                .items
                .iter()
                .any(|item| self.unavailable.contains(&item.id))
        {
            return Err(expired());
        }
        let next = self
            .retry_at
            .filter(|until| *until > Instant::now())
            .unwrap_or(lease.fresh);
        let metadata = &entry.saved.verified;
        let page = CatalogPage {
            discovery: entry.saved.page.metadata.discovery.clone(),
            page: entry.saved.page.data.clone(),
            server_time: metadata.server_time.clone(),
            valid_until: metadata
                .valid_until
                .clone()
                .unwrap_or_else(|| metadata.authorization_valid_until.clone()),
            valid_for_ms: u64::try_from(remaining).unwrap_or(0),
            cache: Some(CatalogCacheInfo {
                supported: true,
                update_available: entry.saved.update_available,
                stale,
                content_at: entry.saved.content_at.clone(),
                checked_at: entry.saved.checked_at.clone(),
                check_after_ms: u64::try_from(
                    next.saturating_duration_since(Instant::now()).as_millis(),
                )
                .unwrap_or(60_000),
                unavailable_ids,
                warning: self.store.warning.clone(),
            }),
        };
        Ok(if page.discovery.is_some() {
            ResourceData::Discovery(page)
        } else {
            ResourceData::Videos(page)
        })
    }
}
// Existing unqualified pages belong exclusively to the Chinese catalog.
pub(super) fn scoped_path(path: String, theater: crate::publisher::Theater) -> String {
    if theater.is_zh() {
        path
    } else {
        let sep = if path.contains('?') { '&' } else { '?' };
        format!("{path}{sep}theater=en")
    }
}
fn expired() -> Error {
    Error::business("resource_expired", "资源核验期限已到，请重新读取。")
}
fn transient(error: &Error) -> bool {
    matches!(
        error.code.as_str(),
        "resource_network" | "resource_timeout" | "resource_rate_limited" | "resource_busy"
    ) || (matches!(error.http_status, Some(500..=599))
        && error.code == "resource_unavailable"
        && !error.resource_cache_terminal)
}
impl DesktopAccount {
    pub(super) fn invalidate_catalog_resource(
        &self,
        id: &str,
        expected: &str,
        theater: crate::publisher::Theater,
    ) -> Result<()> {
        let mut state = self
            .catalog
            .lock()
            .map_err(|e| Error::internal("catalog cache", e))?;
        if state.scope != format!("{expected}:{}", theater.as_str()) {
            return Ok(());
        }
        state.unavailable.insert(id.into());
        state.store.clear_theater(theater);
        state.active.clear();
        Ok(())
    }
    pub fn configure_resource_cache(&self, root: &Path) -> Result<()> {
        let mut state = self
            .catalog
            .lock()
            .map_err(|e| Error::internal("catalog cache", e))?;
        state.store = Store::open(root);
        Ok(())
    }
    pub fn resource_cached_query(
        &self,
        id: &str,
        expected: &str,
        query: ResourceQuery,
        options: ResourceCacheOptions,
        version: &str,
    ) -> Result<ResourceResult> {
        let filters = match &query {
            ResourceQuery::Videos { filters } => filters.clone(),
            ResourceQuery::Discovery { board, page } => CatalogQuery {
                discovery: Some(*board),
                page: *page,
                ..CatalogQuery::default()
            },
            _ => {
                return Err(Error::business(
                    "resource_input",
                    "该读取类型不支持目录缓存。",
                ));
            }
        };
        let filters = &filters;
        let theater = options.theater;
        let cache_scope = format!("{expected}:{}", theater.as_str());
        if filters.video_id.is_some() {
            return self.read_resource(id, expected, query, version, theater, |_, _| Ok(()));
        }
        let context = ResourceRead::new(self, id, expected)?;
        let profile = &context.preferences.resource_profile;
        let path = query.path()?;
        let path = scoped_path(path, theater);
        cache::path(filters, None, options.detail_id.as_deref())?;
        let key = digest(
            serde_json::to_vec(&json!([
                context.record.origin,
                profile,
                PRODUCT,
                context.record.snapshot.account.id,
                1,
                path
            ]))?
            .as_slice(),
        );
        // Legacy digest-only disk entries are Chinese. Prefixing English entries lets a
        // withdrawal invalidate its own catalog even after reopening the cache.
        let key = if theater.is_zh() {
            key
        } else {
            format!("en:{key}")
        };
        let (previous, sequence, authorized, unsupported) = {
            let mut state = self
                .catalog
                .lock()
                .map_err(|e| Error::internal("catalog cache", e))?;
            state.scope(&cache_scope);
            let previous = state.store.get(&key, profile, filters);
            if state.active.contains_key(&key) {
                return Err(Error::business("resource_busy", "当前资源正在核验。"));
            }
            if let Some(entry) = &previous {
                let fresh = entry.lease.as_ref().is_some_and(|lease| {
                    lease.fresh > Instant::now()
                        && options
                            .detail_id
                            .as_ref()
                            .is_none_or(|id| lease.observed.contains(id))
                });
                if options.action == CacheAction::Load
                    && fresh
                    && state.retry_at.is_none()
                    && entry.saved.verified.catalog_version == state.catalog_version
                {
                    let result = state.display(entry, false, vec![])?;
                    drop(state);
                    context.guard()?;
                    return Ok(ResourceResult {
                        scope: expected.into(),
                        request_id: id.into(),
                        result,
                    });
                }
            }
            if state.retry_at.is_some_and(|at| at > Instant::now()) {
                if let Some(entry) = &previous {
                    let result = state.display(entry, true, vec![])?;
                    drop(state);
                    context.guard()?;
                    return Ok(ResourceResult {
                        scope: expected.into(),
                        request_id: id.into(),
                        result,
                    });
                }
                return Err(Error::business(
                    "resource_rate_limited",
                    "请稍后重试资源核验。",
                ));
            }
            state.sequence = state.sequence.wrapping_add(1);
            let sequence = state.sequence;
            state.active.insert(key.clone(), sequence);
            (previous, sequence, state.authorized, state.unsupported)
        };
        let response = (|| -> Result<ResourceData> {
            if unsupported {
                return Err(Error::business(
                    "resource_cache_unsupported",
                    "缓存同步能力尚未启用。",
                ));
            }
            if !authorized {
                context.authorize(version)?;
            }
            if let Some(board) = filters.discovery
                && previous.is_none()
            {
                let (capabilities, _) = context.get(
                    &scoped_path(
                        "/products/publisher/resource-library/discovery/capabilities".into(),
                        theater,
                    ),
                    "/products/publisher/resource-library/discovery/capabilities",
                    Some(&context.record.token),
                )?;
                if capabilities["resourceLibraryVersion"] != 1
                    || capabilities["data"]["version"] != 1
                    || capabilities["data"]["ready"] != true
                    || !capabilities["data"]["boards"]
                        .as_array()
                        .is_some_and(|boards| boards.iter().any(|v| v == board.wire()))
                {
                    return Err(Error::business(
                        "resource_discovery_unsupported",
                        "精选资源服务准备中。",
                    ));
                }
            }
            let mut saved = None;
            let started = Instant::now();
            if options.action != CacheAction::Reload
                && let Some(previous) = &previous
            {
                let (path, ids) = cache::path(
                    filters,
                    Some(&previous.saved.page),
                    options.detail_id.as_deref(),
                )?;
                let (body, _) = context.get(
                    &scoped_path(path, theater),
                    "/products/publisher/resource-library/catalog/check",
                    Some(&context.record.token),
                )?;
                let check = cache::decode_check(body, profile, &ids)?;
                if check.metadata.discovery.as_ref().map(|value| value.board) != filters.discovery {
                    return Err(crate::publisher::resource_library::invalid());
                }
                let mut state = self
                    .catalog
                    .lock()
                    .map_err(|e| Error::internal("catalog cache", e))?;
                if state.scope != cache_scope || state.active.get(&key) != Some(&sequence) {
                    return Err(expired());
                }
                if check.metadata.namespace != previous.saved.page.metadata.namespace {
                    state.store.clear_theater(theater);
                    state.unavailable.clear();
                } else if !check.unavailable_ids.is_empty() {
                    let unavailable_ids = check.unavailable_ids;
                    state.unavailable.extend(unavailable_ids.clone());
                    state.store.clear_theater(theater);
                    let mut withdrawn = previous.clone();
                    withdrawn
                        .saved
                        .page
                        .data
                        .items
                        .retain(|item| !unavailable_ids.contains(&item.id));
                    withdrawn.saved.verified = check.metadata;
                    withdrawn.saved.checked_at = withdrawn.saved.verified.server_time.clone();
                    withdrawn.saved.update_available = false;
                    withdrawn.lease = Some(Lease::new(
                        &withdrawn.saved.verified,
                        started,
                        check
                            .visible_items
                            .iter()
                            .map(|item| item.id.clone())
                            .collect(),
                    )?);
                    // Publish withdrawal before the next full-page request can block or fail.
                    // The previous authoritative total remains explicitly pending in the UI.
                    return state.display(&withdrawn, false, unavailable_ids);
                } else {
                    let mut value = previous.saved.clone();
                    value.update_available = check.changed;
                    value.checked_at = check.metadata.server_time.clone();
                    value.verified = check.metadata;
                    saved = Some((value, ids));
                }
            }
            let (saved, observed) = match saved {
                Some(value) => value,
                None => {
                    let (path, _) = cache::path(filters, None, None)?;
                    let (body, _) = context.get(
                        &scoped_path(path, theater),
                        "/products/publisher/resource-library/catalog/pages",
                        Some(&context.record.token),
                    )?;
                    let page = cache::decode_page(body, profile, filters)?;
                    let observed = page.data.items.iter().map(|item| item.id.clone()).collect();
                    (
                        Saved {
                            content_at: page.metadata.server_time.clone(),
                            checked_at: page.metadata.server_time.clone(),
                            verified: page.metadata.clone(),
                            page,
                            update_available: false,
                        },
                        observed,
                    )
                }
            };
            let lease = Lease::new(&saved.verified, started, observed)?;
            let entry = Entry {
                saved,
                lease: Some(lease),
                touched: now(),
            };
            context.guard()?;
            let mut result = None;
            self.with_resource_source(expected, || {
                context.guard_cancel()?;
                let mut state = self
                    .catalog
                    .lock()
                    .map_err(|e| Error::internal("catalog cache", e))?;
                if state.scope != cache_scope || state.active.get(&key) != Some(&sequence) {
                    return Err(expired());
                }
                if options.action == CacheAction::Reload {
                    for item in &entry.saved.page.data.items {
                        state.unavailable.remove(&item.id);
                    }
                }
                state.catalog_version = entry.saved.verified.catalog_version.clone();
                state.authorized = true;
                state.retry_at = None;
                let mut value = state.display(&entry, false, vec![])?;
                state.store.put(&key, entry);
                if let Err(error) = context.guard_cancel() {
                    state.store.invalidate(&key);
                    return Err(error);
                }
                if let ResourceData::Videos(page) | ResourceData::Discovery(page) = &mut value
                    && let Some(cache) = &mut page.cache
                {
                    cache.warning = state.store.warning.clone();
                }
                result = Some(value);
                Ok(())
            })?;
            result.ok_or_else(expired)
        })();
        let mut state = self
            .catalog
            .lock()
            .map_err(|e| Error::internal("catalog cache", e))?;
        if state.scope != cache_scope || state.active.get(&key) != Some(&sequence) {
            return Err(expired());
        }
        state.active.remove(&key);
        let result = match response {
            Ok(value) => value,
            Err(error) if error.code == "resource_cache_unsupported" => {
                state.unsupported = true;
                state.store.clear_theater(theater);
                drop(state);
                drop(context);
                let mut result =
                    self.read_resource(id, expected, query, version, theater, |_, _| Ok(()))?;
                if let ResourceData::Videos(page) = &mut result.result {
                    page.cache = Some(CatalogCacheInfo {
                        supported: false,
                        update_available: false,
                        stale: false,
                        content_at: page.server_time.clone(),
                        checked_at: page.server_time.clone(),
                        check_after_ms: 60_000,
                        unavailable_ids: vec![],
                        warning: Some("平台缓存同步能力尚未启用。".into()),
                    });
                }
                return Ok(result);
            }
            Err(error) if transient(&error) => {
                let retry_at = Instant::now()
                    .checked_add(error.retry_after.unwrap_or(Duration::from_secs(15)));
                if retry_at.is_none() {
                    state.store.clear_theater(theater);
                    return Err(crate::publisher::resource_library::invalid());
                }
                state.retry_at = retry_at;
                let current = state.store.get(&key, profile, filters);
                match current {
                    Some(entry) => state.display(&entry, true, vec![])?,
                    None => return Err(error),
                }
            }
            Err(error) => {
                state.store.invalidate(&key);
                state.store.reset_authority();
                state.authorized = false;
                if matches!(
                    error.code.as_str(),
                    "resource_session"
                        | "resource_access"
                        | "resource_denied"
                        | "resource_scope"
                        | "resource_unavailable_denied"
                ) {
                    state.store.clear();
                    state.active.clear();
                }
                return Err(error);
            }
        };
        drop(state);
        context.guard()?;
        Ok(ResourceResult {
            scope: expected.into(),
            request_id: id.into(),
            result,
        })
    }
}
