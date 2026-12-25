use super::request::Request;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Map, Value};
use std::io::Read;
use videobuddy_youtube_core::local_ai::{Error, MAX_IMAGE_REQUEST, Result};

fn invalid() -> Error {
    Error::new("invalid_multipart", "参考图请求含有重复或无效字段。", 400)
}
fn parameters(value: &str) -> Result<Vec<(String, String)>> {
    let mut parts = Vec::new();
    let mut token = String::new();
    let mut quoted = false;
    let mut escaped = false;
    for c in value.chars() {
        if escaped {
            token.push(c);
            escaped = false;
        } else if quoted && c == '\\' {
            escaped = true;
        } else if c == '"' {
            quoted = !quoted;
        } else if c == ';' && !quoted {
            parts.push(std::mem::take(&mut token));
        } else {
            token.push(c);
        }
    }
    if quoted || escaped {
        return Err(invalid());
    }
    parts.push(token);
    parts
        .into_iter()
        .skip(1)
        .map(|p| {
            let (k, v) = p.split_once('=').ok_or_else(invalid)?;
            Ok((k.trim().to_ascii_lowercase(), v.trim().into()))
        })
        .collect()
}
fn decode(bytes: &[u8], encoding: &str) -> Result<Vec<u8>> {
    if encoding.eq_ignore_ascii_case("base64") {
        return STANDARD
            .decode(
                bytes
                    .iter()
                    .copied()
                    .filter(|b| !b.is_ascii_whitespace())
                    .collect::<Vec<_>>(),
            )
            .map_err(|_| invalid());
    }
    if !encoding.eq_ignore_ascii_case("quoted-printable") {
        return Ok(bytes.to_vec());
    }
    let mut result = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'=' {
            if bytes.get(i + 1) == Some(&b'\n') {
                i += 2;
                continue;
            }
            if bytes.get(i + 1..i + 3) == Some(b"\r\n") {
                i += 3;
                continue;
            }
            let pair = bytes.get(i + 1..i + 3).ok_or_else(invalid)?;
            let hex = std::str::from_utf8(pair).map_err(|_| invalid())?;
            result.push(u8::from_str_radix(hex, 16).map_err(|_| invalid())?);
            i += 3;
        } else {
            result.push(bytes[i]);
            i += 1;
        }
    }
    Ok(result)
}
pub(super) fn read(request: &Request, reader: &mut impl Read) -> Result<(Value, Vec<u8>)> {
    let content_type = request.single("content-type").unwrap_or("");
    if !content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .eq_ignore_ascii_case("multipart/form-data")
    {
        return Err(Error::new(
            "multipart_required",
            "参考图请求需要 multipart/form-data。",
            415,
        ));
    }
    let params = parameters(content_type)?;
    let boundaries: Vec<_> = params.iter().filter(|(k, _)| k == "boundary").collect();
    if boundaries.len() != 1 || boundaries[0].1.is_empty() || boundaries[0].1.contains(['\r', '\n'])
    {
        return Err(invalid());
    }
    let delimiter = format!("--{}", boundaries[0].1).into_bytes();
    let raw = request.raw_body(reader, MAX_IMAGE_REQUEST)?;
    let mut markers = Vec::new();
    let mut offset = 0;
    for line in raw.split_inclusive(|b| *b == b'\n') {
        let trimmed = line.trim_ascii_end();
        if trimmed == delimiter
            || (trimmed.starts_with(&delimiter) && trimmed.get(delimiter.len()..) == Some(b"--"))
        {
            markers.push((
                offset,
                offset + line.len(),
                trimmed.len() == delimiter.len() + 2,
            ));
        }
        offset += line.len();
    }
    if markers.len() < 2 || markers[0].2 || !markers.last().is_some_and(|m| m.2) {
        return Err(invalid());
    }
    let mut fields = Map::new();
    let mut reference = None;
    for (index, pair) in markers.windows(2).enumerate() {
        if index >= 8 || pair[0].2 {
            return Err(invalid());
        }
        let mut part = &raw[pair[0].1..pair[1].0];
        if part.ends_with(b"\r\n") {
            part = &part[..part.len() - 2];
        } else if part.ends_with(b"\n") {
            part = &part[..part.len() - 1];
        }
        let mut headers = [httparse::EMPTY_HEADER; 32];
        let (start, headers) =
            match httparse::parse_headers(part, &mut headers).map_err(|_| invalid())? {
                httparse::Status::Complete(value) => value,
                _ => return Err(invalid()),
            };
        let header = |name: &str| -> Result<&str> {
            let values: Vec<_> = headers
                .iter()
                .filter(|h| h.name.eq_ignore_ascii_case(name))
                .collect();
            if values.len() > 1 {
                return Err(invalid());
            }
            values.first().map_or(Ok(""), |h| {
                std::str::from_utf8(h.value).map_err(|_| invalid())
            })
        };
        if header("content-type")?
            .trim_start()
            .to_ascii_lowercase()
            .starts_with("multipart/")
        {
            return Err(invalid());
        }
        let params = parameters(header("content-disposition")?)?;
        let names: Vec<_> = params.iter().filter(|(k, _)| k == "name").collect();
        if names.len() != 1 || names[0].1.is_empty() {
            return Err(invalid());
        }
        let name = &names[0].1;
        if fields.contains_key(name) || name == "image" && reference.is_some() {
            return Err(invalid());
        }
        let value = decode(&part[start..], header("content-transfer-encoding")?)?;
        if name == "image" {
            reference = Some(value);
        } else {
            if value.is_empty() || value.len() > 100000 {
                return Err(invalid());
            }
            fields.insert(
                name.clone(),
                Value::String(String::from_utf8(value).map_err(|_| invalid())?),
            );
        }
    }
    Ok((
        Value::Object(fields),
        reference.ok_or_else(|| Error::new("reference_required", "请选择原剧参考图。", 400))?,
    ))
}
