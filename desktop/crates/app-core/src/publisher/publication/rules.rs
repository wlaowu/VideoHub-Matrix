use super::*;
use regex::Regex;
use std::sync::OnceLock;

fn topics() -> &'static Regex {
    static VALUE: OnceLock<Regex> = OnceLock::new();
    VALUE.get_or_init(|| Regex::new(r"[#＃][\p{L}\p{N}_]+").expect("static hashtag pattern"))
}
pub(in crate::publisher) fn clean_title(title: &str) -> String {
    topics()
        .replace_all(title, "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
pub(super) fn topic_words(text: &str) -> Vec<String> {
    topic_values(text)
        .into_iter()
        .map(|topic| topic.to_lowercase())
        .collect()
}
pub(super) fn topic_values(text: &str) -> Vec<String> {
    topics()
        .find_iter(text)
        .map(|m| m.as_str().trim_start_matches(['#', '＃']).to_string())
        .collect()
}

/// Apply the publication-wide topic budget without cutting prose or partial tokens.
/// Content within the limit keeps its original bytes, including source whitespace.
pub(super) fn limit_topics(content: &mut PublicationContent) -> usize {
    let original = topic_words(&content.title).len()
        + topic_words(&content.body).len()
        + content.hashtags.len();
    if original <= 60 {
        return 0;
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut keep = |topic: &str| {
        let word = topic.trim_start_matches(['#', '＃']).to_lowercase();
        seen.len() < 60 && seen.insert(word)
    };
    for text in [&mut content.title, &mut content.body] {
        *text = topics()
            .replace_all(text, |capture: &regex::Captures<'_>| {
                if keep(&capture[0]) {
                    capture[0].to_string()
                } else {
                    String::new()
                }
            })
            .into_owned();
    }
    content.hashtags.retain(|topic| keep(topic));
    original - seen.len()
}

pub(in crate::publisher) fn topic_budget_notice(input: &PublicationInput) -> &'static str {
    let count = input.source_metadata.as_ref().map_or_else(
        || topic_words(&input.title).len(),
        |source| {
            topic_words(source.title.as_deref().unwrap_or_default()).len()
                + topic_words(source.description.as_deref().unwrap_or_default()).len()
        },
    );
    if count > 60 {
        "话题标签已按60个发布上限整理，最终内容可在预览中核对。"
    } else {
        ""
    }
}
pub(in crate::publisher) fn normalize_tags(tags: &[String]) -> Result<Vec<String>> {
    if tags.len() > 60 {
        return Err(invalid("话题标签最多60个。"));
    }
    let mut result = Vec::new();
    for tag in tags {
        let word = tag.trim().trim_start_matches(['#', '＃']);
        if word.is_empty()
            || word.chars().count() > 80
            || !word.chars().all(|c| c.is_alphanumeric() || c == '_')
        {
            return Err(invalid(
                "每个话题标签须为1至80个文字、数字或下划线，不能包含空格。",
            ));
        }
        if !result
            .iter()
            .any(|v: &String| v.to_lowercase() == word.to_lowercase())
        {
            result.push(word.to_string());
        }
    }
    Ok(result)
}
pub(in crate::publisher) fn validate_profile(profile: &PublicationProfile) -> Result<()> {
    super::title_prefix::validate(profile.title_prefix.as_deref())?;
    if profile
        .generation_notes
        .as_ref()
        .is_some_and(|notes| notes.chars().count() > 2000)
    {
        return Err(invalid("生成偏好最多2000字，请精简后保存。"));
    }
    if profile.template.trim().is_empty()
        && profile.resource_mode != crate::publisher::SourceMode::SourceOriginal
        && profile.text_policy.is_none()
        && profile.append_template != Some(false)
    {
        return Err(invalid("请先填写并保存自己的频道说明模板。"));
    }
    if profile.template.len() > 5000
        || profile.template.contains(['<', '>'])
        || !(1..=60).contains(&profile.tag_target)
    {
        return Err(invalid(
            "说明模板须在5000字节以内且不含尖括号，标签目标须为1至60。",
        ));
    }
    let remaining = profile
        .template
        .replace("{频道名称}", "")
        .replace("{频道链接}", "")
        .replace("{channel_url}", "")
        .replace("{channel_name}", "");
    if remaining.contains(['{', '}']) {
        return Err(invalid(
            "模板支持 {频道名称}、{频道链接}、{channel_name} 和 {channel_url}。",
        ));
    }
    let tags = normalize_tags(&profile.fixed_tags)?;
    if profile.text_policy.is_none() && tags.len() > usize::from(profile.tag_target) {
        return Err(invalid("固定标签数量超过目标数量，请调整。"));
    }
    Ok(())
}
pub(crate) fn render(content: &PublicationContent) -> String {
    let body = content.body.trim();
    if content.hashtags.is_empty() {
        return content.body.clone();
    }
    let tags = content
        .hashtags
        .iter()
        .map(|v| format!("#{v}"))
        .collect::<Vec<_>>()
        .join(" ");
    if body.is_empty() {
        tags
    } else {
        format!("{body}\n\n{tags}")
    }
}
pub(crate) fn validate_content(content: &PublicationContent) -> Result<()> {
    crate::publisher::source_metadata::validate_keywords(&content.keywords, "")?;
    if content.title.trim().is_empty()
        || content.title.chars().count() > 100
        || content.title.contains(['<', '>'])
    {
        return Err(invalid("标题不能为空，最多100字，不能包含尖括号。"));
    }
    normalize_tags(&content.hashtags)?;
    let description = render(content);
    if description.len() > 5000 || description.contains(['<', '>']) {
        return Err(invalid("完整说明须在5000个UTF-8字节以内，不能包含尖括号。"));
    }
    if topic_words(&format!("{}\n{description}", content.title)).len() > 60 {
        return Err(invalid("标题和完整说明中的话题标签合计最多60个。"));
    }
    Ok(())
}
pub(in crate::publisher) fn build(
    input: &PublicationInput,
    profile: &PublicationProfile,
    ai: Option<&PublicationContent>,
) -> Result<PublicationContent> {
    let mut content = build_unprefixed(input, profile, ai)?;
    if profile.title_prefix.is_some() {
        super::title_prefix::prepare(&mut content, profile.title_prefix.as_deref())?;
        validate_content(&content)?;
    }
    Ok(content)
}

fn build_unprefixed(
    input: &PublicationInput,
    profile: &PublicationProfile,
    ai: Option<&PublicationContent>,
) -> Result<PublicationContent> {
    validate_profile(profile)?;
    if profile.material_mode.is_some() {
        return super::materials::compose(input, profile, ai);
    }
    if profile.text_policy.is_some() {
        return super::cleanup::build(input, profile, ai);
    }
    if !profile.resource_mode.is_channel_rules() {
        return build_source(input, profile, ai);
    }
    if input.title.chars().count() > 20000
        || input.facts.chars().count() > 20000
        || input.channel_name.chars().count() > 200
        || input.source_id.len() > 512
        || input.channel_id.len() > 128
    {
        return Err(invalid("视频资料或频道字段过长，请核对原始资料。"));
    }
    let title = ai
        .filter(|_| profile.ai_title)
        .map(|v| v.title.clone())
        .unwrap_or_else(|| clean_title(&input.title));
    let intro = ai
        .filter(|_| profile.ai_intro)
        .map(|v| v.body.trim().to_string())
        .unwrap_or_else(|| clean_title(&input.title));
    let template = if profile.append_template == Some(false) {
        String::new()
    } else {
        channel_template(input, profile)
    };
    let body = [intro.as_str(), template.trim()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    let mut tags = normalize_tags(&profile.fixed_tags)?;
    use super::super::resource_library::ResourceGenre;
    tags.extend(match input.genre.as_ref() {
        Some(ResourceGenre::LiveAction) => vec!["短剧".into(), "真人短剧".into()],
        Some(ResourceGenre::Animation) => vec!["漫剧".into(), "动画短剧".into()],
        Some(ResourceGenre::AiAnimation) => vec!["AI漫剧".into()],
        None => Vec::new(),
    });
    // Only explicit title keywords produce plot topics. Source advertising is not evidence.
    for (keywords, tag) in [
        (&["重生"][..], "重生"),
        (&["穿越"], "穿越"),
        (&["逆袭", "逆襲"], "逆袭"),
        (&["修仙"], "修仙"),
        (&["系统", "系統"], "系统"),
        (&["复仇", "復仇"], "复仇"),
        (&["甜宠", "甜寵"], "甜宠"),
        (&["都市"], "都市"),
        (&["古装", "古裝"], "古装"),
        (&["玄幻"], "玄幻"),
        (&["战神", "戰神"], "战神"),
        (&["总裁", "總裁"], "总裁"),
        (&["悬疑", "懸疑"], "悬疑"),
        (&["搞笑"], "搞笑"),
        (&["热血", "熱血"], "热血"),
    ] {
        if keywords.iter().any(|word| input.title.contains(word)) {
            tags.push(tag.into());
        }
    }
    if profile.ai_tags
        && let Some(ai) = ai
    {
        tags.extend(normalize_tags(&ai.hashtags)?);
    }
    // Normalize after merging, before capping, with the overall limit checked on final content.
    let mut unique = Vec::new();
    let present = topic_words(&format!("{title}\n{body}"));
    for tag in tags {
        let lower = tag.to_lowercase();
        if !present.contains(&lower) && !unique.iter().any(|v: &String| v.to_lowercase() == lower) {
            unique.push(tag);
        }
    }
    unique.truncate(usize::from(profile.tag_target).saturating_sub(present.len()));
    let mut result = PublicationContent {
        keywords: Vec::new(),
        title,
        body,
        hashtags: unique,
    };
    limit_topics(&mut result);
    validate_content(&result)?;
    Ok(result)
}

pub(super) fn channel_template(input: &PublicationInput, profile: &PublicationProfile) -> String {
    static VARIABLES: OnceLock<Regex> = OnceLock::new();
    let variables = VARIABLES.get_or_init(|| {
        Regex::new(r"\{(?:频道(?:名称|链接)|channel_(?:name|url))\}")
            .expect("static template variables")
    });
    let channel_link = format!("https://www.youtube.com/channel/{}", input.channel_id);
    variables
        .replace_all(&profile.template, |captures: &regex::Captures<'_>| {
            if matches!(&captures[0], "{频道名称}" | "{channel_name}") {
                input.channel_name.as_str()
            } else {
                channel_link.as_str()
            }
        })
        .into_owned()
}

fn build_source(
    input: &PublicationInput,
    profile: &PublicationProfile,
    ai: Option<&PublicationContent>,
) -> Result<PublicationContent> {
    let source = input
        .source_metadata
        .as_ref()
        .ok_or_else(|| invalid("请先按配置准备素材，读取原视频资料。"))?;
    if source.source_id != input.source_id {
        return Err(invalid("原视频资料与任务来源不一致，请重新核对。"));
    }
    let title = source
        .title
        .as_ref()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| invalid("原视频未提供可用标题，请手动补充。"))?
        .clone();
    if source
        .thumbnail
        .as_ref()
        .is_none_or(|value| value.trim().is_empty())
    {
        return Err(invalid(
            "原视频封面尚未读取，请重试准备或在任务中手动补充。",
        ));
    }
    let original = source
        .description
        .as_deref()
        .ok_or_else(|| invalid("原视频简介尚未读取，请重试读取资料。"))?;
    let body = if profile.resource_mode == crate::publisher::SourceMode::SourceOriginal {
        original.to_string()
    } else {
        let cleaned = ai.map(|content| content.body.trim()).unwrap_or("");
        [cleaned, channel_template(input, profile).trim()]
            .into_iter()
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    let mut content = PublicationContent {
        title,
        body,
        hashtags: Vec::new(),
        keywords: source
            .publication_keywords(&input.channel_id, input.source_keywords_approval.as_deref())?,
    };
    crate::publisher::source_metadata::validate_keywords(
        &content.keywords,
        &format!("https://www.youtube.com/watch?v={}", source.source_id),
    )?;
    limit_topics(&mut content);
    validate_content(&content)?;
    Ok(content)
}
