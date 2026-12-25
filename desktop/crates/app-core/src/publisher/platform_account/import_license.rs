use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct FileEnvelope {
    format: String,
    payload: String,
    signature: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Activation {
    id: String,
    product: String,
    device_limit: u8,
    already_activated: bool,
}

impl DesktopAccount {
    pub(in crate::publisher) fn import_license(
        &self,
        content: &str,
        session_scope: &str,
    ) -> Result<AccountStatus> {
        let content = content.trim_start_matches('\u{feff}');
        if content.is_empty() || content.len() > 16384 {
            return Err(invalid_file());
        }
        let file: FileEnvelope = serde_json::from_str(content).map_err(|_| invalid_file())?;
        if file.format != "videobuddy-license"
            || file.payload.is_empty()
            || file.signature.is_empty()
        {
            return Err(invalid_file());
        }
        let mut s = self.lock()?;
        let record = Self::session(&s)?.clone();
        if resources::scope(&record, &s) != session_scope {
            return Err(Error::business(
                "license_account_changed",
                "当前登录已变化，请在本账号重新选择授权文件。",
            ));
        }
        let reply = self
            .gateway
            .request(
                &record.origin,
                &s.preferences.proxy,
                "POST",
                "/products/publisher/license/activate",
                Some(&json!({"content":content})),
                Some(&record.token),
            )
            .map_err(|_| unconfirmed())?;
        if reply.status == 404 {
            return Err(Error::business(
                "PRODUCT_LICENSE_UNAVAILABLE",
                "平台尚未提供 Publisher 授权文件导入，请联系服务提供方更新。",
            ));
        }
        if reply.status >= 500
            && reply.body.get("code").and_then(Value::as_str) != Some("PRODUCT_LICENSE_UNAVAILABLE")
        {
            return Err(unconfirmed());
        }
        if reply.status < 300
            && (reply.status != 200 || reply.body.get("licenseVersion") != Some(&json!(1)))
        {
            return Err(protocol_error());
        }
        let data = checked_reply(reply)?;
        let snapshot = checked_snapshot(data.get("snapshot").cloned().ok_or_else(protocol_error)?)?;
        let activation: Activation =
            serde_json::from_value(data.get("license").cloned().ok_or_else(protocol_error)?)
                .map_err(|_| protocol_error())?;
        if snapshot.account.id != record.snapshot.account.id
            || snapshot.session.id != record.snapshot.session.id
            || activation.id.is_empty()
            || activation.product != "videobuddy-publisher"
            || activation.device_limit != 1
            || !snapshot.access.can_start
        {
            return Err(protocol_error());
        }
        let next = SessionRecord { snapshot, ..record };
        self.save_session(Some(next.clone()))?;
        s.record = Some(next);
        s.online = true;
        s.verified_at = now();
        s.message = if activation.already_activated {
            "已核对原授权，重复导入不会延长有效期。"
        } else {
            "授权文件已激活，发布权限已更新。"
        }
        .into();
        self.status_of(&s)
    }
}

fn invalid_file() -> Error {
    Error::business(
        "LICENSE_FILE_INVALID",
        "请选择有效的 LIC 授权文件，最大 16 KiB。",
    )
}

fn unconfirmed() -> Error {
    Error::business(
        "license_import_unconfirmed",
        "尚未确认授权激活结果，请保留原文件并重新导入核对；重复导入不会延长有效期。",
    )
}
