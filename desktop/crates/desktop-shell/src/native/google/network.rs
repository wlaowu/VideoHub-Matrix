// This adapter is used only by GoogleHttp, never by platform/AI/download transports.
pub(super) fn effective_proxy(explicit: &str) -> String {
    choose_proxy(explicit, system_proxy)
}
fn choose_proxy(explicit: &str, system: impl FnOnce() -> Option<String>) -> String {
    if explicit.is_empty() {
        system().unwrap_or_default()
    } else {
        explicit.into()
    }
}

fn static_proxy(enabled: bool, value: &str) -> Option<String> {
    if !enabled {
        return None;
    }
    let value = if value.contains('=') {
        let entries: std::collections::BTreeMap<_, _> = value
            .split(';')
            .filter_map(|entry| entry.trim().split_once('='))
            .collect();
        entries
            .get("https")
            .filter(|v| !v.trim().is_empty())
            .or_else(|| entries.get("http"))
            .copied()
            .unwrap_or_default()
    } else {
        value
    };
    let value = value.trim();
    let address = if value.contains("://") {
        value.to_owned()
    } else {
        format!("http://{value}")
    };
    let parsed = url::Url::parse(&address).ok()?;
    let authority = address.split_once("://")?.1.split('/').next()?;
    let port = authority.rsplit_once(':')?.1.parse::<u16>().ok()?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || port == 0
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.path() != "/"
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return None;
    }
    Some(address)
}

#[cfg(windows)]
fn system_proxy() -> Option<String> {
    use windows_sys::Win32::System::Registry::{
        HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ, RegGetValueW,
    };
    fn read(name: &str, flags: u32, maximum: u32) -> Option<Vec<u8>> {
        let key: Vec<_> = "Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let name: Vec<_> = name.encode_utf16().chain(Some(0)).collect();
        let mut size = 0;
        // Query then bounded read. Type/length changes fail closed to the documented direct fallback.
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                name.as_ptr(),
                flags,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                &mut size,
            )
        };
        if status != 0 || size == 0 || size > maximum {
            return None;
        }
        let mut bytes = vec![0; size as usize];
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                key.as_ptr(),
                name.as_ptr(),
                flags,
                std::ptr::null_mut(),
                bytes.as_mut_ptr().cast(),
                &mut size,
            )
        };
        if status != 0 || size as usize > bytes.len() {
            return None;
        }
        bytes.truncate(size as usize);
        Some(bytes)
    }
    let enabled: [u8; 4] = read("ProxyEnable", RRF_RT_REG_DWORD, 4)?.try_into().ok()?;
    if u32::from_le_bytes(enabled) == 0 {
        return None;
    }
    let bytes = read("ProxyServer", RRF_RT_REG_SZ, 8192)?;
    if bytes.len() % 2 != 0 {
        return None;
    }
    let words: Vec<_> = bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|v| u16::from_le_bytes([v[0], v[1]]))
        .take_while(|v| *v != 0)
        .collect();
    static_proxy(true, &String::from_utf16(&words).ok()?)
}
#[cfg(not(windows))]
fn system_proxy() -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_proxy_never_reads_or_modifies_system_settings() {
        assert_eq!(
            choose_proxy("http://127.0.0.1:7890", || panic!("must not read system")),
            "http://127.0.0.1:7890"
        );
        assert_eq!(
            choose_proxy("", || Some("http://system.test:8080".into())),
            "http://system.test:8080"
        );
        assert_eq!(choose_proxy("", || None), "");
    }
    #[test]
    fn windows_static_proxy_selects_https_then_http_and_rejects_unsupported_configurations() {
        assert_eq!(
            static_proxy(true, "http=localhost:8000;https=127.0.0.1:9000"),
            Some("http://127.0.0.1:9000".into())
        );
        assert_eq!(
            static_proxy(true, "https=;http=127.0.0.1:80"),
            Some("http://127.0.0.1:80".into())
        );
        assert_eq!(
            static_proxy(true, "https://localhost:443"),
            Some("https://localhost:443".into())
        );
        for value in [
            "",
            "proxy.test",
            "socks=127.0.0.1:1080",
            "socks5://127.0.0.1:1080",
            "http://user:password@127.0.0.1:9000",
            "http://127.0.0.1:0",
            "http://127.0.0.1:99999",
            "http://127.0.0.1:7890/path",
        ] {
            assert!(static_proxy(true, value).is_none(), "{value}");
        }
        assert!(static_proxy(false, "127.0.0.1:9000").is_none());
    }
}
