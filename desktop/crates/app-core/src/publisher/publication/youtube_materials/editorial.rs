// V15 and later. Repair a returned response once, before the existing validation and
// installation transaction. No I/O, generation, retries or changes to the source.
use super::{
    CoverBadge, CoverBadgePolicy, Materials, Result, SourceMetadata, Theater, adaptive, brand,
    invalid, traditional,
};
use regex::Regex;
use std::sync::OnceLock;

mod numbers;

fn folded(value: &str) -> String {
    value
        .chars()
        .filter_map(|c| match c {
            '\u{200b}'..='\u{200f}' | '\u{2060}' | '\u{feff}' | '\u{ad}' => None,
            '！'..='～' => char::from_u32(c as u32 - 0xfee0),
            _ => Some(c),
        })
        .collect()
}

fn additional_promo(s: &str) -> bool {
    static PROMO: OnceLock<Regex> = OnceLock::new();
    PROMO.get_or_init(||Regex::new(r"(?i)short[\s._/-]+max|微信[号號]|[加搜]我?微信|公众号|公眾號|\b(?:t\.me|wa\.me|weixin\.qq)\b").unwrap()).is_match(s)
}

fn blocked(s: &str) -> bool {
    let s = folded(s);
    additional_promo(&s) || brand::has_blocked_promo(&s)
}

// Keep ambiguous handles and actual domains blocked. Allow only narrowly
// grounded prose repairs, and check the complete result again downstream.
fn prose(value: &str) -> Result<String> {
    static CONTACT: OnceLock<Regex> = OnceLock::new();
    static SPACING: OnceLock<Regex> = OnceLock::new();
    static FRUIT: OnceLock<Regex> = OnceLock::new();
    static CHAT: OnceLock<Regex> = OnceLock::new();
    static DEVICE: OnceLock<Regex> = OnceLock::new();
    static WIRE: OnceLock<Regex> = OnceLock::new();
    let s = folded(value);
    if additional_promo(&s) {
        return Err(invalid("文案仍含品牌或联系方式。"));
    }
    if !brand::has_blocked_promo(&s) {
        return Ok(value.to_owned());
    }
    if CONTACT.get_or_init(||Regex::new(r"(?i)@|[/\\:=?#]|\b(?:contact|follow|join|download|subscribe|visit|click|link|dm|add|www|https?|channel|official|chat|call|send)\b|聯絡|联系|訂閱|官方|短[劇剧]|劇場|下載|扫码|掃碼|[0-9]{5}").unwrap()).is_match(&s){
        return Err(invalid("文案含疑似推广或联系方式。"))
    }
    let s = SPACING
        .get_or_init(|| {
            Regex::new(concat!(
                r"\b((?:trusted|saw|caught|followed|found|called|left|knew|met) (?:him|her|them)|",
                r"(?:crowd|room|audience|family|guests) (?:gasped|froze|cheered|laughed)|",
                r"(?:on|at the) top)\.(Me|VIP|Top)(\s|$)"
            ))
            .unwrap()
        })
        .replace_all(&s, "$1. $2$3");
    let s = CHAT
        .get_or_init(|| {
            Regex::new(r"(?i)\b(?:wechat|whatsapp) (message|messages|notification|notifications)\b")
                .unwrap()
        })
        .replace_all(&s, "phone $1");
    let s = DEVICE
        .get_or_init(|| {
            Regex::new(r"(?i)\b(her|his|their) (?:whatsapp|wechat) (rang|buzzed|lit up)\b").unwrap()
        })
        .replace_all(&s, "$1 phone $2");
    let s=WIRE.get_or_init(||Regex::new(r"(?i)\b(urgent|sealed|old|wartime|yellowed|crumpled|unopened|handwritten) telegram\b").unwrap())
        .replace_all(&s,"$1 telegraph dispatch");
    // These are complete narrative phrases. A standalone product name, an
    // adjacent URL or a second unmatched brand must still fail.
    let s = traditional(&s)
        .replace("小紅果然", "小紅確實")
        .replace("眼疾手快,手", "反應敏捷,手");
    let s=FRUIT.get_or_init(||Regex::new(r"(把|將|摘下|買|嚐|採|吃|一顆|一籃|樹上結滿)紅果(放|藏|帶|裝|回|子|實|酸|甜|入口|[。,!])").unwrap())
        .replace_all(&s,"${1}紅色果實${2}").into_owned();
    if blocked(&s) {
        return Err(invalid("文案仍含来源标识或引流信息。"));
    }
    Ok(s)
}

fn automatic_badge(theater: Theater, source: &SourceMetadata) -> CoverBadge {
    use CoverBadge::*;
    // Only frozen source evidence. The catalog's internal rank and the time
    // the client imported an item are not an external ranking or release date.
    let title = traditional(source.title.as_deref().unwrap_or_default()).to_ascii_lowercase();
    let description =
        traditional(source.description.as_deref().unwrap_or_default()).to_ascii_lowercase();
    let labels = format!("{title}\n{description}");
    if [
        "recap",
        "review",
        "explain",
        "summary",
        "trailer",
        "preview",
        "解說",
        "預告",
        "剪輯",
        "精華",
        "resumen",
        "ulasan",
        "alur cerita",
    ]
    .iter()
    .any(|w| labels.contains(w))
    {
        return Hot;
    }
    let contains = |words: &[&str]| words.iter().any(|w| title.contains(w));
    if contains(&[
        "not full",
        "not a full",
        "not the full",
        "no full",
        "partial",
        "clips",
        "未完結",
        "非全集",
        "未完待續",
        "片段",
    ]) {
        return Hot;
    }
    if theater.is_zh() {
        if contains(&["連載中", "持續更新"]) {
            return OngoingZh;
        }
        if contains(&["全劇完結", "已完結", "完結全集", "全集完結"]) {
            return CompleteZh;
        }
    } else {
        if contains(&["full episode", "complete episode"])
            && !contains(&["full episodes", "complete episodes"])
        {
            return FullEp;
        }
        if contains(&["full movie", "complete film", "full film"]) {
            return Full;
        }
    }
    Hot
}

pub(super) fn prepare(
    m: &mut Materials,
    source: &SourceMetadata,
    theater: Theater,
    policy: CoverBadgePolicy,
    version: u32,
) -> Result<()> {
    m.title = prose(&m.title)?;
    m.plot_summary = prose(&m.plot_summary)?;
    m.cover_scene_prompt = prose(&m.cover_scene_prompt)?;
    m.cover_headline = prose(&m.cover_headline)?;
    m.keywords.retain(|v| !blocked(v));
    m.hashtags.retain(|v| !blocked(v));
    if policy == CoverBadgePolicy::Auto {
        m.cover_badge = automatic_badge(theater, source);
    }
    let mut event = crate::diagnostic_events::Event::new("publisher", "cover_badge_selection");
    event.data = serde_json::json!({"version":version,"policy":policy,"badge":if policy==CoverBadgePolicy::Auto{Some(m.cover_badge)}else{policy.fixed()}});
    crate::diagnostic_events::emit(event);
    Ok(())
}

pub(super) fn headline(theater: Theater, raw: &str, source: &SourceMetadata) -> Result<String> {
    let raw = folded(raw);
    let words = match adaptive::clean_words(theater, &raw) {
        Ok(words) => words,
        Err(error) if !theater.is_zh() && raw.len() <= 160 && !blocked(&raw) => {
            // Try only lossless typography and short grammatical variants. Never
            // truncate the claim, pick an arbitrary clause, or drop a negation.
            let compact = compact_english(&raw);
            let mut repaired = adaptive::clean_words(theater, &compact);
            if repaired.is_err()
                && let Some((first, rest)) = compact.split_once(' ')
                && matches!(first.to_ascii_lowercase().as_str(), "a" | "an" | "the")
                && rest.split_whitespace().all(|word| {
                    word.len() > 1 || word == "I" || word.chars().all(|c| c.is_ascii_digit())
                })
            {
                repaired = adaptive::clean_words(theater, rest);
            }
            let words = repaired.map_err(|_| error)?;
            if blocked(&words) {
                return Err(invalid("封面短句含来源标识或引流信息，请修改。"));
            }
            words
        }
        Err(error) => return Err(error),
    };
    numbers::validate(&words, source)?;
    Ok(words)
}

fn compact_english(raw: &str) -> String {
    let raw = raw.trim();
    let raw = raw
        .strip_prefix("**")
        .and_then(|s| s.strip_suffix("**"))
        .unwrap_or(raw);
    let normalized = raw
        .replace(['|', '…', '•', '·'], " ")
        .replace(['‑', '‐'], "-");
    let mut words = normalized.split_whitespace().peekable();
    let mut out = Vec::new();
    while let Some(word) = words.next() {
        if matches!(
            word.to_ascii_lowercase().as_str(),
            "is" | "are"
                | "was"
                | "were"
                | "do"
                | "did"
                | "does"
                | "should"
                | "could"
                | "would"
                | "has"
                | "have"
                | "had"
        ) && words.next_if(|n| n.eq_ignore_ascii_case("not")).is_some()
        {
            let suffix = if word.bytes().all(|c| c.is_ascii_uppercase()) {
                "N'T"
            } else {
                "n't"
            };
            out.push(format!("{word}{suffix}"));
        } else {
            out.push(word.to_owned());
        }
    }
    out.join(" ")
}
