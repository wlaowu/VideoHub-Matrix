use super::{Error, Path, Result, fs, invalid, secure};
use std::io::{Read, Write};

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const HEADER: &str = "# Netscape HTTP Cookie File";

pub(super) fn import(path: &Path) -> Result<String> {
    let unreadable = || {
        Error::business(
            "cookie_file_invalid",
            "请选择本机的 Netscape 格式 cookies.txt 文件，大小不超过 2 MiB。",
        )
    };
    if !super::disk_path(path)
        || !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("txt"))
    {
        return Err(unreadable());
    }
    secure::reject_link(path).map_err(|_| unreadable())?;
    let file = fs::File::open(path).map_err(|_| unreadable())?;
    if !file
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() <= MAX_BYTES)
    {
        return Err(unreadable());
    }
    let mut text = String::new();
    file.take(MAX_BYTES + 1)
        .read_to_string(&mut text)
        .map_err(|_| unreadable())?;
    if text.len() as u64 > MAX_BYTES {
        return Err(unreadable());
    }
    normalized(&text).map_err(|_| {
        Error::business(
            "cookie_file_invalid",
            "未找到有效的 YouTube 登录记录。请选择未过期的 Netscape 格式 cookies.txt 文件。",
        )
    })
}

// Accept the two standard headers and HttpOnly records. Discard unrelated sites,
// comments and expired records before encryption. Never return a raw parser error.
pub(super) fn normalized(text: &str) -> Result<String> {
    let mut lines = text.trim_start_matches('\u{feff}').lines();
    if !matches!(lines.next(), Some(HEADER | "# HTTP Cookie File")) {
        return Err(invalid());
    }
    let now = chrono::Utc::now().timestamp();
    let mut output = format!("{HEADER}\n\n");
    let mut login = false;
    for line in lines {
        let line = line.strip_prefix("#HttpOnly_").unwrap_or(line);
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let fields: Vec<_> = line.splitn(7, '\t').collect();
        let [domain, subdomains, path, secure, expiry, name, value] = fields[..] else {
            return Err(invalid());
        };
        if !matches!(
            domain,
            ".youtube.com" | "youtube.com" | "www.youtube.com" | ".www.youtube.com"
        ) {
            continue;
        }
        if subdomains
            != if domain.starts_with('.') {
                "TRUE"
            } else {
                "FALSE"
            }
            || !matches!(secure, "TRUE" | "FALSE")
            || !path.starts_with('/')
            || name.is_empty()
            || name.contains([';', '=', ' '])
            || fields
                .iter()
                .any(|field| field.chars().any(char::is_control))
        {
            return Err(invalid());
        }
        // Netscape exports use unsigned decimal Unix seconds (0 is session-only).
        // Reject timestamps beyond year 9999 rather than treating milliseconds
        // from an expired browser record as a far-future expiry.
        let seconds = expiry.parse::<i64>().map_err(|_| invalid())?;
        if !expiry.bytes().all(|b| b.is_ascii_digit()) || seconds > 253_402_300_799 {
            return Err(invalid());
        }
        if (seconds != 0 && seconds <= now) || value.is_empty() {
            continue;
        }
        login |= matches!(name, "SAPISID" | "__Secure-1PAPISID" | "__Secure-3PAPISID")
            && path == "/"
            && (domain.starts_with('.') || domain == "www.youtube.com");
        output.push_str(line);
        output.push('\n');
    }
    if !login {
        return Err(invalid());
    }
    Ok(output)
}

fn scratch() -> Result<std::path::PathBuf> {
    let instance = if cfg!(feature = "native-verification") {
        "verification"
    } else if cfg!(feature = "qa-installation") {
        "installed"
    } else {
        "development"
    };
    Ok(dirs::data_local_dir()
        .ok_or_else(invalid)?
        .join("VideoHub/DownloadJars")
        .join(instance))
}

// The caller owns the matching single-instance guard. Clean only our exact private
// temporary names left by an interrupted process. Never recurse into any directory.
pub(super) fn collect_stale(directory: &Path) -> Result<()> {
    secure::reject_link(directory)?;
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.into()),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        if name
            .to_str()
            .and_then(|name| name.strip_prefix("vh-"))
            .and_then(|rest| rest.strip_suffix(".jar"))
            .is_some_and(|token| {
                token.len() == 24 && token.bytes().all(|c| c.is_ascii_alphanumeric())
            })
            && entry.file_type()?.is_file()
            && secure::reject_link(&entry.path()).is_ok()
        {
            fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

pub(crate) fn cleanup() -> Result<()> {
    collect_stale(&scratch()?)
}

pub(super) fn temporary(text: &str) -> Result<tempfile::NamedTempFile> {
    let filtered = normalized(text)?;
    let directory = scratch()?;
    secure::reject_link(&directory)?;
    fs::create_dir_all(&directory)?;
    secure::reject_link(&directory)?;
    let mut file = tempfile::Builder::new()
        .prefix("vh-")
        .rand_bytes(24)
        .suffix(".jar")
        .tempfile_in(directory)?;
    file.write_all(filtered.as_bytes())?;
    file.flush()?;
    Ok(file)
}
