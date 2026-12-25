// Compare explicit quantities, not isolated digit matches in episode numbers,
// dates, resolutions, URLs or channel advertising.
use super::{OnceLock, Regex, Result, SourceMetadata, folded, invalid, traditional};
use std::collections::HashSet;

fn number(raw: &str) -> Option<u32> {
    if let Ok(n) = raw.parse() {
        return Some(n);
    }
    let small = [
        "zero",
        "one",
        "two",
        "three",
        "four",
        "five",
        "six",
        "seven",
        "eight",
        "nine",
        "ten",
        "eleven",
        "twelve",
        "thirteen",
        "fourteen",
        "fifteen",
        "sixteen",
        "seventeen",
        "eighteen",
        "nineteen",
    ];
    let tens = [
        "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety",
    ];
    if let Some(i) = small.iter().position(|s| *s == raw) {
        return Some(i as u32);
    }
    if matches!(raw, "hundred" | "one hundred") {
        return Some(100);
    }
    if raw.is_ascii() {
        let (first, last) = raw.split_once([' ', '-']).unwrap_or((raw, "zero"));
        let high = tens.iter().position(|s| *s == first)? as u32;
        let low = small[..10].iter().position(|s| *s == last)? as u32;
        return Some((high + 2) * 10 + low);
    }
    let mut value = 0;
    let mut digit = None;
    let mut last_scale = 10000;
    for c in raw.chars() {
        let scale = match c {
            '十' => 10,
            '百' => 100,
            '千' => 1000,
            _ => {
                let n = match c {
                    '兩' => 2,
                    _ => "零一二三四五六七八九".chars().position(|x| x == c)? as u32,
                };
                if digit.replace(n).is_some_and(|n| n != 0) {
                    return None;
                }
                continue;
            }
        };
        if scale >= last_scale {
            return None;
        }
        last_scale = scale;
        value += scale * digit.take().unwrap_or(1);
    }
    Some(value + digit.unwrap_or(0))
}

fn unit(s: &str) -> &str {
    match s {
        "years" | "year" | "年" => "year",
        "years old" | "year old" | "year-old" | "years-old" | "歲" => "age",
        "months" | "month" | "個月" | "月" => "month",
        "days" | "day" | "天" | "日" => "day",
        "brides" | "bride" | "新娘" => "bride",
        "grooms" | "groom" | "新郎" => "groom",
        "wives" | "wife" | "妻子" => "wife",
        "children" | "child" | "孩子" => "child",
        "husbands" | "husband" | "丈夫" => "husband",
        "people" | "person" | "人" => "person",
        "dollars" | "dollar" | "美元" => "dollar",
        v => v,
    }
}
fn measures(text: &str, check: bool) -> Result<HashSet<(u32, String)>> {
    static Q: OnceLock<Regex> = OnceLock::new();
    static NOISE: OnceLock<Regex> = OnceLock::new();
    let text = traditional(&folded(text)).to_ascii_lowercase();
    let noise=NOISE.get_or_init(||Regex::new(r"https?://\S+|\b(?:ep(?:isodes?)?|part|season)\s*[.:#-]?\s*\d+(?:\s*[-–]\s*\d+)?|第\s*\d+\s*[集話]|\d{4}[-./]\d{1,2}[-./]\d{1,2}|\b(?:1080|720|2160)p\b|(?:發布|上架|uploaded|published)\s*(?:on|於|in)?\s*[0-9]{4}年?").unwrap());
    if check && noise.is_match(&text) {
        return Err(invalid("压字中请勿使用集数或发布信息。"));
    }
    let text = noise.replace_all(&text, " ");
    let re=Q.get_or_init(||Regex::new(concat!(
        r"(?P<n>[0-9]+|[零一二兩三四五六七八九十百千]+|\b(?:one hundred|hundred|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)\b)",
        r"(?:[\s-]*(?:名|位|個)?(?P<u>歲|個月|年|月|日|天|億|萬|美元|元|新娘|新郎|妻子|丈夫|孩子|人|(?:years?[ -]old|years?|months?|days?|brides?|grooms?|wives|wife|children|child|husbands?|people|person|dollars?|million|billion|thousand)\b))?"
    )).unwrap());
    let mut facts = HashSet::new();
    for cap in re.captures_iter(&text) {
        let raw = &cap["n"];
        let digits = raw.as_bytes()[0].is_ascii_digit();
        let measure = cap.name("u").map(|v| unit(v.as_str()));
        let Some(value) = number(raw) else { continue };
        let year = digits
            && raw.len() == 4
            && (1000..=2999).contains(&value)
            && matches!(measure, None | Some("year"));
        let kind = if year {
            "date"
        } else if let Some(v) = measure {
            v
        } else {
            if digits && check {
                return Err(invalid("封面数字缺少明确单位，请核对原片资料。"));
            }
            continue;
        };
        if digits && raw.len() > 1 && raw.starts_with('0') {
            if check {
                return Err(invalid("压字中的数字格式不明确。"));
            }
            continue;
        }
        facts.insert((value, kind.to_owned()));
    }
    Ok(facts)
}
pub(super) fn validate(words: &str, source: &SourceMetadata) -> Result<()> {
    let claims = measures(words, true)?;
    if claims.is_empty() {
        return Ok(());
    }
    let mut facts = HashSet::new();
    for v in [&source.title, &source.description].into_iter().flatten() {
        facts.extend(measures(v, false)?)
    }
    if !claims.is_subset(&facts) {
        return Err(invalid(
            "压字中的年份、数量或单位缺少原片依据，请核对文字。",
        ));
    }
    Ok(())
}
