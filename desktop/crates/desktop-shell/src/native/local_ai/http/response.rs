use serde_json::Value;
use std::io::Write;
use videobuddy_youtube_core::local_ai::Result;
pub(super) fn headers(
    output: &mut impl Write,
    status: u16,
    content_type: &str,
    length: Option<usize>,
    cookie: Option<&str>,
) -> Result<()> {
    write!(
        output,
        "HTTP/1.1 {status} Result\r\nContent-Type: {content_type}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'\r\nConnection: close\r\n"
    )?;
    if let Some(length) = length {
        write!(output, "Content-Length: {length}\r\n")?;
    }
    if let Some(cookie) = cookie {
        write!(output, "Set-Cookie: {cookie}\r\n")?;
    }
    output.write_all(b"\r\n")?;
    Ok(())
}
pub(super) fn bytes(
    output: &mut impl Write,
    status: u16,
    content_type: &str,
    bytes: &[u8],
    cookie: Option<&str>,
) -> Result<()> {
    headers(output, status, content_type, Some(bytes.len()), cookie)?;
    output.write_all(bytes)?;
    output.flush()?;
    Ok(())
}
pub(super) fn json(
    output: &mut impl Write,
    status: u16,
    value: &Value,
    cookie: Option<&str>,
) -> Result<()> {
    bytes(
        output,
        status,
        "application/json; charset=utf-8",
        &serde_json::to_vec(value)?,
        cookie,
    )
}
pub(super) fn event(output: &mut impl Write, value: &Value) -> Result<()> {
    output.write_all(b"data: ")?;
    serde_json::to_writer(&mut *output, value)?;
    output.write_all(b"\n\n")?;
    output.flush()?;
    Ok(())
}
