use regex::{Captures, Regex};
use serde_json::Value;
use std::{
    collections::VecDeque,
    sync::{LazyLock, RwLock},
};

const REDACTED: &str = "[REDACTED]";
const SECRET_FIELDS: &str = r"card(?:[_ -]?(?:code|secret|key))?|activation[_ -]?code|redeem[_ -]?code|device[_ -]?private[_ -]?key|private[_ -]?key|seed|session(?:[_ -]?(?:bearer|token))?|bearer|authorization|api[_ -]?key|(?:google[_ -]?)?(?:access|refresh)[_ -]?token|client[_ -]?secret|(?:email|mail|verification|verify|otp)[_ -]?code|(?:member[_ -]?|current[_ -]?|new[_ -]?)?password|卡密|设备私钥|邮箱验证码|验证码|会员密码";

static SECRET_KEY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(&format!(r"(?i)^(?:{SECRET_FIELDS}|code|token|cookie)$")).unwrap());
static ASSIGNMENT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(
        r#"(?i)(?P<key>(?:^|[^\p{{L}}\p{{N}}_])(?:{SECRET_FIELDS})["']?\s*(?:[:=：]|%3[dD])\s*)(?:\[[^\]\r\n]*\]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&}}\]\x22']+)"#
    ))
    .unwrap()
});
static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(?:bearer|basic)\s+[a-z0-9_./+=~-]+|\b(?:ya29\.|1//|sk-)[a-z0-9_./+=~-]+|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+").unwrap()
});
static PRIVATE_KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?is)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\z)")
        .unwrap()
});
static URL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)https?://[^\s<>"'\x00-\x1f]+"#).unwrap());
static EMAIL: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)([\p{L}\p{N}])[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]*(?:@|%40)([a-z0-9-]+(?:\.[a-z0-9-]+)+)").unwrap()
});
static HOME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)(\b[a-z]:[\\/]+(?:users|documents and settings)[\\/]+|/(?:home|users)/)[^\\/\r\n\x22]*").unwrap()
});

static SECRETS: RwLock<VecDeque<String>> = RwLock::new(VecDeque::new());

pub(crate) fn remember(value: &str) {
    if value.is_empty() || value.len() > 16_384 {
        return;
    }
    let mut entries = SECRETS.write().unwrap_or_else(|e| e.into_inner());
    if !entries.iter().any(|entry| entry == value) {
        if entries.len() >= 1024 {
            entries.pop_front();
        }
        entries.push_back(value.to_owned());
    }
}

pub(crate) fn remember_fields(value: &Value) {
    match value {
        Value::Object(fields) => {
            for (key, value) in fields {
                if SECRET_KEY.is_match(key)
                    && let Some(value) = value.as_str()
                {
                    remember(value);
                } else {
                    remember_fields(value);
                }
            }
        }
        Value::Array(values) => values.iter().for_each(remember_fields),
        _ => {}
    }
}

fn text(value: &str) -> String {
    let mut value = value.to_owned();
    let secrets = SECRETS.read().unwrap_or_else(|e| e.into_inner());
    let mut active = secrets
        .iter()
        .filter(|secret| value.contains(secret.as_str()))
        .collect::<Vec<_>>();
    active.sort_unstable_by_key(|secret| std::cmp::Reverse(secret.len()));
    for secret in active {
        if secret.len() >= 4 {
            value = value.replace(secret, REDACTED);
        } else {
            // Short passwords are only meaningful as a complete token.
            let mut ranges = value
                .match_indices(secret)
                .filter_map(|(start, _)| {
                    let end = start + secret.len();
                    let adjacent = value[..start]
                        .chars()
                        .next_back()
                        .is_some_and(char::is_alphanumeric)
                        || value[end..]
                            .chars()
                            .next()
                            .is_some_and(char::is_alphanumeric);
                    (!adjacent).then_some(start..end)
                })
                .collect::<Vec<_>>();
            while let Some(range) = ranges.pop() {
                value.replace_range(range, REDACTED);
            }
        }
    }
    drop(secrets);
    let value = PRIVATE_KEY.replace_all(&value, REDACTED);
    let value = URL.replace_all(&value, |capture: &Captures<'_>| {
        url::Url::parse(&capture[0]).map_or_else(
            |_| REDACTED.to_owned(),
            |url| url.origin().ascii_serialization(),
        )
    });
    let value = TOKEN.replace_all(&value, REDACTED);
    let value = ASSIGNMENT.replace_all(&value, "${key}[REDACTED]");
    let value = EMAIL.replace_all(&value, "${1}***@${2}");
    HOME.replace_all(&value, "${1}%USERNAME%").into_owned()
}

pub(super) fn bound(value: &str, max_bytes: usize, tail: bool) -> String {
    let mut value = text(value);
    if value.len() > max_bytes {
        if tail {
            value.drain(..value.ceil_char_boundary(value.len() - max_bytes));
        } else {
            value.truncate(value.floor_char_boundary(max_bytes));
        }
    }
    value
}

pub(super) fn scrub(value: Value) -> Value {
    match value {
        Value::Object(fields) => Value::Object(
            fields
                .into_iter()
                .map(|(key, value)| {
                    let value = if SECRET_KEY.is_match(&key) {
                        Value::String(REDACTED.into())
                    } else {
                        scrub(value)
                    };
                    (text(&key), value)
                })
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.into_iter().map(scrub).collect()),
        Value::String(value) => Value::String(bound(&value, 4096, false)),
        value => value,
    }
}
