use super::*;
use crate::publisher::{
    DesktopAccount, Workspace,
    resource_library::{CatalogQuery, DiscoveryBoard, ResourceData, ResourceQuery, ResourceSort},
};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

pub(in crate::publisher) fn read(
    account: &DesktopAccount,
    store: &Workspace,
    request: &str,
    scope: &str,
    theater: crate::publisher::Theater,
    query: ResourceQuery,
) -> Result<crate::publisher::resource_library::CatalogPage> {
    store.settings()?.preview_theater(theater)?;
    if let Some(page) = account.youtube_catalog_page(scope, &query, theater, Some(request))? {
        store.settings()?.preview_theater(theater)?;
        store.set_resource_clock(timestamp(&page.server_time)?)?;
        return Ok(page);
    }
    let result = if matches!(query, ResourceQuery::Discovery { .. }) {
        account.resource_cached_query(
            request,
            scope,
            query,
            crate::publisher::ResourceCacheOptions {
                theater,
                action: crate::publisher::CacheAction::Reload,
                detail_id: None,
            },
            env!("CARGO_PKG_VERSION"),
        )?
    } else {
        account.resource_query(request, scope, query, env!("CARGO_PKG_VERSION"))?
    };
    let page = match result.result {
        ResourceData::Videos(page) | ResourceData::Discovery(page) => page,
        _ => return Err(invalid("资源列表响应不匹配。")),
    };
    store.set_resource_clock(timestamp(&page.server_time)?)?;
    Ok(page)
}

pub(in crate::publisher) fn current(
    account: &DesktopAccount,
    store: &Workspace,
    request: &str,
    scope: &str,
    id: &str,
    theater: crate::publisher::Theater,
) -> Result<crate::publisher::resource_library::CatalogVideo> {
    store.settings()?.preview_theater(theater)?;
    if let Some((video, server_time)) = account.youtube_catalog_video(scope, id, theater)? {
        store.settings()?.preview_theater(theater)?;
        store.set_resource_clock(timestamp(&server_time)?)?;
        return check_listing(video);
    }
    read(
        account,
        store,
        request,
        scope,
        theater,
        ResourceQuery::Videos {
            filters: CatalogQuery {
                video_id: Some(id.into()),
                ..Default::default()
            },
        },
    )?
    .page
    .items
    .into_iter()
    .find(|v| v.id == id)
    .ok_or_else(|| Error::business("resource_not_found", "该资源当前不可用，请在原任务中核对。"))
    .and_then(check_listing)
}

fn check_listing(
    video: crate::publisher::resource_library::CatalogVideo,
) -> Result<crate::publisher::resource_library::CatalogVideo> {
    if selection::withdrawn(&video) {
        return Err(Error::business(
            "resource_not_found",
            "片源已删除或设为私密。",
        ));
    }
    Ok(video)
}

fn catalog_query(
    source: usize,
    page_number: u32,
    min_duration: Option<u32>,
    max_duration: Option<u32>,
) -> ResourceQuery {
    match source {
        0 => ResourceQuery::Discovery {
            board: DiscoveryBoard::Growth7d,
            page: page_number,
        },
        _ => ResourceQuery::Videos {
            filters: CatalogQuery {
                page: page_number,
                min_duration,
                max_duration,
                sort: if source == 1 {
                    ResourceSort::Newest
                } else {
                    ResourceSort::Views
                },
                ..Default::default()
            },
        },
    }
}

pub(in crate::publisher) const PREVIEW_TTL: Duration = Duration::from_secs(30 * 60);
const MAX_CANDIDATES: usize = 1800;
const PAGES_PER_SOURCE: u32 = 36;
const SCAN_LIMIT: Duration = Duration::from_secs(90);

// A shared candidate can only fill one slot. Require enough distinct options
// even if every other channel draws from this channel's pool first.
fn covered(remaining: &[usize], matches: &[usize], continuous: bool, elapsed: Duration) -> bool {
    let slots = remaining.iter().sum::<usize>().min(500);
    let reserve = if elapsed >= Duration::from_secs(30) {
        0
    } else if continuous {
        remaining
            .iter()
            .filter(|n| **n > 0)
            .map(|n| 100usize.saturating_sub(*n))
            .sum::<usize>()
            .min(500)
    } else {
        (slots * 2).min(500)
    };
    remaining
        .iter()
        .zip(matches)
        .all(|(&wanted, &found)| wanted == 0 || found >= slots + reserve)
}

fn remaining_slots(channel: &AutomationChannel, counts: &AutomationDaily) -> usize {
    usize::from(channel.target)
        .saturating_sub(counts.uploaded + counts.unknown + counts.external as usize)
}

// This is a ranking pool, not a budget for accessing the original videos.
// Stop optional reads on slow or highly overlapping catalogs. These soft
// limits must never cut short the existing search for unfilled slots.
fn can_expand(pages: usize, elapsed: Duration) -> bool {
    pages < 36 && elapsed < Duration::from_secs(15)
}

pub(in crate::publisher) struct PlanOptions {
    pub expand_catalog: bool,
    pub recent: BTreeSet<String>,
    pub config: AutomationConfig,
    pub pipeline_version: Option<u8>,
}

pub(in crate::publisher) fn prepare(
    account: &DesktopAccount,
    store: &Workspace,
    request: &str,
    scope: &str,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(usize, usize) -> Result<()>,
    options: PlanOptions,
) -> Result<(AutomationBatch, CatalogContinuation)> {
    let PlanOptions {
        expand_catalog,
        recent,
        config,
        pipeline_version,
    } = options;
    let automatic = pipeline_version.is_some();
    if config.channels.is_empty() {
        return Err(invalid("请先保存参与自动处理的频道。"));
    }
    if config
        .channels
        .iter()
        .any(|c| c.audience == Audience::Unknown)
    {
        return Err(invalid("请先明确各参与频道的儿童内容选项。"));
    }
    let theater = config.channels[0].theater;
    let started = Instant::now();
    let policies: Vec<_> = config
        .channels
        .iter()
        .map(|channel| config.selection_for(channel))
        .collect();
    let min_duration = if policies
        .iter()
        .all(|policy| policy.min_duration_seconds.is_some())
    {
        policies
            .iter()
            .filter_map(|policy| policy.min_duration_seconds)
            .min()
    } else {
        None
    };
    let max_duration = if policies
        .iter()
        .all(|policy| policy.max_duration_seconds.is_some())
    {
        policies
            .iter()
            .filter_map(|policy| policy.max_duration_seconds)
            .max()
    } else {
        None
    };
    let check = || -> Result<()> {
        if stop.load(Ordering::SeqCst) {
            return Err(crate::publisher::media::cancelled());
        }
        Ok(())
    };
    let mut candidates: BTreeMap<String, Candidate> = BTreeMap::new();
    let mut invalid_sources = BTreeMap::new();
    let mut duration_exclusions = BTreeMap::new();
    let mut budget_reached = false;
    // Avoid filling the bounded pool with history. Re-read both usage and
    // daily counts at selection time in case the workspace changed meanwhile.
    let history: BTreeSet<_> = store
        .resource_usage_with_history(true)?
        .into_iter()
        .filter(|u| u.theater == theater)
        .map(|u| u.resource_id)
        .collect();
    let mut remaining = Vec::new();
    let mut matches = vec![0usize; config.channels.len()];
    let mut pages = 0;
    let mut active = [true; 3];
    let mut next_page = 1;
    let mut expanding = false;
    'scan: for page_number in 1..=PAGES_PER_SOURCE {
        for (source, enabled) in active.iter_mut().enumerate() {
            if !*enabled {
                continue;
            }
            check()?;
            if expanding && !can_expand(pages, started.elapsed()) {
                break 'scan;
            }
            if candidates.len() >= MAX_CANDIDATES || started.elapsed() >= SCAN_LIMIT {
                budget_reached = true;
                break 'scan;
            }
            let query = catalog_query(source, page_number, min_duration, max_duration);
            pages += 1;
            progress(pages, candidates.len())?;
            let page = match read(account, store, request, scope, theater, query) {
                Ok(page) => page,
                Err(error) if source == 0 && error.code == "resource_discovery_unsupported" => {
                    *enabled = false;
                    continue;
                }
                Err(error) => return Err(error),
            };
            if remaining.is_empty() {
                remaining = config
                    .channels
                    .iter()
                    .zip(store.automation_daily(&config.channels)?)
                    .map(|(c, n)| remaining_slots(c, &n))
                    .collect();
            }
            let total = page.total;
            let page_size = page.page_size;
            let empty = page.items.is_empty();
            let metrics = page.discovery.map(|c| c.metrics).unwrap_or_default();
            let at = timestamp(&page.server_time)?;
            for video in page.page.items {
                if history.contains(&video.id) {
                    continue;
                }
                if let Some(existing) = candidates.get_mut(&video.id) {
                    if let Some(metric) = metrics.iter().find(|m| m.id == video.id) {
                        existing.metric = Some(metric.clone());
                    }
                    continue;
                }
                if candidates.len() >= MAX_CANDIDATES {
                    budget_reached = true;
                    break;
                }
                if let Some(reason) = super::selection::invalid_reason(&video) {
                    invalid_sources.insert(video.id.clone(), reason);
                }
                let metric = metrics.iter().find(|m| m.id == video.id).cloned();
                let incoming = Candidate {
                    recent_failure: recent.contains(&video.id),
                    video,
                    metric,
                };
                let mut eligible = false;
                for (index, (channel, policy)) in config.channels.iter().zip(&policies).enumerate()
                {
                    if remaining[index] == 0 {
                        continue;
                    }
                    if super::selection::eligible(&incoming, channel, at, Some(policy)) {
                        eligible = true;
                        matches[index] += usize::from(!incoming.recent_failure);
                        continue;
                    }
                    let mut unbounded = policy.clone();
                    unbounded.min_duration_seconds = None;
                    unbounded.max_duration_seconds = None;
                    let key = (channel.channel_id.clone(), incoming.video.id.clone());
                    if super::selection::eligible(&incoming, channel, at, Some(&unbounded))
                        && !policy.accepts_duration(incoming.video.duration_seconds)
                    {
                        duration_exclusions.insert(
                            key,
                            if incoming
                                .video
                                .duration_seconds
                                .is_none_or(|value| value == 0)
                            {
                                "时长未知"
                            } else {
                                "时长不符"
                            },
                        );
                    } else {
                        duration_exclusions.remove(&key);
                    }
                }
                if eligible {
                    candidates.insert(incoming.video.id.clone(), incoming);
                }
            }
            progress(pages, candidates.len())?;
            *enabled = !empty && u64::from(page_number) * u64::from(page_size) < total;
        }
        next_page = page_number + 1;
        if !active.contains(&true) {
            break;
        }
        if covered(
            &remaining,
            &matches,
            pipeline_version == Some(3),
            started.elapsed(),
        ) {
            // Finish a round so growth, newest and views all get a chance.
            if !expand_catalog || candidates.len() >= 500 || !remaining.iter().any(|&n| n > 0) {
                break;
            }
            expanding = true;
        }
        budget_reached |= page_number == PAGES_PER_SOURCE;
    }
    check()?;
    let at = store
        .resource_time()?
        .ok_or_else(|| invalid("未取得服务器时间，请重试。"))?;
    let usage = store.resource_usage_with_history(true)?;
    let duplicate_sources = usage
        .iter()
        .any(|u| u.theater == theater && u.duplicate_source);
    let mut used: BTreeSet<_> = usage
        .into_iter()
        .filter(|u| u.theater == theater)
        .map(|u| u.resource_id)
        .collect();
    let daily = store.automation_daily(&config.channels)?;
    let mut needed = Vec::new();
    let mut requested = 0;
    for (channel, counts) in config.channels.iter().zip(daily) {
        let left = remaining_slots(channel, &counts);
        requested += left;
        needed.push((
            channel.clone(),
            left,
            store.selection_cursor(
                &channel.channel_id,
                config.selection_for(channel).hot_percent,
            )?,
        ));
    }
    let seed = crate::publisher::new_id();
    let defaults = config.selection_defaults.clone().unwrap_or_default();
    let members = select(
        &candidates,
        &needed,
        &mut used,
        &seed,
        at,
        Some(&defaults),
        || stop.load(Ordering::SeqCst),
    )?;
    let replacements = if automatic {
        let extra: Vec<_> = needed
            .iter()
            .map(|(c, count, cursor)| {
                let count = if *count == 0 {
                    0
                } else if pipeline_version == Some(3) {
                    100usize.saturating_sub(*count)
                } else {
                    count.saturating_mul(2)
                };
                (c.clone(), count, *cursor)
            })
            .collect();
        select(
            &candidates,
            &extra,
            &mut used,
            &seed,
            at,
            Some(&defaults),
            || stop.load(Ordering::SeqCst),
        )?
    } else {
        Vec::new()
    };
    let mut warnings = Vec::new();
    let mut invalid_counts = BTreeMap::new();
    for reason in invalid_sources.values() {
        *invalid_counts.entry(*reason).or_insert(0usize) += 1;
    }
    for (reason, count) in invalid_counts {
        warnings.push(format!("{count}条资源未选入：{reason}。"));
    }
    for channel in &config.channels {
        for reason in ["时长未知", "时长不符"] {
            let count = duration_exclusions
                .iter()
                .filter(|((id, _), cause)| id == &channel.channel_id && **cause == reason)
                .count();
            if count > 0 {
                warnings.push(format!(
                    "{}：{reason}，选片时已跳过{count}条资源。",
                    channel.channel_name
                ));
            }
        }
    }
    if budget_reached && members.len() < requested.min(500) {
        warnings.push(format!(
            "已分批读取目录{pages}次，仍未凑齐本批目标。其余资源可在下一批继续筛选。"
        ));
    }
    if duplicate_sources {
        warnings.push("存在历史重复来源，已排除自动分配，请在原任务核对。".into());
    }
    let count = members.len();
    let deficit = requested.saturating_sub(count);
    let mut batch = AutomationBatch {
        theater,
        selection_config: Some(config.clone()),
        pipeline: automatic.then_some(AutomationPipeline {
            version: pipeline_version.unwrap_or(2),
            settings_fingerprint: super::pipeline_settings(store)?,
            replacements,
            attempts: Vec::new(),
            retries: BTreeMap::new(),
            retry_not_before: BTreeMap::new(),
            check_seconds: BTreeMap::new(),
        }),
        manual_retry: None,
        id: crate::publisher::new_id(),
        request_id: request.into(),
        revision: 1,
        digest: String::new(),
        state: AutomationState::Preview,
        created_at: at,
        expires_at: at + PREVIEW_TTL.as_secs_f64(),
        algorithm: 2,
        publication_version: Some(1),
        seed,
        scope: scope.into(),
        members,
        blocked_accounts: BTreeSet::new(),
        message: format!(
            "本轮剩余目标{requested}条，本批安排{count}条，缺额{deficit}条。清单仅包含当前可用且符合条件的资源。"
        ),
        requested,
        warnings,
    };
    batch.digest = digest(&batch)?;
    let eligible = candidates.len();
    candidates.retain(|id, _| !used.contains(id));
    let cursor = CatalogContinuation {
        recent,
        active,
        next_page,
        pages,
        elapsed: started.elapsed(),
        eligible,
        used,
        candidates,
        position: needed.first().map_or(0, |(_, _, cursor)| *cursor),
    };
    Ok((batch, cursor))
}

// Preparation only. Carry the three directory cursors and the original selection
// boundary across rounds. Never add to a batch after its confirmation digest.
pub(in crate::publisher) struct CatalogContinuation {
    pub recent: BTreeSet<String>,
    active: [bool; 3],
    next_page: u32,
    pages: usize,
    elapsed: Duration,
    eligible: usize,
    used: BTreeSet<String>,
    candidates: BTreeMap<String, Candidate>,
    position: u64,
}

impl CatalogContinuation {
    fn readable(&self, current: Duration) -> bool {
        self.active.contains(&true)
            && self.next_page <= PAGES_PER_SOURCE
            && self.eligible < MAX_CANDIDATES
            && self.elapsed + current < SCAN_LIMIT
    }

    pub(in crate::publisher) fn replenish(
        &mut self,
        batch: &mut AutomationBatch,
        stop: &AtomicBool,
        remaining: Duration,
        mut fetch: impl FnMut(
            ResourceQuery,
            usize,
            usize,
        ) -> Result<crate::publisher::resource_library::CatalogPage>,
    ) -> Result<()> {
        if self.candidates.is_empty() && !self.readable(Duration::ZERO) {
            return Ok(());
        }
        let config = batch
            .selection_config
            .as_ref()
            .ok_or_else(|| invalid("缺少本批选片规则。"))?;
        let [channel] = config.channels.as_slice() else {
            return Err(invalid("准备期间绑定频道已变化，请重新准备。"));
        };
        let policy = config.selection_for(channel);
        let pipeline = batch
            .pipeline
            .as_mut()
            .ok_or_else(|| invalid("缺少本批处理配置。"))?;
        let wanted = 100usize.saturating_sub(pipeline.replacements.len());
        // Count directory I/O separately from time spent reading source metadata.
        let started = Instant::now();
        let readable =
            |cursor: &Self| started.elapsed() < remaining && cursor.readable(started.elapsed());
        while self
            .candidates
            .values()
            .filter(|c| !c.recent_failure)
            .count()
            < wanted
            && readable(self)
        {
            for source in 0..self.active.len() {
                if !self.active[source] || !readable(self) {
                    continue;
                }
                if stop.load(Ordering::SeqCst) {
                    return Err(crate::publisher::media::cancelled());
                }
                let query = catalog_query(
                    source,
                    self.next_page,
                    policy.min_duration_seconds,
                    policy.max_duration_seconds,
                );
                self.pages += 1;
                let page = match fetch(query, self.pages, self.eligible) {
                    Ok(page) => page,
                    Err(error) if source == 0 && error.code == "resource_discovery_unsupported" => {
                        self.active[source] = false;
                        continue;
                    }
                    Err(error) => return Err(error),
                };
                self.active[source] = !page.items.is_empty()
                    && u64::from(self.next_page) * u64::from(page.page_size) < page.total;
                let metrics = page.discovery.map(|d| d.metrics).unwrap_or_default();
                for video in page.page.items {
                    if self.eligible >= MAX_CANDIDATES {
                        break;
                    }
                    if self.used.contains(&video.id) {
                        continue;
                    }
                    let metric = metrics.iter().find(|m| m.id == video.id).cloned();
                    if let Some(previous) = self.candidates.get_mut(&video.id) {
                        if metric.is_some() {
                            previous.metric = metric;
                        }
                        continue;
                    }
                    let candidate = Candidate {
                        recent_failure: self.recent.contains(&video.id),
                        video,
                        metric,
                    };
                    if selection::eligible(&candidate, channel, batch.created_at, Some(&policy)) {
                        self.eligible += 1;
                        self.candidates
                            .insert(candidate.video.id.clone(), candidate);
                    }
                }
            }
            self.next_page += 1;
        }
        self.elapsed += started.elapsed();
        let extra = select(
            &self.candidates,
            &[(channel.clone(), wanted, self.position)],
            &mut self.used,
            &batch.seed,
            batch.created_at,
            Some(&config.selection_defaults.clone().unwrap_or_default()),
            || stop.load(Ordering::SeqCst),
        )?;
        self.candidates.retain(|id, _| !self.used.contains(id));
        pipeline.replacements.extend(extra);
        Ok(())
    }
}

#[cfg(test)]
mod scan_tests {
    use super::*;
    #[test]
    fn optional_catalog_reads_have_a_separate_soft_limit() {
        assert!(can_expand(35, Duration::from_millis(14999)));
        assert!(!can_expand(36, Duration::ZERO));
        assert!(!can_expand(1, Duration::from_secs(15)));
        assert!(!covered(&[10], &[9], true, Duration::from_secs(15)));
    }

    #[test]
    fn stops_after_reserves_or_after_a_short_scan_when_targets_are_met() {
        assert!(covered(&[2, 0], &[100, 0], true, Duration::ZERO));
        assert!(!covered(&[2], &[99], true, Duration::ZERO));
        assert!(covered(&[2], &[2], true, Duration::from_secs(30)));
        assert!(!covered(&[2], &[1], true, Duration::from_secs(80)));
        assert!(!covered(&[2, 2], &[3, 3], true, Duration::from_secs(80)));
        assert!(covered(&[2, 2], &[4, 4], true, Duration::from_secs(80)));
        assert!(!covered(&[2, 2], &[500, 0], true, Duration::from_secs(80)));
    }
}
