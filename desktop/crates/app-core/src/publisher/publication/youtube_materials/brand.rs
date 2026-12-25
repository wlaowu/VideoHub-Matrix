use super::traditional;
use regex::Regex;
use std::sync::OnceLock;

const CHINESE: &[&str] = &[
    "紅果",
    "番茄短劇",
    "番茄小說",
    "點眾",
    "九州短劇",
    "麥芽短劇",
    "河馬劇場",
    "容量短劇",
    "快看漫畫",
    "騰訊動漫",
    "嗶哩嗶哩",
    "愛奇藝",
    "優酷",
    "掌閱",
    "知音漫客",
    "抖音",
    "快手",
];
const COMPOUNDS: &[&str] = &[
    "dramabox",
    "reelshort",
    "reelslink",
    "shortmax",
    "goodshort",
    "flextv",
    "kalostv",
    "moboreels",
    "vigloo",
    "netshort",
    "dramawave",
    "flickreels",
    "stardusttv",
    "topshort",
    "serealplus",
    "kuaikan",
    "bilibili",
    "iqiyi",
    "piccoma",
    "webtoon",
    "tiktok",
    "douyin",
    "kuaishou",
    "hongguo",
];

pub(super) fn has_blocked_promo(text: &str) -> bool {
    static LATIN: OnceLock<Regex> = OnceLock::new();
    static PROMO: OnceLock<Regex> = OnceLock::new();
    // Normalize fullwidth spellings commonly seen in hashtags and poster credit strips.
    let text: String = text
        .chars()
        .map(|c| match c {
            '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
            _ => c,
        })
        .collect();
    let latin = LATIN.get_or_init(|| Regex::new(concat!(
        r"(?i)(?:\b(?:drama[\s._/-]*(?:box|wave)|reel[\s._/-]*short|reels[\s._/-]*link|",
        r"shortmax|goodshort|flex[\s._/-]*tv|kalos[\s._/-]*tv|mobo[\s._/-]*reels|vigloo|netshort|",
        r"flick[\s._/-]*reels|stardust[\s._/-]*tv|topshort|serealplus|kuaikan|bilibili|",
        r"iqiyi|youku|tencent|hongguo|webtoon|tapas|piccoma|tiktok|douyin|kuaishou)\b|\bsereal\s*\+)"
    )).expect("valid brand pattern"));
    let promo = PROMO.get_or_init(|| {
        Regex::new(concat!(
            r"(?i)(?:https?\s*:|www\.|@|\b[a-z0-9][a-z0-9.-]*\.",
            r"(?:com|cn|net|org|tv|app|io|cc|co|link|site|me|ly|xyz|top|vip)\b|",
            r"\b(?:telegram|whatsapp|wechat)\b|微信號|加微信|聯絡方式|聯繫方式)"
        ))
        .expect("valid promotion pattern")
    });
    if latin.is_match(&text) || promo.is_match(&text) {
        return true;
    }
    if text
        .split(|c: char| !c.is_ascii_alphanumeric())
        .map(str::to_ascii_lowercase)
        .any(|word| COMPOUNDS.iter().any(|brand| word.contains(brand)))
    {
        return true;
    }
    let chinese: String = traditional(&text)
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    CHINESE.iter().any(|name| chinese.contains(name))
}
