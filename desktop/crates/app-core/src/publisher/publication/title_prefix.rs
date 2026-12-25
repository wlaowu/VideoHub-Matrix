use super::{Result, invalid};
use regex::Regex;
use std::sync::OnceLock;

pub(in crate::publisher) fn validate(prefix: Option<&str>) -> Result<()> {
    if let Some(prefix) = prefix
        && (prefix.trim().is_empty()
            || prefix.chars().count() > 40
            || prefix.chars().any(char::is_control)
            || prefix.contains(['<', '>', '{', '}', '#', '＃']))
    {
        return Err(invalid(
            "标题固定开头须为1至40字，不能包含换行、话题标签或模板变量。",
        ));
    }
    Ok(())
}

fn recognized_prefix() -> &'static Regex {
    static PATTERN: OnceLock<Regex> = OnceLock::new();
    PATTERN.get_or_init(|| {
        // A bracket is only a boundary, not proof of metadata. Match the entire
        // label grammar so titles such as 【最新的我們】 retain their meaning.
        let labels = "精彩短[剧劇]|短[剧劇]精[选選]|好[剧劇]推[荐薦]|故事[剧劇][场場]|全集漫[剧劇]|精彩漫[剧劇]|漫[剧劇]精[选選]|漫[剧劇](?:[剧劇])?[场場]|已完[结結]|完[结結]全集|完[结結]合集|全[剧劇]完[结結]|高清合集|全集合集|一口[气氣]看完|完整版|全集|逆[袭襲]爽[剧劇]|重生爽[剧劇]|都市爽[剧劇]|大女主[剧劇][场場]|甜[宠寵]短[剧劇]|古[装裝][剧劇][场場]|玄幻漫[剧劇]|[种種]田故事|短[剧劇]|漫[剧劇]|[剧劇][场場]|精[选選]";
        let release = r"(?:20\d{2}年?\s*)?(?:最新|全新|首[发發]|首播|[热熱]播|[热熱][门門]|[热熱][门門]推[荐薦]|[抢搶]先看|[独獨]播|[独獨]家|限免|限[时時]免[费費])";
        let quality = r"(?:4K|8K|(?:720|1080|1440|2160)P|超清|高清|[蓝藍]光|修[复復]版|完整版|精[编編]版|加[长長]版|合集|全集|全[剧劇]|已完[结結]|完[结結]|完[结結]版|大[结結]局)";
        let subtitles = r"(?:(?:(?:MULTI|ENG(?:LISH)?|CHINESE|简体|簡體|繁体|繁體|中英|中文|英文|多[语語]言?)\s*[-_]?\s*(?:SUB(?:S|TITLES)?|字幕|[双雙][语語]字幕))|中字)";
        let number = r"[0-9０-９一二三四五六七八九十百两兩]+";
        let episodes = format!(r"(?:(?:更[新]?至|已更[新]?至)?第?{number}(?:\s*[-~～—至到]\s*第?{number})?[集话話]|全{number}[集话話])");
        let metadata = format!(r"(?:{release}|{quality}|{subtitles}|{episodes})(?:\s*[|丨·/、+，,:：-]?\s*(?:{release}|{quality}|{subtitles}|{episodes}))*");
        let bracket = format!(r"(?:{labels}|{metadata})");
        let emoji = r"[\p{Extended_Pictographic}\u{fe0f}\u{200d}\u{1f3fb}-\u{1f3ff}]";
        let multi = r"MULTI[\s_-]*SUB";
        Regex::new(&format!(
            r"(?i)^(?:(?:{multi}\s*)?(?:{emoji}\s*)*(?:【\s*{bracket}\s*】|\[\s*{bracket}\s*\]|（\s*{bracket}\s*）|\(\s*{bracket}\s*\))[\s|丨·—:：-]*|(?:{multi}\s*)?(?:{emoji}\s*)*(?:全集|已完[结結]|完整版)(?:{emoji}|[\s|丨·—:：-])+|{multi}\s+)"
        ))
        .expect("known title prefix pattern")
    })
}

pub(super) fn compose(title: &str, prefix: Option<&str>) -> Result<String> {
    let Some(prefix) = prefix else {
        return Ok(title.to_string());
    };
    validate(Some(prefix))?;
    let prefix = prefix.trim();
    let mut body = title.trim_start();
    loop {
        let next = if let Some(rest) = body.strip_prefix(prefix)
            && (prefix.ends_with(['】', ']', '）', ')']) || rest.starts_with(char::is_whitespace))
        {
            Some(rest.trim_start())
        } else {
            recognized_prefix()
                .find(body)
                .map(|matched| body[matched.end()..].trim_start())
        };
        match next {
            Some(next) if next.len() < body.len() => body = next,
            _ => break,
        }
    }
    if body.trim().is_empty() {
        return Err(invalid("移除格式开头后缺少剧名正文，请补充视频名称。"));
    }
    Ok(format!("{prefix} {}", body.trim()))
}

pub(in crate::publisher) fn apply(title: &str, prefix: Option<&str>) -> Result<String> {
    let title = compose(title, prefix)?;
    let Some(prefix) = prefix else {
        return Ok(title);
    };
    if title.chars().count() > 100 {
        return Err(invalid(format!(
            "标题含固定开头共{}字，最多100字。固定开头占{}字，正文最多{}字，请精简正文或缩短开头。",
            title.chars().count(),
            prefix.chars().count() + 1,
            99 - prefix.chars().count()
        )));
    }
    Ok(title)
}

/// Preparation can fit a new title locally. Explicit edits keep the strict save validator.
pub(super) fn prepare(content: &mut super::PublicationContent, prefix: Option<&str>) -> Result<()> {
    let formatted = compose(&content.title, prefix)?;
    if formatted.chars().count() <= 100 {
        content.title = formatted;
        return Ok(());
    }
    let moved = super::rules::topic_values(&content.title);
    let clean = super::rules::clean_title(&content.title);
    let formatted = compose(&clean, prefix)?;
    content.title = if formatted.chars().count() > 100 {
        let body = formatted.chars().take(99).collect::<String>();
        format!("{}…", body.trim_end())
    } else {
        formatted
    };
    for topic in moved {
        if !content
            .hashtags
            .iter()
            .any(|tag| tag.to_lowercase() == topic.to_lowercase())
        {
            content.hashtags.push(topic);
        }
    }
    super::rules::limit_topics(content);
    content.hashtags = super::normalize_tags(&content.hashtags)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adds_replaces_and_is_idempotent_without_removing_work_names() {
        let prefix = Some("🍂【全集漫劇】");
        for source in [
            "《夢幻農場》",
            "MULTISUB 🔥【已完結】《夢幻農場》",
            "multi-sub  🔥[已完结]　《夢幻農場》",
            "💥【高清合集】 🔥【已完結】 《夢幻農場》",
            "全集🔥《夢幻農場》",
            "🍁【全集漫劇】《夢幻農場》",
            "👩‍🎨【高清合集】《夢幻農場》",
        ] {
            let title = apply(source, prefix).unwrap();
            assert_eq!(title, "🍂【全集漫劇】 《夢幻農場》");
            assert_eq!(apply(&title, prefix).unwrap(), title);
        }
        assert_eq!(
            apply("【夢幻農場】第1集🔥", prefix).unwrap(),
            "🍂【全集漫劇】 【夢幻農場】第1集🔥"
        );
        assert_eq!(
            apply("全集團圓的故事", prefix).unwrap(),
            "🍂【全集漫劇】 全集團圓的故事"
        );
        assert_eq!(apply("  原標題 ", None).unwrap(), "  原標題 ");
        assert_eq!(
            apply("自选开头 作品", Some("自选开头")).unwrap(),
            "自选开头 作品"
        );
    }

    #[test]
    fn bracket_metadata_is_recognized_by_complete_label_grammar() {
        let prefix = Some("MULTISUB🔥【已完結】");
        for source in [
            "【最新】陳添祥❤是直球少女的勇敢，還是深沉學長的計謀？",
            "【2026最新】【4K高清修復版】【第1至60集】《夢幻農場》",
            "[ENG SUB]【更新至第12集】《夢幻農場》",
            "【1080P高清完整版】【全60集】《夢幻農場》",
            "【中字】《夢幻農場》",
        ] {
            let result = apply(source, prefix).unwrap();
            let expected = if source.contains("陳添祥") {
                "MULTISUB🔥【已完結】 陳添祥❤是直球少女的勇敢，還是深沉學長的計謀？"
            } else {
                "MULTISUB🔥【已完結】 《夢幻農場》"
            };
            assert_eq!(result, expected, "{source}");
            assert_eq!(apply(&result, prefix).unwrap(), result);
        }
        for title in [
            "【最新的我們】第1集",
            "【完結之前】的故事",
            "【4K人生】主角重獲新生",
            "《最新》【全60集】",
            "【夢幻農場】完整版",
            "【陈添祥】她终于认出了他",
        ] {
            assert_eq!(
                apply(title, prefix).unwrap(),
                format!("MULTISUB🔥【已完結】 {title}")
            );
        }
    }

    #[test]
    fn every_preset_is_replaced_and_title_budget_uses_unicode_scalars() {
        let groups: serde_json::Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../contracts/title-prefixes.json"
        )))
        .unwrap();
        let mut count = 0;
        for group in groups.as_array().unwrap() {
            for value in group["values"].as_array().unwrap() {
                count += 1;
                assert_eq!(
                    apply(
                        &format!("{} 《作品》", value.as_str().unwrap()),
                        Some("🎬【短劇】")
                    )
                    .unwrap(),
                    "🎬【短劇】 《作品》"
                );
            }
        }
        assert_eq!(count, 32);
        assert_eq!(
            apply(&"字".repeat(97), Some("🔥")).unwrap().chars().count(),
            99
        );
        assert!(apply(&"字".repeat(99), Some("🔥")).is_err());
        for invalid in ["", "   ", "换\n行", "#话题", "{变量}", "<html>"] {
            assert!(validate(Some(invalid)).is_err());
        }
        assert!(apply("🔥【已完結】", Some("🎬【短劇】")).is_err());
    }
}
