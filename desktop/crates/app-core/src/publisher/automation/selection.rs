use super::*;
use crate::publisher::resource_library::{CatalogVideo, DiscoveryMetric};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct Candidate {
    pub recent_failure: bool,
    pub video: CatalogVideo,
    pub metric: Option<DiscoveryMetric>,
}

pub(super) fn eligible(
    candidate: &Candidate,
    channel: &AutomationChannel,
    at: f64,
    policy: Option<&SelectionPolicy>,
) -> bool {
    let video = &candidate.video;
    let valid_listing = policy.is_none()
        || timestamp(
            video
                .catalog_published_at
                .as_deref()
                .unwrap_or(&video.first_ingested_at),
        )
        .is_ok_and(|date| date <= at);
    channel
        .genre
        .as_ref()
        .is_none_or(|genre| genre == &video.genre)
        && timestamp(&video.published_at).is_ok_and(|date| {
            date <= at
                && if let Some(policy) = policy {
                    policy.hot_percent > 0 || at - date <= 7.0 * 86400.0
                } else {
                    at - date <= 30.0 * 86400.0
                }
        })
        && valid_listing
        && policy.is_none_or(|policy| policy.accepts_duration(video.duration_seconds))
        && invalid_reason(video).is_none()
}

fn growth(candidate: &Candidate) -> Option<(u128, u128)> {
    let metric = candidate.metric.as_ref()?;
    let amount = metric.growth.as_ref()?.parse::<u128>().ok()?;
    let span = timestamp(metric.observed_to.as_ref()?).ok()?
        - timestamp(metric.observed_from.as_ref()?).ok()?;
    (amount > 0 && (86400.0..=604800.0).contains(&span)).then_some((amount, span as u128))
}

fn views(candidate: &Candidate) -> Option<u128> {
    candidate.video.view_count.as_deref()?.parse().ok()
}

// Only exact upstream tombstones count. A curated title may mask a withdrawn
// source, while language and ordinary plot words say nothing about access.
pub(in crate::publisher) fn withdrawn(video: &CatalogVideo) -> bool {
    let title = video.title.trim();
    title.eq_ignore_ascii_case("[Private video]") || title.eq_ignore_ascii_case("[Deleted video]")
}

pub(super) fn invalid_reason(video: &CatalogVideo) -> Option<&'static str> {
    if withdrawn(video) {
        return Some("来源已删除或设为私密");
    }
    let title = video
        .curated_title
        .as_deref()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or(&video.title)
        .trim();
    if title.is_empty() {
        Some("剧名缺失")
    } else if video.thumbnail.as_deref().is_none_or(|v| v.is_empty()) {
        Some("缺少可用海报")
    } else {
        None
    }
}
pub(in crate::publisher) fn freeze(video: &CatalogVideo) -> Option<ResourceSnapshot> {
    if invalid_reason(video).is_some() {
        return None;
    }
    Some(ResourceSnapshot {
        theater: Default::default(),
        id: video.id.clone(),
        url: video.url.clone(),
        title: video
            .curated_title
            .as_deref()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or(&video.title)
            .trim()
            .to_string(),
        description: clean_description(&video.description),
        thumbnail: video.thumbnail.clone()?,
        published_at: video.published_at.clone(),
        fetched_at: video.fetched_at.clone(),
    })
}

// Remove only YouTube links. Keep unrelated text, punctuation and line breaks.
pub(super) fn clean_description(value: &str) -> String {
    let pattern = r#"(?i)(?:https?://|//|www\.)[^\s<>"'()\[\],;，。；！？、（）【】《》“”‘’]+|(?:[a-z\d-]+\.)*(?:youtube\.com|youtu\.be|youtube-nocookie\.com)[^\s<>"'()\[\],;，。；！？、（）【】《》“”‘’]*"#;
    static LINKS: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let expression =
        LINKS.get_or_init(|| regex::Regex::new(pattern).expect("static resource link pattern"));
    expression
        .replace_all(value, |captures: &regex::Captures<'_>| {
            let found = captures.get(0).expect("whole match");
            let word = found.as_str();
            let protocol = word.to_ascii_lowercase().starts_with("http://")
                || word.to_ascii_lowercase().starts_with("https://")
                || word.starts_with("//");
            let blocked = value[..found.start()].chars().next_back().is_some_and(|c| {
                c.is_ascii_alphanumeric()
                    || "_.@/\\-".contains(c)
                    || (!word.to_ascii_lowercase().starts_with("www.") && "?=&%".contains(c))
            });
            if !protocol && blocked {
                return word.to_string();
            }
            let candidate = word.trim_end_matches(['.', ',', ';', '!', ':']);
            let address = if candidate.starts_with("//") {
                format!("https:{candidate}")
            } else if protocol {
                candidate.to_string()
            } else {
                format!("https://{candidate}")
            };
            let youtube = url::Url::parse(&address)
                .ok()
                .and_then(|u| u.host_str().map(str::to_owned))
                .is_some_and(|host| {
                    ["youtube.com", "youtu.be", "youtube-nocookie.com"]
                        .iter()
                        .any(|domain| host == *domain || host.ends_with(&format!(".{domain}")))
                });
            if youtube {
                word[candidate.len()..].to_string()
            } else {
                word.to_string()
            }
        })
        .into_owned()
}

pub(super) fn select(
    candidates: &BTreeMap<String, Candidate>,
    channels: &[(AutomationChannel, usize, u64)],
    used: &mut BTreeSet<String>,
    seed: &str,
    at: f64,
    defaults: Option<&SelectionPolicy>,
    cancelled: impl Fn() -> bool,
) -> Result<Vec<AutomationMember>> {
    let prepared: BTreeMap<_, _> = candidates
        .values()
        .filter_map(|c| freeze(&c.video).map(|v| (v.id.clone(), v)))
        .collect();
    let mut chosen: Vec<Vec<AutomationMember>> = channels.iter().map(|_| Vec::new()).collect();
    // A channel's eligibility and sort keys are fixed for this call. Only
    // membership of the used set and the draw position change between slots.
    let mut rankings: Vec<[Option<Vec<&Candidate>>; 2]> = vec![[None, None]; channels.len()];
    let mut total = 0;
    loop {
        if cancelled() {
            return Err(crate::publisher::media::cancelled());
        }
        let mut added = false;
        for (index, (channel, wanted, cursor)) in channels.iter().enumerate() {
            if chosen[index].len() >= *wanted || total >= 500 {
                continue;
            }
            let position = cursor % 100 + chosen[index].len() as u64;
            let policy = channel.selection_override.as_ref().or(defaults);
            let hot = policy.map_or(position % 5 != 1 && position % 5 != 3, |policy| {
                policy.hot_at(position)
            });
            let ranking = rankings[index][usize::from(hot)].get_or_insert_with(|| {
                let mut pool: Vec<_> = candidates
                    .values()
                    .filter(|candidate| {
                        prepared.contains_key(&candidate.video.id)
                            && eligible(candidate, channel, at, policy)
                    })
                    .collect();
                pool.sort_by(|a, b| {
                    let ranking = if hot {
                        match (growth(a), growth(b)) {
                            (Some((ga, sa)), Some((gb, sb))) => (gb * sa).cmp(&(ga * sb)),
                            (Some(_), None) => std::cmp::Ordering::Less,
                            (None, Some(_)) => std::cmp::Ordering::Greater,
                            _ => views(b).cmp(&views(a)),
                        }
                    } else {
                        b.video.published_at.cmp(&a.video.published_at)
                    };
                    ranking
                        .then_with(|| views(b).cmp(&views(a)))
                        .then_with(|| b.video.published_at.cmp(&a.video.published_at))
                        .then_with(|| a.video.id.cmp(&b.video.id))
                });
                pool
            });
            let mut pool: Vec<_> = ranking
                .iter()
                .copied()
                .filter(|candidate| !used.contains(&candidate.video.id))
                .collect();
            if !hot {
                let fresh: Vec<_> = pool
                    .iter()
                    .copied()
                    .filter(|candidate| {
                        timestamp(&candidate.video.published_at)
                            .is_ok_and(|date| at - date <= 7.0 * 86400.0)
                    })
                    .collect();
                if !fresh.is_empty() || policy.is_some_and(|policy| policy.hot_percent == 0) {
                    pool = fresh;
                }
            }
            // A previous failure is a tie-breaker for availability only. Stay in the
            // eligible lane and recheck old failures when there is no alternative.
            if pool.iter().any(|candidate| !candidate.recent_failure) {
                pool.retain(|candidate| !candidate.recent_failure);
            }
            let picked = pool
                .iter()
                .enumerate()
                .map(|(rank, candidate)| {
                    let id = &candidate.video.id;
                    let bytes =
                        Sha256::digest(format!("{seed}|{}|{total}|{id}", channel.channel_id));
                    let mut first = [0; 8];
                    first.copy_from_slice(&bytes[..8]);
                    let uniform =
                        (u64::from_be_bytes(first) as f64 + 1.0) / (u64::MAX as f64 + 2.0);
                    (-uniform.ln() * (rank + 1) as f64, candidate)
                })
                .min_by(|(a, _), (b, _)| a.total_cmp(b))
                .map(|(_, candidate)| *candidate);
            if let Some(candidate) = picked {
                let Some(mut resource) = prepared.get(&candidate.video.id).cloned() else {
                    continue;
                };
                used.insert(resource.id.clone());
                let fresh =
                    timestamp(&resource.published_at).is_ok_and(|date| at - date <= 7.0 * 86400.0);
                let reason = if !hot && fresh {
                    "近7天原始发布 · 新片探索"
                } else if hot && growth(candidate).is_some() {
                    "真实观察日均增长 · 热度候选"
                } else if hot && views(candidate).is_some() {
                    "累计播放量参考 · 增长数据积累中"
                } else if hot {
                    "播放统计未知 · 按原始发布时间排序"
                } else {
                    "新片候选不足 · 热度补足"
                };
                let reason = if policy.is_some() {
                    let listing = if candidate.video.catalog_published_at.is_some() {
                        "已上架"
                    } else {
                        "上架时间未知，按首次入库核对"
                    };
                    let history = if fresh { "" } else { "历史剧 · " };
                    format!("{listing} · {history}{reason}")
                } else {
                    reason.to_string()
                };
                resource.theater = channel.theater;
                chosen[index].push(AutomationMember {
                    upload_recovery: None,
                    selection: policy.map(|policy| SelectionEvidence {
                        version: 1,
                        policy: policy.clone(),
                        inherited: channel.selection_override.is_none(),
                        phase: (position % 100) as u8,
                        duration_seconds: candidate.video.duration_seconds,
                        catalog_published_at: candidate.video.catalog_published_at.clone(),
                        first_ingested_at: Some(candidate.video.first_ingested_at.clone()),
                        source_lane: if !hot && fresh { "fresh" } else { "hot" }.into(),
                    }),
                    id: crate::publisher::new_id(),
                    target: channel.clone(),
                    resource,
                    lane: if hot { "hot" } else { "fresh" }.into(),
                    reason,
                    job_id: None,
                    state: MemberState::Pending,
                    message: String::new(),
                    cursor_advanced: false,
                    job_fingerprint: None,
                    publication: None,
                    publication_genre: Some(candidate.video.genre.clone()),
                    publication_confirmed: false,
                });
                total += 1;
                added = true;
            }
        }
        if !added || total >= 500 {
            break;
        }
    }
    Ok(chosen.into_iter().flatten().collect())
}
