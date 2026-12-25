use super::*;
use crate::publisher::resource_library::{self as resource, *};
use std::{
    collections::BTreeMap,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

#[derive(Default)]
pub(super) struct ResourceRequests(Mutex<BTreeMap<String, RegisteredRequest>>);
struct RegisteredRequest {
    created: Instant,
    stop: Arc<AtomicBool>,
    active: bool,
}
pub(super) struct Pending<'a> {
    requests: &'a ResourceRequests,
    id: String,
    stop: Arc<AtomicBool>,
}
impl Drop for Pending<'_> {
    fn drop(&mut self) {
        if let Ok(mut map) = self.requests.0.lock() {
            map.remove(&self.id);
        }
    }
}
impl Pending<'_> {
    pub(super) fn check(&self) -> Result<()> {
        if self.stop.load(Ordering::SeqCst) {
            return Err(Error::business("resource_cancelled", "已取消资源读取。"));
        }
        Ok(())
    }
}
impl ResourceRequests {
    pub(super) fn register(&self, id: &str) -> Result<Pending<'_>> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(Error::business("resource_input", "请求编号无效。"));
        }
        let mut map = self
            .0
            .lock()
            .map_err(|e| Error::internal("resource requests", e))?;
        // Active readers keep their cancellation identity until their guard is dropped.
        map.retain(|_, entry| entry.active || entry.created.elapsed() < Duration::from_secs(30));
        if let Some(entry) = map.get(id) {
            return Err(Error::business(
                if entry.stop.load(Ordering::SeqCst) {
                    "resource_cancelled"
                } else {
                    "resource_busy"
                },
                "资源读取已取消或仍在进行。",
            ));
        }
        if map.len() >= 128 {
            return Err(Error::business(
                "resource_busy",
                "资源读取繁忙，请稍后重试。",
            ));
        }
        let stop = Arc::new(AtomicBool::new(false));
        map.insert(
            id.into(),
            RegisteredRequest {
                created: Instant::now(),
                stop: stop.clone(),
                active: true,
            },
        );
        Ok(Pending {
            requests: self,
            id: id.into(),
            stop,
        })
    }
    fn cancel(&self, id: &str) -> Result<()> {
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(Error::business("resource_input", "请求编号无效。"));
        }
        let mut map = self
            .0
            .lock()
            .map_err(|e| Error::internal("resource cancellation", e))?;
        // Active readers keep their cancellation identity until their guard is dropped.
        map.retain(|_, entry| entry.active || entry.created.elapsed() < Duration::from_secs(30));
        if let Some(entry) = map.get(id) {
            entry.stop.store(true, Ordering::SeqCst);
        } else if map.len() < 128 {
            map.insert(
                id.into(),
                RegisteredRequest {
                    created: Instant::now(),
                    stop: Arc::new(AtomicBool::new(true)),
                    active: false,
                },
            );
        }
        Ok(())
    }
}
pub(super) fn scope(record: &SessionRecord, state: &State) -> String {
    digest(
        python_json(
            &json!([
                record.origin,
                PRODUCT,
                record.snapshot.account.id,
                record.snapshot.session.id,
                digest(record.token.as_bytes()),
                state.session_generation,
                state.preferences.resource_profile
            ]),
            true,
        )
        .as_bytes(),
    )
}
fn allowed(record: &SessionRecord) -> Result<()> {
    let a = &record.snapshot.access;
    if !a.can_start
        || a.state == "suspended"
        || (!a.operator_exempt
            && a.expires_at
                .as_ref()
                .map(|s| epoch(s))
                .transpose()?
                .is_some_and(|t| t <= now()))
    {
        return Err(Error::business(
            "resource_access",
            "发布业务尚未开通或已到期，请查看账号与授权。",
        ));
    }
    Ok(())
}
fn version_supported(minimum: &str, actual: &str) -> bool {
    fn parts(s: &str) -> Option<[u32; 3]> {
        let main = s.split_once('-').map_or(s, |(s, _)| s);
        let p = main
            .split('.')
            .map(str::parse::<u32>)
            .collect::<std::result::Result<Vec<_>, _>>()
            .ok()?;
        p.try_into().ok()
    }
    match (parts(minimum), parts(actual)) {
        (Some(m), Some(a)) => a >= m && (!actual.contains('-') || minimum == actual),
        _ => false,
    }
}
// Only fixed route templates and bounded identifiers enter diagnostics. Query
// text, resource IDs, response bodies and credentials must never be logged here.
pub(super) struct ReadTrace {
    route: &'static str,
    started: Instant,
    status: Option<u16>,
    gateway_id: Option<String>,
    service_id: Option<String>,
    item_count: Option<usize>,
}
fn safe_request_id(value: &str) -> Option<String> {
    (value.len() <= 128
        && !value.is_empty()
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b)))
    .then(|| value.to_owned())
}
impl ReadTrace {
    fn new(route: &'static str) -> Self {
        Self {
            route,
            started: Instant::now(),
            status: None,
            gateway_id: None,
            service_id: None,
            item_count: None,
        }
    }
    fn observe(&mut self, reply: &ResourceHttpReply) {
        self.status = Some(reply.status);
        self.gateway_id = reply.request_id.as_deref().and_then(safe_request_id);
        self.service_id = reply.body["requestId"].as_str().and_then(safe_request_id);
        self.item_count = reply.body["data"]["items"].as_array().map(Vec::len);
    }
    fn error(&self, mut error: Error) -> Error {
        error.http_status = self.status.or(error.http_status);
        error.diagnostic = Some(format!(
            "resource GET route={} status={} code={} elapsed_ms={} item_count={} gateway_id={} service_id={}",
            self.route,
            error
                .http_status
                .map_or_else(|| "unknown".into(), |v| v.to_string()),
            safe_request_id(&error.code).unwrap_or_else(|| "unknown".into()),
            self.started.elapsed().as_millis(),
            self.item_count
                .map_or_else(|| "unknown".into(), |v| v.to_string()),
            self.gateway_id.as_deref().unwrap_or("unknown"),
            self.service_id.as_deref().unwrap_or("unknown")
        ));
        error
    }
}
fn api_error(reply: &ResourceHttpReply, profile: &str) -> Error {
    let body = &reply.body;
    // Gateways can substitute their own envelope/code. The HTTP rate limit is
    // still authoritative, and must retain its status for diagnostics.
    if reply.status == 429 {
        let mut error = Error::business("resource_rate_limited", "读取过于频繁，请稍后重试。");
        error.http_status = Some(reply.status);
        return error;
    }
    if body["protocolVersion"] != 5 || body["productsVersion"] != 1 || body["profile"] != profile {
        let mut error = if matches!(reply.status, 401 | 403) {
            Error::business(
                "resource_denied",
                "资源入口拒绝本次访问，请核对账号权限或服务地址后重试。",
            )
        } else {
            resource::invalid()
        };
        error.http_status = Some(reply.status);
        return error;
    }
    let code = body["code"].as_str().unwrap_or("");
    let (code, message) = match code {
        "SESSION_EXPIRED" => ("resource_session", "软件登录已失效，请重新登录。"),
        "SESSION_PRODUCT_MISMATCH" | "PRODUCT_ACCESS_REQUIRED" | "PRODUCT_SUSPENDED" => (
            "resource_access",
            "当前软件账号无权读取资源库，请查看账号与授权。",
        ),
        "DEBUG_ACCESS_REQUIRED"
        | "ROUTE_NOT_FOUND"
        | "RESOURCE_DISABLED"
        | "RESOURCE_MIGRATION_REQUIRED" => (
            "resource_unavailable",
            "资源库服务尚未就绪，请联系服务提供方。",
        ),
        "RESOURCE_NOT_FOUND" => (
            "resource_not_found",
            "该资源不存在或当前不可见，请刷新列表。",
        ),
        "CLIENT_VERSION_UNSUPPORTED" => (
            "resource_version",
            "当前软件版本不满足资源服务要求，请联系提供方升级。",
        ),
        "RATE_LIMITED" => ("resource_rate_limited", "读取过于频繁，请稍后重试。"),
        "RESOURCE_INPUT_INVALID" | "INPUT_INVALID" => {
            ("resource_input", "筛选条件未被服务接受，请检查后重试。")
        }
        _ => ("resource_unavailable", "资源服务暂不可用，请稍后重试。"),
    };
    let (code, message) = if matches!(reply.status, 401 | 403)
        && !matches!(code, "resource_session" | "resource_access")
    {
        if code == "resource_unavailable"
            && matches!(
                body["code"].as_str(),
                Some(
                    "DEBUG_ACCESS_REQUIRED"
                        | "ROUTE_NOT_FOUND"
                        | "RESOURCE_DISABLED"
                        | "RESOURCE_MIGRATION_REQUIRED"
                )
            )
        {
            (
                "resource_unavailable_denied",
                "资源库服务尚未就绪，请联系服务提供方。",
            )
        } else {
            (
                "resource_denied",
                "资源入口拒绝本次访问，请核对账号权限或服务地址后重试。",
            )
        }
    } else {
        (code, message)
    };
    let mut e = Error::business(code, message);
    e.resource_cache_terminal = matches!(
        body["code"].as_str(),
        Some("RESOURCE_DISABLED" | "RESOURCE_MIGRATION_REQUIRED")
    );
    e.http_status = Some(reply.status);
    e
}

pub(super) struct ResourceRead<'a> {
    account: &'a DesktopAccount,
    expected: &'a str,
    pub(super) record: SessionRecord,
    pub(super) preferences: Preferences,
    pending: Pending<'a>,
    deadline: Instant,
}
impl<'a> ResourceRead<'a> {
    pub(super) fn new(account: &'a DesktopAccount, id: &str, expected: &'a str) -> Result<Self> {
        let pending = account.resource_requests.register(id)?;
        let (record, preferences) = account.resource_identity(expected)?;
        if !matches!(
            preferences.resource_profile.as_str(),
            "staging" | "production"
        ) {
            return Err(resource::invalid());
        }
        Ok(Self {
            account,
            expected,
            record,
            preferences,
            pending,
            deadline: Instant::now() + Duration::from_secs(25),
        })
    }
    pub(super) fn guard(&self) -> Result<()> {
        self.account.resource_identity(self.expected)?;
        self.guard_cancel()
    }
    pub(super) fn guard_cancel(&self) -> Result<()> {
        self.pending.check()
    }
    pub(super) fn get(
        &self,
        path: &str,
        route: &'static str,
        token: Option<&str>,
    ) -> Result<(Value, ReadTrace)> {
        let expected = self.expected;
        let record = &self.record;
        let preferences = &self.preferences;
        let profile = &preferences.resource_profile;
        let deadline = self.deadline;
        let mut trace = ReadTrace::new(route);
        if self.pending.stop.load(Ordering::SeqCst) {
            return Err(Error::business("resource_cancelled", "已取消资源读取。"));
        }
        self.account.resource_identity(expected)?;
        let reply = self
            .account
            .gateway
            .resource_get(
                ResourceHttpRequest {
                    origin: &record.origin,
                    proxy: &preferences.proxy,
                    path,
                    token,
                    deadline,
                },
                &self.pending.stop,
            )
            .map_err(|error| trace.error(error))?;
        trace.observe(&reply);
        self.account.resource_identity(expected)?;
        if self.pending.stop.load(Ordering::SeqCst) {
            return Err(Error::business("resource_cancelled", "已取消资源读取。"));
        }
        if reply.status != 200 {
            // Older gateways route an unknown additive endpoint to the debug-key
            // boundary. This rejects statistics, not the independently authorized
            // catalogue. Keep the real HTTP status; all other denials stay terminal.
            if path == "/products/publisher/resource-library/summary"
                && matches!(reply.status, 401 | 403)
                && reply.body["protocolVersion"] == 5
                && reply.body["productsVersion"] == 1
                && reply.body["profile"] == *profile
                && reply.body["code"] == "DEBUG_ACCESS_REQUIRED"
            {
                return Err(trace.error(Error::business(
                    "resource_summary_unsupported",
                    "资源统计入口尚未开放，仍可浏览资源。",
                )));
            }
            if path.ends_with("/summary")
                && matches!(reply.status, 404 | 503)
                && matches!(
                    reply.body["code"].as_str(),
                    Some("ROUTE_NOT_FOUND" | "RESOURCE_SUMMARY_UNSUPPORTED")
                )
            {
                return Err(trace.error(Error::business(
                    "resource_summary_unsupported",
                    "资源统计服务准备中，仍可浏览资源。",
                )));
            }
            if path.contains("/discovery/")
                && matches!(
                    reply.body["code"].as_str(),
                    Some("ROUTE_NOT_FOUND" | "RESOURCE_DISCOVERY_UNSUPPORTED")
                )
            {
                return Err(Error::business(
                    "resource_discovery_unsupported",
                    "精选资源服务准备中。",
                ));
            }
            if path.contains("/catalog/")
                && matches!(
                    reply.body["code"].as_str(),
                    Some(
                        "ROUTE_NOT_FOUND" | "RESOURCE_CACHE_UNSUPPORTED" | "DEBUG_ACCESS_REQUIRED"
                    )
                )
            {
                return Err(Error::business(
                    "resource_cache_unsupported",
                    "缓存同步能力尚未启用。",
                ));
            }
            let e = api_error(&reply, profile);
            if matches!(e.code.as_str(), "resource_session" | "resource_access") {
                let mut s = self.account.lock()?;
                if s.record.as_ref().is_some_and(|r| scope(r, &s) == expected) {
                    if e.code == "resource_session" {
                        s.verified_at = 0.0;
                    } else if let Some(r) = s.record.as_mut() {
                        r.snapshot.access.can_start = false;
                    }
                }
            }
            return Err(trace.error(e));
        }
        if reply.body["profile"] != *profile || reply.body["protocolVersion"] != 5 {
            return Err(trace.error(resource::invalid()));
        }
        Ok((reply.body, trace))
    }
    pub(super) fn authorize(&self, client_version: &str) -> Result<SessionRecord> {
        let (capabilities, capabilities_trace) =
            self.get("/capabilities", "/capabilities", None)?;
        let data = &capabilities["data"];
        if capabilities["productsVersion"] != 1
            || !capabilities["requestId"].is_string()
            || data["creditsMode"] != "not-enabled"
            || data["productsVersion"] != 1
            || !data["products"]
                .as_array()
                .is_some_and(|v| v.iter().any(|p| p == PRODUCT))
        {
            return Err(capabilities_trace.error(resource::invalid()));
        }
        if !data["minimumClientVersion"]
            .as_str()
            .is_some_and(|s| version_supported(s, client_version))
        {
            return Err(capabilities_trace.error(Error::business(
                "resource_version",
                "当前软件版本不满足资源服务要求，请联系提供方升级。",
            )));
        }
        let (me, me_trace) = self.get(
            "/products/publisher/me",
            "/products/publisher/me",
            Some(&self.record.token),
        )?;
        if me["productsVersion"] != 1 {
            return Err(me_trace.error(resource::invalid()));
        }
        let snapshot = checked_snapshot(me["data"].clone())
            .map_err(|_| me_trace.error(resource::invalid()))?;
        if snapshot.account.id != self.record.snapshot.account.id
            || snapshot.session.id != self.record.snapshot.session.id
        {
            return Err(me_trace.error(resource::invalid()));
        }
        let current = SessionRecord {
            snapshot,
            ..self.record.clone()
        };
        allowed(&current)?;
        if epoch(&current.snapshot.session.expires_at)? <= now() {
            return Err(Error::business(
                "resource_session",
                "软件登录已失效，请重新登录。",
            ));
        }

        Ok(current)
    }
}

impl DesktopAccount {
    pub(super) fn resource_identity(&self, expected: &str) -> Result<(SessionRecord, Preferences)> {
        let s = self.lock()?;
        let record = Self::session(&s)
            .map_err(|_| Error::business("resource_session", "请重新登录发布软件账号。"))?;
        if scope(record, &s) != expected {
            return Err(Error::business(
                "resource_scope",
                "软件会话已变化，请重新打开资源库。",
            ));
        }
        allowed(record)?;
        Ok((record.clone(), s.preferences.clone()))
    }
    pub(crate) fn with_resource_source<T>(
        &self,
        expected: &str,
        commit: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let mut state = self.lock()?;
        if state.record.is_none() && self.youtube_membership.is_some() {
            self.youtube_resource_member(&state, expected)?;
            self.refresh_youtube_locked(&mut state)?;
            self.youtube_resource_member(&state, expected)?;
            return commit();
        }
        let record = Self::session(&state)?;
        if scope(record, &state) != expected {
            return Err(Error::business(
                "resource_scope",
                "软件会话已变化，未打开来源。",
            ));
        }
        allowed(record)?;
        commit()
    }
    pub(in crate::publisher) fn with_resource_request<T>(
        &self,
        id: &str,
        action: impl FnOnce(&AtomicBool) -> Result<T>,
    ) -> Result<T> {
        let pending = self.resource_requests.register(id)?;
        let result = action(&pending.stop);
        pending.check()?;
        result
    }

    pub fn resource_cancel(&self, id: &str) -> Result<()> {
        self.resource_requests.cancel(id)
    }
    pub fn resource_query(
        &self,
        id: &str,
        expected: &str,
        query: ResourceQuery,
        client_version: &str,
    ) -> Result<ResourceResult> {
        if matches!(query, ResourceQuery::Discovery { .. }) {
            return self.resource_cached_query(
                id,
                expected,
                query,
                ResourceCacheOptions::default(),
                client_version,
            );
        }
        self.read_resource(
            id,
            expected,
            query,
            client_version,
            Default::default(),
            |_, _| Ok(()),
        )
    }
    pub(crate) fn resource_open_source(
        &self,
        id: &str,
        expected: &str,
        query: ResourceQuery,
        client_version: &str,
        open: impl FnOnce(&str) -> Result<()>,
    ) -> Result<()> {
        query.path()?;
        let url = match &query {
            ResourceQuery::Video { id } => format!("https://www.youtube.com/watch?v={id}"),
            ResourceQuery::Channel { id } => format!("https://www.youtube.com/channel/{id}"),
            _ => return Err(Error::business("resource_input", "来源类型无效。")),
        };
        let query = match query {
            ResourceQuery::Video { id } => ResourceQuery::Videos {
                filters: resource::CatalogQuery {
                    video_id: Some(id),
                    ..Default::default()
                },
            },
            other => other,
        };
        self.read_resource(
            id,
            expected,
            query,
            client_version,
            Default::default(),
            |stop, result| {
                if matches!(result, resource::ResourceData::Videos(page) if page.items.is_empty()) {
                    return Err(Error::business("resource_not_found", "该资源当前不可见。"));
                }
                self.with_resource_source(expected, || {
                    if stop.load(Ordering::SeqCst) {
                        return Err(Error::business("resource_cancelled", "已取消打开来源。"));
                    }
                    open(&url)
                })
            },
        )?;
        Ok(())
    }
    pub(super) fn read_resource(
        &self,
        id: &str,
        expected: &str,
        query: ResourceQuery,
        client_version: &str,
        theater: crate::publisher::Theater,
        complete: impl FnOnce(&AtomicBool, &resource::ResourceData) -> Result<()>,
    ) -> Result<ResourceResult> {
        let path = super::resource_cache::scoped_path(query.path()?, theater);
        let context = ResourceRead::new(self, id, expected)?;
        let profile = &context.preferences.resource_profile;
        let current = context.authorize(client_version)?;
        let resource_started = Instant::now();
        let route = match &query {
            ResourceQuery::Summary => "/products/publisher/resource-library/summary",
            ResourceQuery::Discovery { .. } => {
                "/products/publisher/resource-library/discovery/pages"
            }
            ResourceQuery::Videos { .. } => "/products/publisher/resource-library/videos",
            ResourceQuery::Video { .. } => "/products/publisher/resource-library/videos/{videoId}",
            ResourceQuery::Channels { .. } => "/products/publisher/resource-library/channels",
            ResourceQuery::Channel { .. } => {
                "/products/publisher/resource-library/channels/{channelId}"
            }
        };
        let (body, resource_trace) = context
            .get(&path, route, Some(&context.record.token))
            .inspect_err(|error| {
                if error.code == "resource_not_found"
                    && let ResourceQuery::Video { id } = &query
                    && let Err(cause) = self.invalidate_catalog_resource(id, expected, theater)
                {
                    eprintln!("catalog invalidation failed: {}", cause.code);
                }
            })?;
        allowed(&current)?;
        if epoch(&current.snapshot.session.expires_at)? <= now() {
            return Err(Error::business(
                "resource_session",
                "软件登录已失效，请重新登录。",
            ));
        }
        let mut result = resource::decode_result(&query, body, profile)
            .map_err(|error| resource_trace.error(error))?;
        if let ResourceData::Summary(summary) = &mut result {
            let elapsed = u64::try_from(resource_started.elapsed().as_millis()).unwrap_or(u64::MAX);
            summary.valid_for_ms = summary.valid_for_ms.saturating_sub(elapsed);
            if summary.valid_for_ms == 0 {
                return Err(Error::business(
                    "resource_expired",
                    "资源统计已过期，请刷新。",
                ));
            }
        }
        if let (ResourceQuery::Videos { filters }, ResourceData::Videos(page)) = (&query, &result)
            && page.items.is_empty()
            && let Some(id) = &filters.video_id
        {
            self.invalidate_catalog_resource(id, expected, theater)?;
        }
        if let resource::ResourceData::Videos(page) = &mut result {
            // Server deltas are authoritative. Elapsed transport time is monotonic;
            // changing the Windows wall clock cannot extend resource visibility.
            let elapsed = u64::try_from(resource_started.elapsed().as_millis()).unwrap_or(u64::MAX);
            page.valid_for_ms = page.valid_for_ms.saturating_sub(elapsed);
            if !page.items.is_empty() && page.valid_for_ms == 0 {
                return Err(Error::business(
                    "resource_expired",
                    "资源可见期已变化，请刷新资源。",
                ));
            }
        }
        self.resource_identity(expected)?;
        context.guard()?;
        complete(&context.pending.stop, &result)?;
        Ok(ResourceResult {
            scope: expected.into(),
            request_id: id.into(),
            result,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn versions_are_actual_not_migration_labels() {
        assert!(!version_supported("0.4.2", "0.1.0"));
        assert!(version_supported("0.1.0", "0.1.0"));
        assert!(!version_supported("bad", "0.1.0"));
    }
    #[test]
    fn cancellation_before_registration_is_not_lost() {
        let r = ResourceRequests::default();
        let id = uuid::Uuid::new_v4().to_string();
        r.cancel(&id).unwrap();
        assert_eq!(r.register(&id).err().unwrap().code, "resource_cancelled");
    }
}
