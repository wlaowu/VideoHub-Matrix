use std::io::Read;
use videobuddy_youtube_core::publisher::{Error, Result};

pub(super) fn comment(bytes: &[u8]) -> Result<Option<Vec<u8>>> {
    let mut result = None;
    if bytes.starts_with(&[0xff, 0xd8]) {
        let mut offset = 2;
        while bytes.get(offset) == Some(&0xff) {
            while bytes.get(offset) == Some(&0xff) {
                offset += 1;
            }
            let Some(marker) = bytes.get(offset).copied() else {
                break;
            };
            offset += 1;
            if matches!(marker, 0xda | 0xd9) {
                break;
            }
            let Some(length) = bytes.get(offset..offset + 2) else {
                break;
            };
            let length = usize::from(u16::from_be_bytes([length[0], length[1]]));
            if length < 2 {
                break;
            }
            let Some(data) = bytes.get(offset + 2..offset + length) else {
                break;
            };
            if marker == 0xfe {
                result = Some(data.to_vec());
            }
            offset += length;
        }
    } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        let mut offset = 8;
        while let Some(header) = bytes.get(offset..offset + 8) {
            let length = u32::from_be_bytes([header[0], header[1], header[2], header[3]]) as usize;
            let Some(data) = bytes.get(offset + 8..offset + 8 + length) else {
                break;
            };
            let kind = &header[4..8];
            if matches!(kind, b"tEXt" | b"zTXt" | b"iTXt")
                && let Some((key, tail)) = separate(data)
                && key == b"comment"
            {
                let value = match kind {
                    b"tEXt" => Some(latin1(tail)),
                    b"zTXt" if tail.first() == Some(&0) => Some(latin1(&inflate(&tail[1..])?)),
                    b"iTXt" if tail.len() >= 2 && tail[1] == 0 => {
                        if let Some((_, rest)) = separate(&tail[2..])
                            && let Some((_, text)) = separate(rest)
                        {
                            let text = if tail[0] == 1 {
                                inflate(text)?
                            } else {
                                text.to_vec()
                            };
                            String::from_utf8(text).ok().map(String::into_bytes)
                        } else {
                            None
                        }
                    }
                    _ => None,
                };
                if value.is_some() {
                    result = value;
                }
            }
            offset += length + 12;
        }
    }
    Ok(result)
}
fn separate(bytes: &[u8]) -> Option<(&[u8], &[u8])> {
    let split = bytes.iter().position(|b| *b == 0)?;
    Some((&bytes[..split], &bytes[split + 1..]))
}
fn latin1(bytes: &[u8]) -> Vec<u8> {
    bytes
        .iter()
        .map(|b| char::from(*b))
        .collect::<String>()
        .into_bytes()
}
fn inflate(bytes: &[u8]) -> Result<Vec<u8>> {
    let mut output = Vec::new();
    flate2::read::ZlibDecoder::new(bytes)
        .take(1_048_577)
        .read_to_end(&mut output)
        .map_err(|_| Error::business("image_invalid", "图片附加文本无效。"))?;
    if output.len() > 1_048_576 {
        return Err(Error::business("image_invalid", "图片附加文本过大。"));
    }
    Ok(output)
}
