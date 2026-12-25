use std::time::Duration;

pub(super) fn system_route(address: &url::Url) -> windows::core::Result<Option<String>> {
    use windows::{Foundation::Uri, Networking::Connectivity::NetworkInformation};
    use windows_sys::Win32::Foundation::{ERROR_NETWORK_UNREACHABLE, ERROR_TIMEOUT};
    let uri = Uri::CreateUri(&address.as_str().into())?;
    let operation = NetworkInformation::GetProxyConfigurationAsync(&uri)?;
    let (sender, receiver) = std::sync::mpsc::channel();
    operation.when(move |result| {
        let _ = sender.send(result);
    })?;
    let route = receiver
        .recv_timeout(Duration::from_secs(12))
        .map_err(|_| {
            let _ = operation.Cancel();
            windows::core::HRESULT::from_win32(ERROR_TIMEOUT)
        })??;
    let proxies = route.ProxyUris()?;
    if proxies.Size()? > 0 {
        Ok(Some(proxies.GetAt(0)?.AbsoluteUri()?.to_string()))
    } else if route.CanConnectDirectly()? {
        Ok(None)
    } else {
        Err(windows::core::HRESULT::from_win32(ERROR_NETWORK_UNREACHABLE).into())
    }
}
