//! Deterministic first-pass grouping for one creator's catalog.
//!
//! This module deliberately keeps weak clues as candidates. It never groups
//! works across creators, never treats collection position as an episode
//! number, and never turns an unknown ending into a completed drama.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

const COMPLETION_IDLE_MS: i64 = 15 * 24 * 60 * 60 * 1_000;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct WorkItem {
    pub creator_uid: String,
    pub work_id: String,
    pub title: String,
    #[serde(default)]
    pub suggest_words: Vec<String>,
    pub published_at_ms: i64,
    #[serde(default)]
    pub episode: Option<u32>,
    #[serde(default)]
    pub identity_conflict: bool,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct GroupedWork {
    pub work_id: String,
    pub episode: Option<u32>,
    pub published_at_ms: i64,
    pub title: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub enum Completion {
    Open,
    Complete,
    Unknown,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct DramaGroup {
    pub group_id: String,
    pub creator_uid: String,
    pub drama_key: String,
    pub weak_clue: bool,
    pub works: Vec<GroupedWork>,
    pub missing_episodes: Vec<u32>,
    pub completion: Completion,
    pub delivery_blocked: bool,
    pub version: String,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
pub struct GroupingResult {
    pub groups: Vec<DramaGroup>,
    pub unresolved_work_ids: Vec<String>,
    pub duplicate_work_ids: Vec<String>,
}

fn clean(text: &str) -> String {
    let mut out = String::new();
    let mut space = false;
    for c in text.chars().flat_map(char::to_lowercase) {
        if c.is_alphanumeric() || ('\u{4e00}'..='\u{9fff}').contains(&c) {
            out.push(c);
            space = false;
        } else if !space {
            out.push(' ');
            space = true;
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn episode_from_text(text: &str) -> Option<u32> {
    let chars: Vec<char> = text.chars().collect();
    for i in 0..chars.len() {
        let mut start = i;
        if chars[i] == '第' {
            start += 1;
            let mut j = start;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            if j > start && j < chars.len() && chars[j] == '集' {
                return chars[start..j].iter().collect::<String>().parse().ok();
            }
        }
        if chars[i].eq_ignore_ascii_case(&'e') {
            start += 1;
            let mut j = start;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            if j > start {
                return chars[start..j].iter().collect::<String>().parse().ok();
            }
        }
    }
    let lower = text.to_ascii_lowercase();
    for marker in ["episode ", "ep "] {
        if let Some(pos) = lower.find(marker) {
            let digits: String = lower[pos + marker.len()..]
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .collect();
            if !digits.is_empty() {
                return digits.parse().ok();
            }
        }
    }
    None
}

fn title_without_episode(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    for (i, c) in chars.iter().enumerate() {
        if *c == '第' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_ascii_digit() {
                j += 1;
            }
            if j > i + 1 && j < chars.len() && chars[j] == '集' {
                return chars[..i].iter().collect();
            }
        }
    }
    let lower = text.to_ascii_lowercase();
    for marker in ["episode ", "ep "] {
        if let Some(pos) = lower.find(marker) {
            return text[..pos].to_string();
        }
    }
    let chars: Vec<char> = text.chars().collect();
    for i in 0..chars.len() {
        if chars[i].eq_ignore_ascii_case(&'e')
            && i + 1 < chars.len()
            && chars[i + 1].is_ascii_digit()
        {
            return chars[..i].iter().collect();
        }
    }
    text.to_string()
}

fn drama_key(item: &WorkItem) -> Option<(String, bool)> {
    let suggestions = item
        .suggest_words
        .iter()
        .map(|s| clean(s))
        .filter(|s| !s.is_empty())
        .collect::<BTreeSet<_>>();
    if let Some(value) = suggestions.into_iter().next() {
        return Some((value, false));
    }
    let title = clean(&title_without_episode(&item.title));
    if title.is_empty() {
        return None;
    }
    let key = title
        .split_whitespace()
        .filter(|part| !part.chars().all(|c| c.is_ascii_digit()))
        .collect::<Vec<_>>()
        .join(" ");
    (!key.is_empty()).then_some((key, true))
}

fn version(group: &DramaGroup) -> String {
    let mut hasher = Sha256::new();
    hasher.update(group.creator_uid.as_bytes());
    hasher.update([0]);
    hasher.update(group.drama_key.as_bytes());
    for work in &group.works {
        hasher.update(work.work_id.as_bytes());
        hasher.update([0]);
        hasher.update(work.episode.unwrap_or(0).to_le_bytes());
        hasher.update(work.published_at_ms.to_le_bytes());
    }
    format!("v1-{:x}", hasher.finalize())
}

fn build_group(
    creator_uid: &str,
    key: String,
    weak: bool,
    mut works: Vec<WorkItem>,
    now_ms: i64,
) -> DramaGroup {
    works.sort_by_key(|w| {
        (
            w.episode.unwrap_or(u32::MAX),
            w.published_at_ms,
            w.work_id.clone(),
        )
    });
    let grouped = works
        .iter()
        .map(|w| GroupedWork {
            work_id: w.work_id.clone(),
            episode: w.episode.or_else(|| episode_from_text(&w.title)),
            published_at_ms: w.published_at_ms,
            title: w.title.clone(),
        })
        .collect::<Vec<_>>();
    let episodes = grouped
        .iter()
        .filter_map(|w| w.episode)
        .collect::<BTreeSet<_>>();
    let max_episode = episodes.iter().next_back().copied();
    let missing_episodes: Vec<u32> = max_episode
        .map(|max| (1..=max).filter(|n| !episodes.contains(n)).collect())
        .unwrap_or_default();
    let latest = grouped.iter().map(|w| w.published_at_ms).max();
    let completion = match (max_episode, latest) {
        (None, _) => Completion::Unknown,
        (Some(_), Some(_last)) if !missing_episodes.is_empty() => Completion::Open,
        (Some(_), Some(last)) if now_ms.saturating_sub(last) >= COMPLETION_IDLE_MS => {
            Completion::Complete
        }
        _ => Completion::Open,
    };
    let delivery_blocked =
        weak || !matches!(completion, Completion::Complete) || !missing_episodes.is_empty();
    let mut group = DramaGroup {
        group_id: format!("{}:{}", creator_uid, key),
        creator_uid: creator_uid.to_owned(),
        drama_key: key,
        weak_clue: weak,
        works: grouped,
        missing_episodes,
        completion,
        delivery_blocked,
        version: String::new(),
    };
    group.version = version(&group);
    group
}

/// Group a single creator's works. Invalid identity rows stay unresolved.
pub fn group_creator(items: &[WorkItem], now_ms: i64) -> GroupingResult {
    let mut dedup = BTreeMap::<String, WorkItem>::new();
    let mut duplicate_work_ids = Vec::new();
    let mut unresolved_work_ids = Vec::new();
    for item in items {
        if item.identity_conflict
            || item.creator_uid.is_empty()
            || item.work_id.is_empty()
            || drama_key(item).is_none()
        {
            unresolved_work_ids.push(item.work_id.clone());
            continue;
        }
        if let Some(previous) = dedup.insert(item.work_id.clone(), item.clone()) {
            duplicate_work_ids.push(item.work_id.clone());
            if previous.published_at_ms >= item.published_at_ms {
                dedup.insert(item.work_id.clone(), previous);
            }
        }
    }
    let mut groups = BTreeMap::<(String, String), (bool, Vec<WorkItem>)>::new();
    for item in dedup.into_values() {
        let Some((key, weak)) = drama_key(&item) else {
            continue;
        };
        let entry = groups
            .entry((item.creator_uid.clone(), key))
            .or_insert((weak, Vec::new()));
        entry.0 &= weak;
        entry.1.push(item);
    }
    let groups = groups
        .into_iter()
        .map(|((creator, key), (weak, works))| build_group(&creator, key, weak, works, now_ms))
        .collect();
    GroupingResult {
        groups,
        unresolved_work_ids,
        duplicate_work_ids,
    }
}

/// Return the fixed episode manifest accepted by production steps. A weak
/// title candidate, a missing episode, or an unknown ending cannot be handed
/// to download, synthesis, or publish tasks.
pub fn fixed_episode_manifest(group: &DramaGroup) -> Result<Vec<GroupedWork>, String> {
    if group.weak_clue || group.delivery_blocked || !group.missing_episodes.is_empty() {
        return Err("group_not_ready".into());
    }
    if !matches!(group.completion, Completion::Complete) {
        return Err("completion_unknown".into());
    }
    if group.works.iter().any(|work| work.episode.is_none()) {
        return Err("episode_unknown".into());
    }
    Ok(group.works.clone())
}

/// Convert one already validated catalog page into the grouping input. The page
/// keeps its original strings, while this adapter only adds the normalized time.
pub fn group_catalog_json(
    creator_uid: &str,
    items: &[Value],
    now_ms: i64,
) -> Result<GroupingResult, String> {
    let mut works = Vec::with_capacity(items.len());
    for item in items {
        let work_id = item.get("workId").and_then(Value::as_str).ok_or("workId")?;
        let title = item.get("title").and_then(Value::as_str).ok_or("title")?;
        let published_at = item
            .get("publishedAt")
            .and_then(Value::as_str)
            .ok_or("publishedAt")?;
        let published_at_ms = time::OffsetDateTime::parse(
            published_at,
            &time::format_description::well_known::Rfc3339,
        )
        .map_err(|_| "publishedAt")?
        .unix_timestamp_nanos()
        .checked_div(1_000_000)
        .and_then(|value| i64::try_from(value).ok())
        .ok_or("publishedAt")?;
        let suggest_words = item
            .get("suggestWords")
            .and_then(Value::as_array)
            .map(|words| {
                words
                    .iter()
                    .filter_map(Value::as_str)
                    .map(ToOwned::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        works.push(WorkItem {
            creator_uid: creator_uid.to_owned(),
            work_id: work_id.to_owned(),
            title: title.to_owned(),
            suggest_words,
            published_at_ms,
            episode: item
                .get("episode")
                .and_then(Value::as_u64)
                .map(|v| v as u32),
            identity_conflict: false,
        });
    }
    Ok(group_creator(&works, now_ms))
}

/// Merge a later batch. Existing work IDs are retained and only missing works are added.
pub fn merge_batch(existing: &[WorkItem], incoming: &[WorkItem], now_ms: i64) -> GroupingResult {
    let mut all = existing.to_vec();
    all.extend_from_slice(incoming);
    group_creator(&all, now_ms)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn work(id: &str, title: &str, episode: Option<u32>, at: i64) -> WorkItem {
        WorkItem {
            creator_uid: "creator-a".into(),
            work_id: id.into(),
            title: title.into(),
            suggest_words: vec![],
            published_at_ms: at,
            episode,
            identity_conflict: false,
        }
    }
    #[test]
    fn groups_only_one_creator_and_keeps_weak_clues_blocked() {
        let mut a = work("1", "黄土暗线 第1集", Some(1), 1);
        let mut b = work("2", "黄土暗线 第2集", Some(2), 2);
        b.suggest_words = vec!["黄土暗线".into()];
        a.suggest_words = vec!["黄土暗线".into()];
        let mut other = work("3", "黄土暗线 第3集", Some(3), 3);
        other.creator_uid = "creator-b".into();
        let result = group_creator(&[a, b, other], 3);
        assert_eq!(result.groups.len(), 2);
        assert!(result.groups.iter().all(|g| g.delivery_blocked));
    }
    #[test]
    fn distinguishes_missing_episode_from_unknown_ending_and_uses_fifteen_days() {
        let result = group_creator(
            &[
                work("1", "剧 第1集", Some(1), 0),
                work("3", "剧 第3集", Some(3), 0),
            ],
            COMPLETION_IDLE_MS,
        );
        assert_eq!(result.groups[0].missing_episodes, vec![2]);
        assert_eq!(result.groups[0].completion, Completion::Open);
        let mut first = work("1", "剧 第1集", Some(1), 0);
        let mut second = work("2", "剧 第2集", Some(2), 0);
        first.suggest_words = vec!["剧".into()];
        second.suggest_words = vec!["剧".into()];
        let complete = group_creator(&[first, second], COMPLETION_IDLE_MS);
        assert_eq!(complete.groups[0].completion, Completion::Complete);
        assert!(!complete.groups[0].delivery_blocked);
    }
    #[test]
    fn deduplicates_by_work_id_and_merges_only_new_batch_items() {
        let first = vec![work("1", "剧 第1集", Some(1), 1)];
        let second = vec![
            work("1", "剧 第1集旧版", Some(1), 0),
            work("2", "剧 第2集", Some(2), 2),
        ];
        let result = merge_batch(&first, &second, 2);
        assert_eq!(result.duplicate_work_ids, vec!["1"]);
        assert_eq!(result.groups[0].works.len(), 2);
        assert_eq!(result.groups[0].works[0].title, "剧 第1集");
    }
    #[test]
    fn catalog_json_preserves_recommendations_and_rfc3339_time() {
        let items = vec![serde_json::json!({
            "workId": "1",
            "title": "剧 第1集",
            "suggestWords": ["剧"],
            "publishedAt": "2026-01-01T00:00:00.000Z",
            "episode": 1
        })];
        let result = group_catalog_json("creator-a", &items, 1_300_000_000_000).unwrap();
        assert_eq!(result.groups.len(), 1);
        assert!(!result.groups[0].weak_clue);
        assert_eq!(result.groups[0].works[0].episode, Some(1));
    }

    #[test]
    fn unresolved_identity_is_not_grouped_or_delivered() {
        let mut item = work("bad", "剧 第1集", Some(1), 1);
        item.identity_conflict = true;
        let result = group_creator(&[item], 1);
        assert!(result.groups.is_empty());
        assert_eq!(result.unresolved_work_ids, vec!["bad"]);
    }
}
