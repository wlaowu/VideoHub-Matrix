use super::{Error, GoogleState, Result, ServiceSettings};
use url::Url;

pub(crate) fn valid_video_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

pub fn source_url(value: &str) -> Result<String> {
    let value = value.trim();
    let u = Url::parse(value)
        .map_err(|_| Error::business("invalid_source", "请输入完整的 HTTPS 视频或频道链接。"))?;
    if u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some_and(|p| p != 443)
    {
        return Err(Error::business(
            "invalid_source",
            "请输入完整的 HTTPS 视频或频道链接。",
        ));
    }
    let host = u.host_str().unwrap_or("");
    if !["youtube.com", "youtu.be", "bilibili.com", "b23.tv"]
        .iter()
        .any(|h| host == *h || host.ends_with(&format!(".{h}")))
    {
        return Err(Error::business(
            "unsupported_source",
            "目前支持 YouTube 和哔哩哔哩链接；其他来源可导入本地视频。",
        ));
    }
    let candidate = if host == "youtu.be" {
        u.path()
            .trim_matches('/')
            .split('/')
            .next()
            .unwrap_or("")
            .to_string()
    } else if host.ends_with("youtube.com") && u.path() == "/watch" {
        u.query_pairs()
            .find(|(k, v)| k == "v" && !v.is_empty())
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default()
    } else if host.ends_with("youtube.com")
        && (u.path().starts_with("/shorts/") || u.path().starts_with("/live/"))
    {
        u.path().split('/').nth(2).unwrap_or("").into()
    } else {
        String::new()
    };
    if valid_video_id(&candidate) {
        return Ok(format!("https://www.youtube.com/watch?v={candidate}"));
    }
    if host.ends_with("bilibili.com")
        && let Some(id) = u
            .path()
            .strip_prefix("/video/")
            .map(|p| {
                p.split(|c: char| !c.is_ascii_alphanumeric())
                    .next()
                    .unwrap_or("")
            })
            .filter(|id| {
                id.starts_with("BV")
                    && id.len() > 2
                    && id.bytes().all(|b| b.is_ascii_alphanumeric())
            })
    {
        let page = u
            .query_pairs()
            .find(|(k, v)| k == "p" && !v.is_empty())
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default();
        return Ok(format!(
            "https://www.bilibili.com/video/{id}/{}",
            if source_page_above_one(&page)? {
                format!("?p={page}")
            } else {
                String::new()
            }
        ));
    }
    Ok(value.into())
}

fn source_page_above_one(value: &str) -> Result<bool> {
    if value.is_empty() || !value.chars().all(crate::legacy_unicode::is_digit) {
        return Ok(false);
    }
    // Python accepts arbitrarily large decimal integers up to its 4300-digit default,
    // but isdigit also accepts characters (such as superscripts) that int rejects.
    let invalid = || Error::business("invalid_source", "视频分集参数无效，请检查链接。");
    if value.chars().count() > 4300 {
        return Err(invalid());
    }
    let mut magnitude = 0_u8;
    for character in value.chars() {
        let digit = crate::legacy_unicode::decimal_digit(character).ok_or_else(invalid)?;
        magnitude = (magnitude * 10 + digit).min(2);
    }
    Ok(magnitude > 1)
}

pub fn channel_scan_url(value: &str) -> Result<String> {
    let normalized = source_url(value)?;
    let u = Url::parse(&normalized).map_err(|e| Error::internal("source URL", e))?;
    if matches!(
        u.host_str(),
        Some("youtube.com" | "www.youtube.com" | "m.youtube.com")
    ) {
        let parts: Vec<_> = u.path().trim_matches('/').split('/').collect();
        if (parts.len() == 1 && parts[0].starts_with('@'))
            || (parts.len() == 2 && matches!(parts[0], "channel" | "c" | "user"))
        {
            return Ok(format!(
                "https://www.youtube.com/{}/videos",
                parts.join("/")
            ));
        }
    }
    Ok(normalized)
}

pub fn video_id(value: &str) -> Result<String> {
    let value = value.trim();
    if valid_video_id(value) {
        return Ok(value.into());
    }
    let invalid = || {
        Error::business(
            "invalid_video_id",
            "无法识别视频 ID，请复制 Studio 中对应视频的链接。",
        )
    };
    let u = Url::parse(value).map_err(|_| invalid())?;
    if u.scheme() != "https" || !u.username().is_empty() || u.password().is_some() {
        return Err(invalid());
    }
    let candidate = match u.host_str().unwrap_or("") {
        "youtu.be" => u.path().trim_matches('/').to_string(),
        "youtube.com" | "www.youtube.com" | "m.youtube.com" => u
            .query_pairs()
            .find(|(k, v)| k == "v" && !v.is_empty())
            .map(|(_, v)| v.into_owned())
            .unwrap_or_default(),
        "studio.youtube.com" => {
            let parts: Vec<_> = u.path().split('/').collect();
            if (parts.len() == 3 || parts.len() == 4 && parts[3] == "edit") && parts[1] == "video" {
                parts[2].into()
            } else {
                String::new()
            }
        }
        _ => String::new(),
    };
    if valid_video_id(&candidate) {
        Ok(candidate)
    } else {
        Err(invalid())
    }
}

pub(crate) fn resolve_account(
    settings: &ServiceSettings,
    channel: &str,
    account: &str,
) -> Result<String> {
    if settings.google_accounts.is_empty() && account.is_empty() {
        return Ok(String::new());
    }
    let matches: Vec<_> = settings
        .google_accounts
        .iter()
        .filter(|a| {
            a.state == GoogleState::Connected
                && a.channels.iter().any(|c| c.id == channel)
                && (account.is_empty() || a.id == account)
        })
        .collect();
    if matches.len() != 1 {
        return Err(Error::business(
            "google_binding_invalid",
            "请明确选择已连接的授权账号与频道；无法确定时不会自动换号。",
        ));
    }
    Ok(matches[0].id.clone())
}

pub(crate) mod publish;
pub use publish::{PublishBlocker, PublishPreflight, PublishTarget, validate_publish};
