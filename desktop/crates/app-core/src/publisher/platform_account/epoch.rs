// Compatibility for the documented Python 3.12 datetime.fromisoformat expiry contract.
// It accepts basic/week dates and fractional offsets, not just RFC 3339.
use time::{Date, Month, Weekday};

fn digits(value: &[char]) -> Option<u32> {
    if value.is_empty() || !value.iter().all(char::is_ascii_digit) {
        return None;
    }
    Some(
        value
            .iter()
            .fold(0, |n, c| n * 10 + (*c as u32 - '0' as u32)),
    )
}

fn separator(value: &[char]) -> Option<usize> {
    if value.len() < 8 {
        return None;
    }
    if value[4] == '-' {
        if value[5] != 'W' {
            return Some(10);
        }
        if value.get(8) == Some(&'-') {
            if value.get(10).is_some_and(char::is_ascii_digit) {
                Some(8)
            } else {
                Some(10)
            }
        } else {
            Some(8)
        }
    } else if value[4] == 'W' {
        let end = (7..value.len())
            .find(|&n| !value[n].is_ascii_digit())
            .unwrap_or(value.len());
        Some(if end < 9 {
            end
        } else if end % 2 == 0 {
            7
        } else {
            8
        })
    } else {
        Some(8)
    }
}

fn date(value: &[char]) -> Option<Date> {
    let year = digits(value.get(..4)?)? as i32;
    if !(1..=9999).contains(&year) {
        return None;
    }
    let dashed = value.get(4) == Some(&'-');
    let mut cursor = if dashed { 5 } else { 4 };
    if value.get(cursor) == Some(&'W') {
        cursor += 1;
        let week = digits(value.get(cursor..cursor + 2)?)? as u8;
        cursor += 2;
        let day = if cursor == value.len() {
            1
        } else {
            if dashed {
                if value.get(cursor) != Some(&'-') {
                    return None;
                }
                cursor += 1;
            }
            if cursor + 1 != value.len() {
                return None;
            }
            digits(value.get(cursor..cursor + 1)?)?
        };
        let weekday = [
            Weekday::Monday,
            Weekday::Tuesday,
            Weekday::Wednesday,
            Weekday::Thursday,
            Weekday::Friday,
            Weekday::Saturday,
            Weekday::Sunday,
        ]
        .get(day.checked_sub(1)? as usize)?;
        Date::from_iso_week_date(year, week, *weekday)
            .ok()
            .filter(|d| (1..=9999).contains(&d.year()))
    } else {
        let month = digits(value.get(cursor..cursor + 2)?)? as u8;
        cursor += 2;
        if dashed {
            if value.get(cursor) != Some(&'-') {
                return None;
            }
            cursor += 1;
        }
        if cursor + 2 != value.len() {
            return None;
        }
        let day = digits(value.get(cursor..cursor + 2)?)? as u8;
        Date::from_calendar_date(year, Month::try_from(month).ok()?, day).ok()
    }
}

fn clock(value: &[char], followed_by_offset: bool) -> Option<[u32; 4]> {
    let mut fields = [0; 4];
    let colon = value.get(2) == Some(&':');
    let mut cursor = 0;
    for field in fields.iter_mut().take(3) {
        *field = digits(value.get(cursor..cursor + 2)?)?;
        cursor += 2;
        if cursor == value.len() || matches!(value.get(cursor), Some('.' | ',')) {
            break;
        }
        if cursor >= if colon { 8 } else { 6 } {
            break;
        }
        if colon {
            if value.get(cursor) != Some(&':') {
                return None;
            }
            cursor += 1;
        }
    }
    if cursor < value.len() {
        if !matches!(value.get(cursor), Some('.' | ',')) {
            return None;
        }
        let fraction = &value[cursor + 1..];
        if fraction.is_empty() && followed_by_offset {
            return Some(fields);
        }
        if fraction.is_empty() || !fraction.iter().all(char::is_ascii_digit) {
            return None;
        }
        let width = fraction.len().min(6);
        fields[3] = digits(&fraction[..width])? * 10_u32.pow((6 - width) as u32);
    }
    Some(fields)
}

pub(super) fn parse(value: &str) -> Option<f64> {
    let value: Vec<_> = value.replace('Z', "+00:00").chars().collect();
    let split = separator(&value)?;
    let date = date(value.get(..split)?)?;
    let time = value.get(split + 1..)?;
    let zone = time.iter().position(|c| matches!(c, '+' | '-'))?;
    let fields = clock(&time[..zone], true)?;
    let offset = clock(&time[zone + 1..], false)?;
    if fields[0] > 23 || fields[1] > 59 || fields[2] > 59 {
        return None;
    }
    let offset_seconds = offset[0] * 3600 + offset[1] * 60 + offset[2];
    let offset_micros = if offset_seconds == 0 { 0 } else { offset[3] };
    let offset_total = i64::from(offset_seconds) * 1_000_000 + i64::from(offset_micros);
    if offset_total >= 86_400_000_000 {
        return None;
    }
    let seconds = date.midnight().assume_utc().unix_timestamp()
        + i64::from(fields[0] * 3600 + fields[1] * 60 + fields[2]);
    let micros = seconds * 1_000_000 + i64::from(fields[3])
        - if time[zone] == '-' {
            -offset_total
        } else {
            offset_total
        };
    Some(micros as f64 / 1_000_000.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn original_expiry_variants_and_rejections_match() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../contracts/fixtures/platform-epoch-python312.json"
        )))
        .unwrap();
        for case in cases {
            let input = case["input"].as_str().unwrap();
            let expected = case["output"].as_f64();
            let actual = parse(input);
            assert_eq!(actual, expected, "expiry {input:?}");
        }
    }
}
