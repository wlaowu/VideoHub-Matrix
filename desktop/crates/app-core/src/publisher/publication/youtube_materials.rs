use super::{
    CleanupReport, CleanupResult, CoverBadge, CoverBadgePolicy, DescriptionState, MaterialMode,
    PublicationContent, PublicationDraft, PublicationProfile, ResourceTextPolicy, Result, invalid,
    normalize_tags, validate_content, youtube_templates,
};
use crate::publisher::{SourceMetadata, Theater};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::HashMap, sync::OnceLock};
mod adaptive;
mod brand;
mod editorial;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum Track {
    MaleCounterattack,
    FemaleRomance,
    AncientIntrigue,
    FantasyAnimation,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(in crate::publisher) struct Materials {
    track: Track,
    title: String,
    plot_summary: String,
    hashtags: Vec<String>,
    keywords: Vec<String>,
    cover_badge: CoverBadge,
    cover_headline: String,
    cover_scene_prompt: String,
    #[serde(default)]
    visual_style: Value,
    #[serde(default)]
    layout: Value,
}

pub(in crate::publisher) fn traditional(text: &str) -> String {
    static CHARACTERS: OnceLock<HashMap<char, char>> = OnceLock::new();
    // OpenCC 1.1.9 STCharacters.txt, first choices, with 後/復/發 for drama copy.
    let map = CHARACTERS.get_or_init(|| {
        include_str!("youtube/traditional.txt")
            .trim()
            .chars()
            .collect::<Vec<_>>()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| (pair[0], pair[1]))
            .collect()
    });
    let mut previous = None;
    text.chars()
        .map(|c| {
            let result = match (previous, c) {
                // Royal titles already use 后 in Traditional Chinese.
                (Some('太' | '皇' | '王' | '帝'), '后') => c,
                _ => map.get(&c).copied().unwrap_or(c),
            };
            previous = Some(c);
            result
        })
        .collect()
}

pub(in crate::publisher) fn default_prefix(theater: Theater) -> &'static str {
    if theater.is_zh() {
        "【全集搶先看】"
    } else {
        "[FULL MOVIE]"
    }
}

pub(in crate::publisher) fn profile(
    theater: Theater,
    prefix: Option<String>,
    cover_badge_policy: Option<CoverBadgePolicy>,
) -> PublicationProfile {
    PublicationProfile {
        title_prefix: prefix.map(|s| if theater.is_zh() { traditional(&s) } else { s }),
        cover_badge_policy,
        material_mode: Some(MaterialMode::AiRegenerate),
        text_policy: Some(ResourceTextPolicy::MaterialModesV1),
        append_template: Some(false),
        ai_title: true,
        ai_intro: true,
        ..PublicationProfile::default()
    }
}

pub(in crate::publisher) const V2_TEXT_VERSION: u32 = 10;
pub(in crate::publisher) const V3_TEXT_VERSION: u32 = 11;
pub(in crate::publisher) const V4_TEXT_VERSION: u32 = 12;
pub(in crate::publisher) const V5_TEXT_VERSION: u32 = 13;
pub(in crate::publisher) const V6_TEXT_VERSION: u32 = 14;
pub(in crate::publisher) const V7_TEXT_VERSION: u32 = 15;
pub(in crate::publisher) const PROMPT_VERSION: u32 = 16;
pub(in crate::publisher) const COVER_VERSION: u32 = 8;
const LEGACY_ZONE: &str = "5. TOP-LEFT SAFE ZONE: Keep the top-left 16% corner completely clean background lighting/atmosphere with NO text, NO badge, and NO main character face, reserved for a post-production corner badge.";
const VENDOR_EXAMPLES: &str = include_str!("youtube/legacy-v5/vendor-examples.txt");
const V7_VENDORS: &str = include_str!("youtube/legacy-v7/vendor-examples.txt");
const CURRENT_VENDORS: &str = include_str!("youtube/vendor-examples.txt");
const BADGE_SAFE_ZONE: &str = "5. TOP-LEFT SAFE ZONE: Reserve the top-left 23% width by 26% height of the original canvas for atmospheric background lighting only. NO faces, facial features, lettering or badges. A corner graphic is added in post-production.";
const NATURAL_CORNER: &str = "Compose naturally across the entire frame.";

pub(in crate::publisher) fn text_payload(
    draft: &PublicationDraft,
    model: &str,
    version: u32,
) -> Result<Value> {
    let input = &draft.input;
    let source = super::cleanup::source(input)?;
    let legacy = version == V2_TEXT_VERSION;
    let mut instructions = match (version, input.theater.is_zh()) {
        (V2_TEXT_VERSION, true) => include_str!("youtube/legacy-v2/prompt-zh.txt"),
        (V2_TEXT_VERSION, false) => include_str!("youtube/legacy-v2/prompt-en.txt"),
        (V3_TEXT_VERSION, true) => include_str!("youtube/legacy-v3/prompt-zh.txt"),
        (V4_TEXT_VERSION, true) => include_str!("youtube/legacy-v4/prompt-zh.txt"),
        (V4_TEXT_VERSION, false) => include_str!("youtube/legacy-v4/prompt-en.txt"),
        (V5_TEXT_VERSION, true) => include_str!("youtube/legacy-v5/prompt-zh.txt"),
        (V5_TEXT_VERSION, false) => include_str!("youtube/legacy-v5/prompt-en.txt"),
        (V6_TEXT_VERSION, true) => include_str!("youtube/legacy-v6/prompt-zh.txt"),
        (V6_TEXT_VERSION, false) => include_str!("youtube/legacy-v6/prompt-en.txt"),
        (V7_TEXT_VERSION, true) => include_str!("youtube/legacy-v7/prompt-zh.txt"),
        (V7_TEXT_VERSION, false) => include_str!("youtube/legacy-v7/prompt-en.txt"),
        (PROMPT_VERSION, true) => include_str!("youtube/prompt-zh.txt"),
        (V3_TEXT_VERSION, false) => include_str!("youtube/legacy-v3/prompt-en.txt"),
        (PROMPT_VERSION, false) => include_str!("youtube/prompt-en.txt"),
        _ => return Err(invalid("当前版本无法读取该文案请求，请更新客户端。")),
    }
    .replace(
        "{vendor_examples}",
        if version == PROMPT_VERSION {
            CURRENT_VENDORS.trim()
        } else if version == V7_TEXT_VERSION {
            V7_VENDORS.trim()
        } else if version == V6_TEXT_VERSION {
            include_str!("youtube/legacy-v6/vendor-examples.txt").trim()
        } else {
            VENDOR_EXAMPLES.trim()
        },
    );
    if (V4_TEXT_VERSION..=V5_TEXT_VERSION).contains(&version)
        && draft.profile.cover_badge_policy != Some(CoverBadgePolicy::None)
    {
        instructions.push('\n');
        instructions.push_str(if version == V4_TEXT_VERSION {
            BADGE_SAFE_ZONE
        } else {
            adaptive::ZONE
        });
    }
    let mut input_data = json!({
        "sourceTitle": source.title,
        "sourceDescription": source.description,
        "genreHint": input.genre,
        "targetChannelName": input.channel_name,
        "theater": input.theater,
    });
    let badges = if legacy {
        json!(["HOT", "TOP_1", "FULL", "NEW"])
    } else {
        input_data["coverBadgePolicy"] =
            json!(draft.profile.cover_badge_policy.unwrap_or_default());
        json!(CoverBadge::for_theater(input.theater))
    };
    if version >= V6_TEXT_VERSION {
        instructions = adaptive::instructions(draft, &instructions, version >= V7_TEXT_VERSION);
    } else if let Some(prefix) = &draft.profile.title_prefix {
        let limit = 98usize.saturating_sub(prefix.chars().count());
        if input.theater.is_zh() {
            instructions.push_str(&format!(
                "系統會自行加上頻道前綴。標題正文上限為 {limit} 字。"
            ));
        } else {
            instructions.push_str(&format!(
                "The application adds a fixed prefix. The title body limit is {limit} characters."
            ));
        }
    }
    let mut payload = json!({
        "model": model, "store": false, "max_output_tokens": 8000,
        "instructions": instructions,
        "input": serde_json::to_string(&input_data)?,
        "text": { "format": {
            "type": "json_schema", "name": if legacy { "youtube_materials_v2" } else { "youtube_materials_v3" }, "strict": true,
            "schema": {
                "type": "object", "additionalProperties": false,
                "required": ["track", "title", "plot_summary", "hashtags", "keywords",
                    "cover_badge", "cover_headline", "cover_scene_prompt"],
                "properties": {
                    "track": {"type": "string", "enum": ["male_counterattack", "female_romance",
                        "ancient_intrigue", "fantasy_animation"]},
                    "title": {"type": "string"},
                    "plot_summary": {"type": "string"},
                    "hashtags": {"type": "array", "items": {"type": "string"}},
                    "keywords": {"type": "array", "items": {"type": "string"}},
                    "cover_badge": {"type": "string", "enum": badges},
                    "cover_headline": {"type": "string"},
                    "cover_scene_prompt": {"type": "string"},
                }
            }
        }}
    });
    if version >= V5_TEXT_VERSION {
        let format = &mut payload["text"]["format"];
        format["name"] = json!("youtube_materials_v4");
        adaptive::extend_schema(&mut format["schema"]);
    }
    Ok(payload)
}

fn han(c: char) -> bool {
    matches!(c, '\u{3400}'..='\u{9fff}' | '\u{20000}'..='\u{323af}')
}

fn english(text: &str) -> bool {
    text.chars()
        .all(|c| c.is_ascii() || ('\u{00c0}'..='\u{024f}').contains(&c) || "’‘“”–—…".contains(c))
}

fn headline(theater: Theater, text: &str) -> Result<String> {
    let value = if theater.is_zh() {
        traditional(text)
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
    } else {
        text.split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_ascii_uppercase()
    };
    let valid = if theater.is_zh() {
        (3..=7).contains(&value.chars().count()) && value.chars().all(han)
    } else {
        (2..=5).contains(&value.split_whitespace().count())
            && value.bytes().all(|c| c == b' ' || c.is_ascii_uppercase())
    };
    if !valid {
        return Err(invalid("生成的封面标题不符合当前剧场的语言或长度要求。"));
    }
    Ok(value)
}

// Apply the tighter length budget only to newly generated text. Previously
// accepted headlines can still accompany a new cover without a second text POST.
fn new_headline(theater: Theater, raw: &str) -> Result<String> {
    let clean = if theater.is_zh() {
        raw.chars()
            .filter(|c| !c.is_whitespace())
            .collect::<String>()
            .trim_matches(['！', '!', '？', '?', '：', ':', '·', '「', '」', '《', '》'])
            .to_owned()
    } else {
        raw.trim()
            .trim_matches(['!', '?', '！', '？'])
            .replace(['’', '‘', '\''], "")
            .replace(['-', '–', '—'], " ")
    };
    let value = headline(theater, &clean)?;
    let valid = if theater.is_zh() {
        value.chars().count() <= 6
    } else {
        value.len() <= 18 && value.split_whitespace().count() <= 4
    };
    if !valid || brand::has_blocked_promo(&value) {
        return Err(invalid("封面压字过长或含来源标识，请核对文案。"));
    }
    Ok(value)
}

fn title_hook<'a>(value: &'a str, prefix: Option<&str>) -> &'a str {
    let mut hook = value.trim();
    for label in ["MULTISUB", "FULL MOVIE", "FULL DRAMA", "COMPLETE SERIES"] {
        if hook
            .get(..label.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(label))
        {
            hook = hook[label.len()..]
                .trim_start_matches(|c: char| c.is_whitespace() || ":|·—-".contains(c));
        }
    }
    if let Some(prefix) = prefix {
        while let Some(rest) = hook.strip_prefix(prefix)
            && (prefix.ends_with(['】', ']'])
                || rest.is_empty()
                || rest.starts_with(char::is_whitespace))
        {
            hook = rest.trim_start();
        }
    }
    while let Some((open, close)) = [('【', '】'), ('[', ']')]
        .into_iter()
        .find(|(open, _)| hook.starts_with(*open))
    {
        let Some((_, rest)) = hook.trim_start_matches(open).split_once(close) else {
            break;
        };
        if rest.trim().is_empty() {
            break;
        }
        hook = rest.trim_start();
    }
    hook
}

fn title(theater: Theater, value: &str, prefix: Option<&str>) -> String {
    let hook = title_hook(value, prefix)
        .trim_matches(['"', '“', '”', '《', '》', '「', '」'])
        .replace(['《', '》', '【', '】', '[', ']', '「', '」'], "");
    if hook.trim().is_empty() {
        return String::new();
    }
    let joined = match prefix {
        Some(prefix) if theater.is_zh() && prefix.ends_with('】') => {
            format!("{prefix}{}", hook.trim())
        }
        Some(prefix) => format!("{prefix} {}", hook.trim()),
        None => hook.trim().to_owned(),
    };
    if joined.chars().count() > 100 {
        format!(
            "{}…",
            joined.chars().take(99).collect::<String>().trim_end()
        )
    } else {
        joined
    }
}

pub(in crate::publisher) fn edited_title(draft: &PublicationDraft, value: &str) -> Result<String> {
    let prefix = draft.profile.title_prefix.as_deref();
    let normalized = draft.input.theater.is_zh().then(|| traditional(value));
    let value = normalized.as_deref().unwrap_or(value);
    let mut title = super::title_prefix::compose(value, prefix)?;
    if let Some(prefix) = prefix.filter(|p| draft.input.theater.is_zh() && p.ends_with('】')) {
        title.remove(prefix.len());
    }
    if title.chars().count() > 100 {
        return Err(invalid("标题含频道前缀最多 100 字，请精简标题。"));
    }
    Ok(title)
}

fn canonical_title(value: &str) -> String {
    let folded = traditional(value);
    let mut normalized: String = folded
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect();
    while let Some(tail) = [
        "completeepisodes",
        "fullepisodes",
        "fullepisode",
        "fulldrama",
        "fullmovie",
        "完整版",
        "全集完結",
        "全集連載",
        "完結全集",
        "全集",
        "完結",
    ]
    .into_iter()
    .find(|tail| normalized.ends_with(tail))
    {
        normalized.truncate(normalized.len() - tail.len());
    }
    normalized
}

fn repeats_source(source: &str, hook: &str, headline: &str) -> bool {
    let source = canonical_title(source);
    let valid = source.chars().filter(|c| han(*c)).count() >= 3
        || source.bytes().filter(u8::is_ascii_alphabetic).count() >= 6;
    valid
        && [hook, headline]
            .iter()
            .any(|value| canonical_title(value) == source)
}

pub(in crate::publisher) fn effective_badge(draft: &PublicationDraft) -> Option<CoverBadge> {
    if draft.profile.cover_badge_policy == Some(CoverBadgePolicy::None) {
        None
    } else {
        draft.cover_badge.or(Some(CoverBadge::Hot))
    }
}

fn add_default_topics(tags: &mut Vec<String>, theater: Theater) {
    let defaults = if theater.is_zh() {
        ["短劇", "爽劇", "逆襲"]
    } else {
        ["ShortDrama", "MiniDrama", "DramaSeries"]
    };
    for tag in defaults {
        if tags.len() >= 3 {
            break;
        }
        if !tags.iter().any(|known| known.eq_ignore_ascii_case(tag)) {
            tags.push(tag.into());
        }
    }
}

impl Materials {
    pub(in crate::publisher) fn apply(
        mut self,
        draft: &PublicationDraft,
        version: u32,
    ) -> Result<CleanupResult> {
        let input = &draft.input;
        let source = super::cleanup::source(input)?;
        let legacy = version == V2_TEXT_VERSION;
        let normalize = |value: &str| {
            if input.theater.is_zh() {
                traditional(value.trim())
            } else {
                value.trim().to_owned()
            }
        };
        if version >= V7_TEXT_VERSION {
            editorial::prepare(
                &mut self,
                source,
                input.theater,
                draft.profile.cover_badge_policy.unwrap_or_default(),
                version,
            )?;
        }
        let words = match version {
            V7_TEXT_VERSION | PROMPT_VERSION => Some(editorial::headline(
                input.theater,
                &self.cover_headline,
                source,
            )?),
            V6_TEXT_VERSION => Some(adaptive::validated_headline(
                input.theater,
                &self.cover_headline,
                source,
            )?),
            V5_TEXT_VERSION => {
                let words = adaptive::headline(input.theater, &self.cover_headline)?;
                let year: String = words.chars().filter(char::is_ascii_digit).collect();
                if !year.is_empty()
                    && ![&source.title, &source.description]
                        .into_iter()
                        .flatten()
                        .any(|s| s.split(|c: char| !c.is_ascii_digit()).any(|n| n == year))
                {
                    return Err(invalid("封面年份缺少来源依据，请核对原片资料。"));
                }
                Some(words)
            }
            V4_TEXT_VERSION => Some(new_headline(input.theater, &self.cover_headline)?),
            _ => None,
        };
        let title_body = normalize(&self.title);
        let plot = normalize(&self.plot_summary);
        let lower = plot.to_ascii_lowercase();
        let external = if input.channel_name.starts_with('@') {
            plot.replace(&input.channel_name, "")
        } else {
            plot.clone()
        };
        if plot.is_empty()
            || external.contains('@')
            || plot.contains(['#', '＃', '<', '>'])
            || [
                "http://",
                "https://",
                "welcome to",
                "copyright notice",
                "protection of minors",
                "歡迎來到",
                "點擊訂閱",
                "版權聲明",
            ]
            .iter()
            .any(|word| lower.contains(word))
        {
            return Err(invalid("生成的剧情简介仍含来源推广或无有效剧情。"));
        }
        let prefix = draft.profile.title_prefix.as_deref().map(normalize);
        if !legacy {
            if [
                &title_body,
                &plot,
                &self.cover_headline,
                &self.cover_scene_prompt,
            ]
            .iter()
            .any(|value| brand::has_blocked_promo(value))
            {
                return Err(invalid(
                    "生成文案或海报创意含来源平台标识或引流信息，请手动编辑或明确重新生成。",
                ));
            }
            if repeats_source(
                source.title.as_deref().unwrap_or_default(),
                title_hook(&title_body, prefix.as_deref()),
                words.as_deref().unwrap_or(&self.cover_headline),
            ) {
                return Err(invalid(
                    "生成标题或封面文案复用了原剧名，请手动编辑或明确重新生成。",
                ));
            }
        }
        let title = title(input.theater, &title_body, prefix.as_deref());
        let keep_tag = |s: &str| {
            if version < V6_TEXT_VERSION {
                return true;
            }
            let s = s.trim().trim_start_matches(['#', '＃']);
            if input.theater.is_zh() {
                s.chars().any(han) || matches!(s, "AI" | "CEO" | "VIP")
            } else {
                english(s) && s.chars().any(char::is_alphabetic)
            }
        };
        let mut hashtags = normalize_tags(
            &self
                .hashtags
                .iter()
                .filter(|tag| (legacy || !brand::has_blocked_promo(tag)) && keep_tag(tag))
                .map(|tag| normalize(tag))
                .filter(|tag| {
                    if version < V6_TEXT_VERSION {
                        return true;
                    }
                    let t = tag.trim_start_matches(['#', '＃']);
                    (1..=80).contains(&t.chars().count())
                        && t.chars().all(|c| c.is_alphanumeric() || c == '_')
                })
                .collect::<Vec<_>>(),
        )?;
        hashtags.truncate(8);
        if legacy && (hashtags.len() < 6 || !(10..=15).contains(&self.keywords.len())) {
            return Err(invalid("生成的话题标签或搜索词数量不符合要求。"));
        }
        if !legacy {
            add_default_topics(&mut hashtags, input.theater);
        }
        let keywords = self
            .keywords
            .iter()
            .filter(|keyword| (legacy || !brand::has_blocked_promo(keyword)) && keep_tag(keyword))
            .take(15)
            .map(|s| normalize(s).replace(['<', '>', ',', '，'], " "))
            .collect::<Vec<_>>();
        let valid_text = if input.theater.is_zh() {
            title_body.chars().any(han)
                && plot.chars().any(han)
                && hashtags
                    .iter()
                    .chain(&keywords)
                    .all(|s| s.chars().any(han) || matches!(s.as_str(), "AI" | "CEO" | "VIP"))
        } else {
            [&title_body, &plot]
                .into_iter()
                .chain(&hashtags)
                .chain(&keywords)
                .all(|s| english(s) && s.chars().any(char::is_alphabetic))
        };
        if !valid_text
            || self.cover_scene_prompt.trim().is_empty()
            || !english(&self.cover_scene_prompt)
            || self.cover_scene_prompt.len() > 4000
        {
            return Err(invalid("生成素材不符合当前剧场的语言要求。"));
        }
        let keywords = SourceMetadata {
            source_id: source.source_id.clone(),
            title: None,
            description: None,
            thumbnail: None,
            tags: Some(keywords),
            channel: None,
            channel_url: None,
            identity: None,
            fetched_at: 0.0,
        }
        .keyword_plan(&input.channel_id, "")?
        .kept;
        let (welcome, question, seo) = youtube_templates::template(input.theater, self.track);
        let welcome = if version >= V6_TEXT_VERSION {
            youtube_templates::with_question(welcome, input.theater, question)
        } else {
            welcome.to_owned()
        };
        let channel = input.channel_name.replace(['<', '>'], "");
        let welcome = welcome.replace("{channel_name}", &channel).replace(
            "{channel_url}",
            &format!("https://www.youtube.com/channel/{}", input.channel_id),
        );
        let hashtag_bytes = 1 + hashtags.iter().map(|tag| tag.len() + 2).sum::<usize>();
        let budget = 4900usize.saturating_sub(hashtag_bytes);
        let plot_budget = 2600.min(budget.saturating_sub(welcome.len() + 2));
        let plot = if plot.len() > plot_budget {
            let end = plot.floor_char_boundary(plot_budget.saturating_sub("…".len()));
            let end = plot[..end]
                .rfind(['。', '！', '？', '.', '!', '?'])
                .map_or(end, |i| {
                    i + plot[i..].chars().next().map_or(0, char::len_utf8)
                });
            format!("{}…", plot[..end].trim_end())
        } else {
            plot
        };
        let mut body = format!("{plot}\n\n{welcome}");
        youtube_templates::append_seo(&mut body, seo, budget);
        let content = PublicationContent {
            title,
            body,
            hashtags,
            keywords,
        };
        validate_content(&content)?;
        let badge = match draft.profile.cover_badge_policy.unwrap_or_default() {
            CoverBadgePolicy::None => None,
            CoverBadgePolicy::Auto
                if legacy || CoverBadge::for_theater(input.theater).contains(&self.cover_badge) =>
            {
                Some(self.cover_badge)
            }
            CoverBadgePolicy::Auto => return Err(invalid("模型返回的封面角标不适用于当前剧场。")),
            policy => policy.fixed(),
        };
        let mut words = match words {
            Some(cleaned) => cleaned,
            None => headline(input.theater, &self.cover_headline)?,
        };
        let cover_prompt = if legacy {
            self.cover_scene_prompt
        } else {
            let brief = if version >= V6_TEXT_VERSION {
                adaptive::freeze_modern(&self, &mut words, &input.source_id, version)
            } else if version == V5_TEXT_VERSION {
                adaptive::freeze(&self, &words, &input.source_id)
            } else {
                self.cover_scene_prompt.trim().to_owned()
            };
            let framing = match (badge, version) {
                (None, _) => NATURAL_CORNER,
                (_, V3_TEXT_VERSION) => LEGACY_ZONE,
                (_, V4_TEXT_VERSION) => BADGE_SAFE_ZONE,
                (_, V6_TEXT_VERSION | V7_TEXT_VERSION | PROMPT_VERSION) => adaptive::V6_ZONE,
                _ => adaptive::ZONE,
            };
            format!("{brief}\n{framing}")
        };
        Ok(CleanupResult {
            content,
            report: CleanupReport {
                version: Some(3),
                needs_review: false,
                findings: Vec::new(),
            },
            cover_badge: badge,
            overlay_text: Some(words),
            cover_prompt: Some(cover_prompt),
            description_state: Some(DescriptionState::Generated),
        })
    }
}

fn cover_template(
    theater: Theater,
    scene: &str,
    words: &str,
    badge: bool,
    with_reference: bool,
    version: u32,
) -> Result<String> {
    let template = match (version, theater.is_zh()) {
        (4, true) => include_str!("youtube/legacy-v4/cover-zh.txt"),
        (4, false) => include_str!("youtube/legacy-v4/cover-en.txt"),
        (0..=3, true) => include_str!("youtube/legacy-v3/cover-zh.txt"),
        (0..=3, false) => include_str!("youtube/legacy-v3/cover-en.txt"),
        _ => return Err(invalid("当前版本无法读取该封面请求，请更新客户端。")),
    };
    let zone = if badge {
        let rule = if version == 4 {
            BADGE_SAFE_ZONE
        } else {
            LEGACY_ZONE
        };
        format!("\n{rule}")
    } else {
        String::new()
    };
    let template = if with_reference {
        std::borrow::Cow::Borrowed(template)
    } else {
        std::borrow::Cow::Owned(template
            .replace("STRICT ANTI-WATERMARK & VENDOR LOGO ERASURE", "STRICT CLEAN POSTER & ANTI-BRAND RULES")
            .replace(
                "Recreate the actors' facial likeness, expressions, hairstyles, wardrobe material and visual medium from the reference image.",
                "Invent original actors, expressive faces, hairstyles, wardrobe and a visual medium guided by the scene brief.",
            )
            .replace(
                "Erase and reconstruct clean clothing, skin or background over every platform, studio or app logo, watermark, ribbon or badge across the entire image, including badges covering chests or collars.",
                "Draw clean clothing, skin and backgrounds from scratch. Include no platform, studio or app logo, watermark, ribbon or badge anywhere, including on chests or collars.",
            )
            .replace(
                "Remove all original title lettering, bottom dialogue subtitles,",
                "Do not draw source title lettering, bottom dialogue subtitles,",
            ))
    };
    Ok(template
        .replace("{vendor_examples}", VENDOR_EXAMPLES.trim())
        .replace("{headline}", words)
        .replace("{top_left_zone_rule}", &zone)
        .replace("{scene_prompt}", &serde_json::to_string(scene)?))
}

pub(in crate::publisher) fn frozen_layout(draft: &PublicationDraft) -> &str {
    draft
        .cover_prompt
        .as_deref()
        .and_then(scene_framing)
        .and_then(|(s, _)| s.lines().last())
        .and_then(|line| {
            line.strip_prefix("Poster V8: ")
                .or_else(|| line.strip_prefix("Poster V7: "))
                .or_else(|| line.strip_prefix("Poster V6: "))
                .or_else(|| line.strip_prefix("Poster V5: "))
        })
        .and_then(|v| v.split_once(' '))
        .map_or("auto", |(_, layout)| layout)
}

fn scene_framing(scene: &str) -> Option<(&str, bool)> {
    let (brief, rule) = scene.rsplit_once('\n')?;
    let badge = match rule {
        BADGE_SAFE_ZONE | LEGACY_ZONE | adaptive::ZONE | adaptive::V6_ZONE => true,
        NATURAL_CORNER => false,
        _ => return None,
    };
    Some((brief, badge))
}

pub(in crate::publisher) fn text_only_cover_prompt(scene: &str, words: &str) -> Option<String> {
    let (scene, badge) = scene_framing(scene)?;
    let theater = if words.chars().any(han) {
        Theater::Zh
    } else {
        Theater::En
    };
    if let Some(version) = adaptive::poster_version(scene) {
        return adaptive::modern_prompt(theater, badge, scene, words, false, "", version).ok();
    }
    if adaptive::is_frozen(scene) {
        return adaptive::prompt(theater, badge, scene, words, false, "").ok();
    }
    cover_template(theater, scene, words, badge, false, 3).ok()
}

pub(in crate::publisher) fn cover_prompt_with_mode(
    draft: &PublicationDraft,
    with_reference: bool,
    version: u32,
    size: &str,
) -> Result<String> {
    let scene = draft.cover_prompt.as_deref().unwrap_or_default();
    let framed_scene = scene_framing(scene);
    let words = draft
        .overlay_text
        .as_deref()
        .ok_or_else(|| invalid("请先生成新版文案，取得封面压字。"))?;
    if (6..=COVER_VERSION).contains(&version) {
        return adaptive::modern_prompt(
            draft.input.theater,
            effective_badge(draft).is_some(),
            framed_scene.map_or(scene, |(brief, _)| brief),
            words,
            with_reference,
            size,
            version,
        );
    }
    if version == 5 {
        return adaptive::prompt(
            draft.input.theater,
            effective_badge(draft).is_some(),
            framed_scene.map_or(scene, |(brief, _)| brief),
            words,
            with_reference,
            size,
        );
    }
    let theater = draft.input.theater;
    let words = headline(theater, words)?;
    // Existing paid image requests must keep their original fingerprint on explicit retry.
    if version <= 2
        && with_reference
        && framed_scene.is_none()
        && draft.profile.cover_badge_policy.is_none()
        && draft.cover_request.as_ref().is_some_and(|r| {
            matches!(
                r.state,
                crate::publisher::RequestState::Pending | crate::publisher::RequestState::Received
            )
        })
    {
        let template = if theater.is_zh() {
            include_str!("youtube/legacy-v2/cover-zh.txt")
        } else {
            include_str!("youtube/legacy-v2/cover-en.txt")
        };
        return Ok(template
            .replace("{cover_headline}", &words)
            .replace("{cover_scene_prompt_json}", &serde_json::to_string(scene)?));
    }
    cover_template(
        theater,
        framed_scene.map_or(scene, |(brief, _)| brief),
        &words,
        effective_badge(draft).is_some(),
        with_reference,
        version,
    )
}

#[cfg(test)]
mod tests {
    mod editorial_tests;
    mod upgrade;
    use super::*;
    use crate::publisher::publication::{PublicationInput, PublicationState, render};

    fn draft(theater: Theater) -> PublicationDraft {
        let boilerplate = "Welcome to @lovemusedramaofficial. Content Notice: fictional scenes. Protection of Minors. Copyright Notice. Subscribe at https://example.test.";
        let source = SourceMetadata {
            source_id: "ABCDEFGHIJK".into(),
            title: Some("Short drama".into()),
            description: Some(boilerplate.into()),
            thumbnail: None,
            tags: None,
            channel: None,
            channel_url: None,
            identity: None,
            fetched_at: 1.0,
        };
        PublicationDraft {
            id: "draft".into(),
            revision: 1,
            fingerprint: "fingerprint".into(),
            profile_revision: 0,
            profile: profile(theater, Some(default_prefix(theater).into()), None),
            input: PublicationInput {
                theater,
                automation_policy: Some(1),
                material_mode: Some(MaterialMode::AiRegenerate),
                text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                source_keywords_approval: None,
                source_mode: None,
                source_metadata: Some(source),
                source_id: "ABCDEFGHIJK".into(),
                title: "Short drama".into(),
                facts: boilerplate.into(),
                genre: None,
                channel_id: "UC1234567890123456789012".into(),
                channel_name: "Silver Harbor".into(),
            },
            state: PublicationState::Pending,
            content: PublicationContent {
                title: String::new(),
                body: String::new(),
                keywords: vec![],
                hashtags: vec![],
            },
            message: String::new(),
            cover_badge: None,
            overlay_text: None,
            cover_path: None,
            poster_reference: None,
            cover_request: None,
            cover_prompt: None,
            description_state: None,
            cleanup: None,
            cleanup_reviewed: None,
        }
    }

    #[test]
    fn traditional_copy_composes_four_layers_and_reserves_upload_budgets() {
        let draft = draft(Theater::Zh);
        let payload = text_payload(&draft, "test", PROMPT_VERSION).unwrap();
        assert_eq!(payload["text"]["format"]["name"], "youtube_materials_v4");
        assert_eq!(payload["text"]["format"]["strict"], true);
        let input: Value = serde_json::from_str(payload["input"].as_str().unwrap()).unwrap();
        assert!(
            input["sourceDescription"]
                .as_str()
                .unwrap()
                .contains("Copyright Notice")
        );
        let copy = Materials {
            visual_style: Value::Null,
            layout: Value::Null,
            track: Track::FemaleRomance,
            title: format!(
                "【全集抢先看】【精選】《{}》",
                "总裁归来揭穿真相".repeat(20)
            ),
            plot_summary: "闪婚后她才发现假千金抢走了自己的婚约。总裁回归，旧案迎来惊天反转。"
                .repeat(120),
            hashtags: [
                "#闪婚",
                "契约婚姻",
                "真假千金",
                "闪婚",
                "豪门恩怨",
                "剧情反转",
                "隐藏身份",
            ]
            .map(str::to_owned)
            .to_vec(),
            keywords: (1..=15)
                .map(|i| format!("{i}{}<豪门>", "短剧".repeat(42)))
                .collect(),
            cover_badge: CoverBadge::Hot,
            cover_headline: "闪婚总裁".into(),
            cover_scene_prompt: "An emotional confrontation beside a doorway".into(),
        };
        let result = copy.apply(&draft, PROMPT_VERSION).unwrap();
        assert!(result.content.title.starts_with("【全集搶先看】總裁歸來"));
        assert!(!result.content.title.contains(['《', '》', '抢']));
        assert_eq!(result.content.title.chars().count(), 100);
        assert_eq!(result.overlay_text.as_deref(), Some("閃婚總裁"));
        assert_eq!(result.cover_badge, Some(CoverBadge::Hot));
        assert_eq!(result.content.hashtags.len(), 6);
        assert!(!result.content.body.contains("#閃婚"));
        let rendered = render(&result.content);
        assert!(rendered.contains("歡迎來到 Silver Harbor"));
        assert!(rendered.contains("劇中哪一個瞬間最讓你心動或意難平？"));
        assert!(!rendered.contains("你心中最霸氣的爽劇名場面是哪一幕"));
        assert!(rendered.contains("精選高能爆款好劇，每日誠意更新！"));
        assert!(rendered.contains("Contract Marriage") && rendered.contains("豪門總裁"));
        assert!(!rendered.contains("lovemusedramaofficial"));
        assert_eq!(rendered.matches("#閃婚").count(), 1);
        assert!(rendered.len() <= 4900);
        crate::publisher::source_metadata::validate_keywords(
            &result.content.keywords,
            "https://youtube.com/watch?v=ABCDEFGHIJK",
        )
        .unwrap();
        assert!(!result.content.keywords.is_empty() && result.content.keywords.len() < 15);
        assert!(!result.report.needs_review);
        assert_eq!(traditional("皇后过后选剧"), "皇后過後選劇");
        assert_eq!(
            title(Theater::En, "Newly Married Rivals", Some("New")),
            "New Newly Married Rivals"
        );
    }

    #[test]
    fn english_movie_prefix_presets_survive_generation_and_manual_edits() {
        let mut draft = draft(Theater::En);
        for prefix in ["»FULL MOVIE« 💤", "»FULL MOVIE« 🏍", "»FULL MOVIE« 💍"] {
            draft.profile.title_prefix = Some(prefix.into());
            let generated = title(Theater::En, "[FULL MOVIE] One Final Chance", Some(prefix));
            assert_eq!(generated, format!("{prefix} One Final Chance"));
            assert_eq!(title(Theater::En, &generated, Some(prefix)), generated);
            assert_eq!(edited_title(&draft, &generated).unwrap(), generated);
            let long = title(Theater::En, &"A".repeat(120), Some(prefix));
            assert!(long.starts_with(prefix) && long.ends_with('…'));
            assert_eq!(long.chars().count(), 100);
            assert!(edited_title(&draft, &"A".repeat(100)).is_err());
        }
    }

    #[test]
    fn english_copy_and_poster_preserve_native_words_and_reject_source_boilerplate() {
        let mut draft = draft(Theater::En);
        let data = json!({
            "track": "ancient_intrigue",
            "title": "[FULL MOVIE] [FULL MOVIE] She Exposes the Plot Before the Coronation",
            "plot_summary": "The palace guard turns against her. A secret letter puts the heir in danger. Only one witness can change the verdict.",
            "hashtags": ["SecretLetter", "PalaceIntrigue", "FalseHeir", "Betrayal", "NewWitness", "Revenge"],
            "keywords": ["palace betrayal", "cold prince", "ancient romance", "period drama", "short drama",
                "betrayed heiress", "royal mystery", "royal court", "full episode", "empress returns"],
            "cover_badge": "TOP_1", "cover_headline": "secret heir", "cover_scene_prompt": "Two rivals at the royal court"
        });
        let copy: Materials = serde_json::from_value(data.clone()).unwrap();
        let result = copy.apply(&draft, PROMPT_VERSION).unwrap();
        assert_eq!(
            result.content.title,
            "[FULL MOVIE] She Exposes the Plot Before the Coronation"
        );
        assert!(
            result
                .content
                .body
                .contains("Which brilliant palace counterattack caught you completely off guard?")
        );
        assert!(!result.content.body.chars().any(han));
        draft.cover_prompt = result.cover_prompt;
        draft.overlay_text = result.overlay_text;
        let prompt = cover_prompt_with_mode(&draft, true, COVER_VERSION, "1536x1024").unwrap();
        assert!(prompt.contains("secret heir") && prompt.contains("24% width by 27% height"));
        assert!(!prompt.contains("{headline}"));
        let mut bad = data;
        bad["plot_summary"] = json!("Welcome to @old. Copyright Notice.");
        assert!(
            serde_json::from_value::<Materials>(bad)
                .unwrap()
                .apply(&draft, PROMPT_VERSION)
                .is_err()
        );
    }

    fn sample() -> Value {
        json!({
            "track":"female_romance", "title":"她循著一封舊信揭開整座府邸的秘密",
            "plot_summary":"她重返家鄉後發現了一封舊信。", "hashtags":["#短劇"],
            "keywords":["商戰故事"], "cover_badge":"HOT", "cover_headline":"舊信藏真相",
            "cover_scene_prompt":"She discovers a letter under cold moonlight."
        })
    }

    #[test]
    fn plain_covers_use_the_frozen_theater_and_reference_payloads_keep_their_hash() {
        let scene = "Original characters under cool moonlight.";
        for (theater, words, badge_policy, template) in [
            (
                Theater::Zh,
                "舊信藏真相",
                CoverBadgePolicy::OngoingZh,
                include_str!("youtube/legacy-v3/cover-zh.txt"),
            ),
            (
                Theater::En,
                "HIDDEN LETTER",
                CoverBadgePolicy::FullEp,
                include_str!("youtube/legacy-v3/cover-en.txt"),
            ),
        ] {
            let mut draft = draft(theater);
            // Historical briefs have no embedded badge line.
            draft.cover_prompt = Some(scene.into());
            draft.overlay_text = Some(words.into());
            for policy in [badge_policy, CoverBadgePolicy::None] {
                draft.profile.cover_badge_policy = Some(policy);
                let badge = policy != CoverBadgePolicy::None;
                let plain = cover_prompt_with_mode(&draft, false, 3, "1536x1024").unwrap();
                assert!(plain.contains("Invent original actors"));
                assert!(plain.contains("DramaBox") && plain.contains("ReelShort"));
                assert!(plain.contains(words) && plain.contains(scene));
                assert_eq!(plain.contains("TOP-LEFT SAFE ZONE"), badge);
                assert!(!plain.contains("reference image"));
                let zone = if badge {
                    format!("\n{LEGACY_ZONE}")
                } else {
                    String::new()
                };
                let original = template
                    .replace("{vendor_examples}", VENDOR_EXAMPLES.trim())
                    .replace("{headline}", words)
                    .replace("{top_left_zone_rule}", &zone)
                    .replace("{scene_prompt}", &serde_json::to_string(scene).unwrap());
                let actual = cover_prompt_with_mode(&draft, true, 3, "1536x1024").unwrap();
                assert_eq!(actual.as_bytes(), original.as_bytes());
                let fingerprint = |prompt| {
                    let payload = json!({"model":"poster","prompt":prompt,"size":"2048x1152","quality":"high","n":1});
                    let mut identity = format!(
                        "https://models.example.test/v1{}",
                        crate::legacy_json::python_json(&payload, false),
                    )
                    .into_bytes();
                    identity.extend_from_slice(b"same-source-reference");
                    crate::publisher::compatibility::digest(&identity)
                };
                assert_eq!(fingerprint(actual), fingerprint(original));
            }
        }
    }

    #[test]
    fn badge_policy_controls_schema_decoding_and_both_image_protocols() {
        let mut zh = draft(Theater::Zh);
        let mut en = draft(Theater::En);
        for (draft, expected) in [
            (
                &zh,
                json!([
                    "HOT",
                    "VIRAL_ZH",
                    "ONGOING_ZH",
                    "COMPLETE_ZH",
                    "TOP_1",
                    "NEW_ZH"
                ]),
            ),
            (&en, json!(["HOT", "FULL", "FULL_EP", "TOP_1", "NEW"])),
        ] {
            let schema = text_payload(draft, "model", PROMPT_VERSION).unwrap();
            assert_eq!(
                schema["text"]["format"]["schema"]["properties"]["cover_badge"]["enum"],
                expected
            );
            assert!(
                schema["instructions"]
                    .as_str()
                    .unwrap()
                    .contains("ReelsLink")
            );
        }
        assert_eq!(
            text_payload(&zh, "model", V2_TEXT_VERSION).unwrap()["text"]["format"]["name"],
            "youtube_materials_v2"
        );
        for (policy, expected) in [
            (CoverBadgePolicy::Auto, Some(CoverBadge::Hot)),
            (CoverBadgePolicy::ViralZh, Some(CoverBadge::ViralZh)),
            (CoverBadgePolicy::OngoingZh, Some(CoverBadge::OngoingZh)),
            (CoverBadgePolicy::None, None),
        ] {
            zh.profile.cover_badge_policy = Some(policy);
            let generated = serde_json::from_value::<Materials>(sample())
                .unwrap()
                .apply(&zh, PROMPT_VERSION)
                .unwrap();
            assert_eq!(generated.cover_badge, expected);
            zh.cover_badge = generated.cover_badge;
            zh.cover_prompt = generated.cover_prompt;
            zh.overlay_text = generated.overlay_text;
            let brief = zh.cover_prompt.as_deref().unwrap();
            let words = zh.overlay_text.as_deref().unwrap();
            for prompt in [
                cover_prompt_with_mode(&zh, true, COVER_VERSION, "1536x1024").unwrap(),
                text_only_cover_prompt(brief, words).unwrap(),
                cover_prompt_with_mode(&zh, false, COVER_VERSION, "1536x1024").unwrap(),
            ] {
                assert_eq!(prompt.contains("TOP-LEFT SAFE ZONE"), expected.is_some());
                for brand in [
                    "DramaBox",
                    "ReelShort",
                    "red [R] square",
                    "EXCLUSIVE",
                    "Kuaikan",
                    "Bilibili",
                    "Webtoon",
                ] {
                    assert!(
                        prompt.contains(brand),
                        "missing erasure instruction for {brand}"
                    );
                }
                assert!(prompt.contains("Never draw any badge yourself."));
            }
        }
        en.profile.cover_badge_policy = Some(CoverBadgePolicy::FullEp);
        let en_result = serde_json::from_value::<Materials>(json!({
            "track": "female_romance", "title": "She Finds Who Hid the Letter",
            "plot_summary": "She returns home looking for a witness.",
            "hashtags": [], "keywords": [], "cover_badge": "HOT",
            "cover_headline": "HIDDEN LETTER", "cover_scene_prompt": "A doorway lit by moonlight."
        }))
        .unwrap()
        .apply(&en, PROMPT_VERSION)
        .unwrap();
        assert_eq!(en_result.cover_badge, Some(CoverBadge::FullEp));
        assert!(en_result.content.body.contains(
            "Welcome to Silver Harbor 💕 Your daily destination for curated binge-worthy mini-dramas!"
        ));
    }

    #[test]
    fn vendor_tags_are_filtered_and_vendor_copy_or_repeated_titles_are_rejected() {
        let mut draft = draft(Theater::Zh);
        let mut data = sample();
        data["hashtags"] = json!(["#DramaBox", "#ReelShort", "#红果短剧", "#快看漫画", "懸疑"]);
        data["keywords"] = json!([
            "REELS-LINK",
            "https://promo.test",
            "ＳｈｏｒｔＭａｘ",
            "密室故事"
        ]);
        let result = serde_json::from_value::<Materials>(data)
            .unwrap()
            .apply(&draft, PROMPT_VERSION)
            .unwrap();
        assert_eq!(result.content.hashtags, ["懸疑", "短劇", "爽劇"]);
        assert_eq!(result.content.keywords, ["密室故事"]);
        for (key, text) in [
            ("title", "她遇見了 DramaBox 的總裁"),
            ("plot_summary", "她收到 ReelShort 發來的信。"),
            ("cover_headline", "reelslink"),
            ("plot_summary", "她發現門上印著 bit.ly/letter。"),
        ] {
            let mut data = sample();
            data[key] = json!(text);
            assert!(
                serde_json::from_value::<Materials>(data)
                    .unwrap()
                    .apply(&draft, PROMPT_VERSION)
                    .is_err()
            );
        }
        draft.input.source_metadata.as_mut().unwrap().title = Some("雪夜谜案全集 🔥".into());
        for field in ["title", "cover_headline"] {
            let mut data = sample();
            data[field] = json!("《雪夜謎案》");
            let error = serde_json::from_value::<Materials>(data)
                .unwrap()
                .apply(&draft, PROMPT_VERSION)
                .unwrap_err();
            assert!(error.message.contains("原剧名"));
        }
        assert!(repeats_source(
            "The Hidden Letter — Full Episodes 🔥",
            "THE HIDDEN LETTER",
            "A NEW CLUE"
        ));
        assert!(!brand::has_blocked_promo(
            "An exclusive interview about an original good short story"
        ));
    }
    #[test]
    fn poster_upgrade_frozen_request_bytes() {
        use crate::{legacy_json::python_json, publisher::compatibility::digest};
        for (theater, words) in [(Theater::En, "HE FELL HARD"), (Theater::Zh, "舊信藏真相")] {
            let mut d = draft(theater);
            d.overlay_text = Some(words.into());
            d.cover_prompt = Some("Two rivals at dawn.".into());
            let mut hashes = Vec::new();
            for v in [10, 11, 12] {
                hashes.push(digest(
                    python_json(&text_payload(&d, "test", v).unwrap(), false).as_bytes(),
                ));
            }
            for version in [3, 4] {
                for reference in [true, false] {
                    let prompt =
                        cover_prompt_with_mode(&d, reference, version, "1536x1024").unwrap();
                    let payload = json!({"model":"gpt-image","prompt":prompt,"size":"1536x1024","quality":if version == 4 {"high"} else {"auto"},"n":1,"response_format":"b64_json"});
                    let mut identity = format!(
                        "https://models.example.test/v1{}",
                        python_json(&payload, false)
                    )
                    .into_bytes();
                    if reference {
                        identity.extend_from_slice(b"same-source-reference");
                    }
                    hashes.push(digest(&identity));
                }
            }
            assert_eq!(
                hashes,
                if theater.is_zh() {
                    [
                        "02de5214ee17543289b87faaf2c49a4fde2cb9a915f2dc694ae1d4cd1b9939e8",
                        "76fed61094d949e79ab06f90881c3f7e619bc02fe75f503edd2d51b3329321cc",
                        "dabfb0e6fe016b51c054f937e32d3e9d8df572a324a96c6d6329a113bbcae8f3",
                        "f54f3ce46218a819aba8cb2958f5d9c8383d91dda4537973ffd1d78d4e377d9b",
                        "9dff40018de6f1f5581c8230d32014d5f3fa89951f94992a3003c80e28db6a02",
                        "253e6909cde651200596cf5c49465d19d6c2dda118b6c8312ab74e4c3b01229b",
                        "2b3d73a6b6289c8ddbb428ed93e0a9a9e8321b8094afaf036ba058ca745c33a6",
                    ]
                } else {
                    [
                        "8f602bd5bf89e931418dcff0c723f475f924217c6f8c7f6e8a2a0f314bec9f2c",
                        "cfedde9e8144aba44c9df6faec6df7bb55c6e3ea8dcbd86fdeec01e8e788354f",
                        "ca7be80a7fcd9743e4ecf30da08494566156a9d5b50da6dc48d81ae2c15b019d",
                        "9d672b33f0bb7d491bd3865d57a67aa734f95507c63010d5b41cdb600af6b7f2",
                        "29c9f0d93270417bcaffc79adb77be8e9188011a0be62d438c5c49ff099b1dd6",
                        "23ba91309506019ec8760d73857920668efbdd73bf1a729dcaa4b80ef6f8b6a8",
                        "616e1b8fbecce670b58d771c49fec8534c59e77722b74b0d9808d80ad0b52aec",
                    ]
                }
            );
        }
        assert_eq!(V5_TEXT_VERSION, 13);
        assert_eq!(V6_TEXT_VERSION, 14);
        assert_eq!(V7_TEXT_VERSION, 15);
        assert_eq!(PROMPT_VERSION, 16);
        assert_eq!(COVER_VERSION, 8);
    }

    #[test]
    fn poster_upgrade_language_and_crop_rules_are_versioned() {
        assert_eq!(
            new_headline(Theater::En, " ?He—fell hard! ").unwrap(),
            "HE FELL HARD"
        );
        assert_eq!(
            new_headline(Theater::En, "She’s–gone").unwrap(),
            "SHES GONE"
        );
        assert_eq!(
            new_headline(Theater::En, "SECRET BILLIONAIRE")
                .unwrap()
                .len(),
            18
        );
        assert_eq!(
            new_headline(Theater::Zh, "「闪 婚 总 裁！」").unwrap(),
            "閃婚總裁"
        );
        for words in ["ONE", "A B C D E", "SECRET BILLIONAIRES", "MY 2 KING"] {
            assert!(new_headline(Theater::En, words).is_err());
        }
        assert!(headline(Theater::En, "A B C D E").is_ok());
        assert!(headline(Theater::Zh, "前妻悔斷了肝腸").is_ok());
        assert!(new_headline(Theater::Zh, "前妻悔斷了肝腸").is_err());
        for theater in [Theater::En, Theater::Zh] {
            let mut d = draft(theater);
            d.overlay_text = Some(
                if theater.is_zh() {
                    "舊信藏真相"
                } else {
                    "HE FELL HARD"
                }
                .into(),
            );
            d.cover_prompt = Some(format!("Meeting at dawn.\n{LEGACY_ZONE}"));
            for reference in [true, false] {
                let prompt = cover_prompt_with_mode(&d, reference, 4, "1536x1024").unwrap();
                for clause in [
                    "STRICT 16:9 CROP BLEED ZONE",
                    "54%",
                    "80%",
                    "8%",
                    "92%",
                    "23% width by 26% height",
                    "3D",
                    "DramaBox",
                ] {
                    assert!(prompt.contains(clause), "{clause}");
                }
                assert_eq!(prompt.contains("reference image"), reference);
                assert!(!prompt.contains("top-left 16%"));
                assert!(prompt.contains(if theater.is_zh() {
                    "ONE horizontal line"
                } else {
                    "NEVER three"
                }));
            }
        }
    }

    #[test]
    fn v13_drama_direction_survives_both_image_modes() {
        let mut d = draft(Theater::Zh);
        let mut data = sample();
        data["visual_style"] = json!("comeback");
        data["layout"] = json!("lower");
        data["cover_headline"] = json!("昨日被嫌窮\n今日買下整棟樓");
        let gen_result = serde_json::from_value::<Materials>(data)
            .unwrap()
            .apply(&d, V5_TEXT_VERSION)
            .unwrap();
        d.cover_prompt = gen_result.cover_prompt;
        d.overlay_text = gen_result.overlay_text;
        for reference in [true, false] {
            let prompt = cover_prompt_with_mode(&d, reference, 5, "1536x1024").unwrap();
            for expected in [
                "昨日被嫌窮",
                "今日買下整棟樓",
                "scarlet",
                "TOP-LEFT SAFE ZONE",
                "bottom-right",
                "rows 80 through 943",
            ] {
                assert!(prompt.contains(expected), "{expected}");
            }
            assert_eq!(prompt.contains("reference image"), reference);
            assert!(!prompt.contains("ONE horizontal line"));
        }
    }

    #[test]
    fn v13_english_type_and_chinese_years_remain_factual() {
        for raw in [
            "My Ex Is The CEO",
            "The Alpha’s Bride",
            "SHE OWNS IT ALL",
            "His Other Wife",
            "Married a Billionaire",
            "She's My Ex-Wife",
        ] {
            let text = adaptive::headline(Theater::En, raw).unwrap();
            assert_eq!(text.replace('\n', " "), raw);
            assert!(text.lines().count() <= 2);
            assert_eq!(adaptive::headline(Theater::En, &text).unwrap(), text);
        }
        for raw in [
            "One Groom, Two Brides",
            "One Groom / Two Brides",
            "One Groom—Two Brides",
            "One Groom?\nTwo Brides!",
        ] {
            assert_eq!(
                adaptive::headline(Theater::En, raw).unwrap(),
                "One Groom\nTwo Brides"
            );
        }
        for raw in [
            "The--Boss Returns",
            "The Boss-",
            "Just One Two Three Four Five",
            "An Unbelievably Long Title",
            "Reel-Short Returns",
        ] {
            assert!(adaptive::headline(Theater::En, raw).is_err(), "{raw}");
        }
        for raw in [
            "昨日被嫌窮，今日買下整棟樓",
            "昨日被嫌窮今日買下整棟樓",
            "小小萌寶助攻父母重逢",
        ] {
            let text = adaptive::headline(Theater::Zh, raw).unwrap();
            assert_eq!(text.lines().count(), 2);
            assert!(text.lines().all(|line| line.chars().count() <= 7));
            assert_eq!(text.replace('\n', ""), raw.replace('，', ""));
        }
        for raw in [
            "劇名",
            "重回19年83",
            "重回19830",
            "一二三四五六七八九十百千萬",
            "紅果歸來",
        ] {
            assert!(adaptive::headline(Theater::Zh, raw).is_err(), "{raw}");
        }
        let mut d = draft(Theater::Zh);
        let mut data = sample();
        data["cover_headline"] = json!("重回1983");
        data["visual_style"] = json!("period");
        let apply = |d: &PublicationDraft| {
            serde_json::from_value::<Materials>(data.clone())
                .unwrap()
                .apply(d, V5_TEXT_VERSION)
        };
        assert!(apply(&d).is_err());
        d.input.source_metadata.as_mut().unwrap().description = Some("她在1983年再次遇見他".into());
        assert_eq!(apply(&d).unwrap().overlay_text.as_deref(), Some("重回1983"));
    }

    #[test]
    fn v13_all_styles_are_distinct_safe_and_stable() {
        use std::collections::HashSet;
        let mut d = draft(Theater::Zh);
        let payload = text_payload(&d, "test", V5_TEXT_VERSION).unwrap();
        let schema = &payload["text"]["format"]["schema"];
        let choices = schema["properties"]["visual_style"]["enum"]
            .as_array()
            .unwrap();
        assert_eq!(choices.len(), 12);
        assert_eq!(schema["required"].as_array().unwrap().len(), 10);
        assert_eq!(
            schema["properties"]["track"]["enum"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
        let mut prompts = HashSet::new();
        for choice in choices {
            let mut data = sample();
            data["visual_style"] = choice.clone();
            data["layout"] = json!("auto");
            let result = serde_json::from_value::<Materials>(data)
                .unwrap()
                .apply(&d, V5_TEXT_VERSION)
                .unwrap();
            d.cover_prompt = result.cover_prompt;
            d.overlay_text = result.overlay_text;
            let render = || cover_prompt_with_mode(&d, false, 5, "1920x1080").unwrap();
            let prompt = render();
            assert_eq!(prompt, render());
            assert!(prompt.contains("already 16:9") && !prompt.contains("1536x1024"));
            assert!(!prompt.contains("Poster V5:"));
            assert_eq!(prompt.matches("舊信藏真相").count(), 1);
            assert!(prompts.insert(prompt));
        }
    }

    #[test]
    fn v13_fallback_handles_missing_hints_and_protects_badge() {
        let mut d = draft(Theater::Zh);
        let mut data = sample();
        data["visual_style"] = json!("palace");
        data["layout"] = json!("vertical");
        data["cover_headline"] = json!("鳳歸深宮");
        let result = serde_json::from_value::<Materials>(data.clone())
            .unwrap()
            .apply(&d, V5_TEXT_VERSION)
            .unwrap();
        d.cover_prompt = result.cover_prompt;
        d.overlay_text = result.overlay_text;
        let prompt = cover_prompt_with_mode(&d, true, 5, "2K").unwrap();
        assert!(prompt.contains("vertical column on the right"));
        assert!(prompt.contains("gilded ink") && prompt.contains("inscribed 16:9"));
        assert!(prompt.contains("TOP-LEFT SAFE ZONE"));
        d.profile.cover_badge_policy = Some(CoverBadgePolicy::None);
        let mut variants = std::collections::HashSet::new();
        for id in ["AAAAAAAAAAA", "AAAAAAAAAAB", "AAAAAAAAAAC"] {
            d.input.source_id = id.into();
            d.input.source_metadata.as_mut().unwrap().source_id = id.into();
            let mut data = sample();
            data["visual_style"] = json!("unknown: paint an extra label");
            data["layout"] = json!(false);
            let result = serde_json::from_value::<Materials>(data)
                .unwrap()
                .apply(&d, V5_TEXT_VERSION)
                .unwrap();
            d.cover_prompt = result.cover_prompt;
            d.overlay_text = result.overlay_text;
            let prompt = cover_prompt_with_mode(&d, false, 5, "1024x576").unwrap();
            assert!(!prompt.contains("extra label") && !prompt.contains("TOP-LEFT SAFE ZONE"));
            variants.insert(prompt);
        }
        assert!(variants.len() > 1);
    }
}
