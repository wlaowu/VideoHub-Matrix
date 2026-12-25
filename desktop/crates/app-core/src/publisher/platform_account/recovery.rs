use super::*;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RecoveryCredentials {
    pub email: String,
    pub password: String,
    pub session_scope: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RecoveryConfirmation {
    pub credentials: RecoveryCredentials,
    pub revision: String,
    pub operation_id: String,
    pub code: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct LicenseStatus {
    pub account_id: String,
    pub session_id: String,
    pub reason: LicenseReason,
    pub expires_at: Option<String>,
    pub recovery_available: bool,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum LicenseReason {
    Available,
    Operator,
    Registered,
    Expired,
    Suspended,
    Revoked,
    DeviceMismatch,
    Unmanaged,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct RecoveryCode {
    revision: String,
    expires_at: Option<String>,
    delivery: String,
    retry_after_seconds: u32,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Confirmed {
    account_id: String,
    product_id: String,
    status: String,
    expires_at: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryResult {
    pub logged_in: bool,
    pub expires_at: Option<String>,
    pub message: String,
}

fn hex_revision(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl DesktopAccount {
    fn recovery_body(&self, state: &State, input: &RecoveryCredentials) -> Result<Value> {
        let email = input.email.trim().to_lowercase();
        if email.len() > 254
            || !email.contains('@')
            || input.password.is_empty()
            || input.password.chars().count() > 128
        {
            return Err(Error::business(
                "INPUT_INVALID",
                "请输入正确的账号邮箱和密码。",
            ));
        }
        if self.status_of(state)?.session_scope != input.session_scope
            || state
                .record
                .as_ref()
                .is_some_and(|r| r.snapshot.account.email.to_lowercase() != email)
        {
            return Err(Error::business(
                "license_account_changed",
                "当前账号已变化，请重新打开恢复授权。",
            ));
        }
        Ok(json!({"email":email,"password":input.password,
            "installationId":state.preferences.installation_id,"platform":"windows",
            "appVersion":CLIENT_COMPATIBILITY_VERSION}))
    }

    fn recovery_request(
        &self,
        state: &State,
        method: &str,
        path: &str,
        body: Option<&Value>,
        token: Option<&str>,
    ) -> Result<Value> {
        let reply = self.gateway.request(
            &state.preferences.origin,
            &state.preferences.proxy,
            method,
            path,
            body,
            token,
        )?;
        if reply.status == 404 {
            return Err(Error::business(
                "license_recovery_unsupported",
                "服务尚未开放自助恢复，请稍后更新服务后重试。",
            ));
        }
        if reply.status == 200 {
            let fields = [
                "protocolVersion",
                "productsVersion",
                "recoveryVersion",
                "profile",
                "requestId",
                "data",
            ];
            let expected_profile = if state.preferences.origin == DEFAULT_ORIGIN {
                "production"
            } else {
                &state.preferences.resource_profile
            };
            if !reply.body.as_object().is_some_and(|v| {
                v.len() == fields.len() && fields.iter().all(|k| v.contains_key(*k))
            }) || reply.body["recoveryVersion"] != 1
                || reply.body["profile"] != expected_profile
                || !reply.body["requestId"]
                    .as_str()
                    .is_some_and(|v| !v.is_empty() && v.len() <= 128)
            {
                return Err(protocol_error());
            }
        } else if reply.status < 300 {
            return Err(protocol_error());
        }
        checked_reply(reply)
    }

    pub(in crate::publisher) fn license_status(&self) -> Result<LicenseStatus> {
        let state = self.lock()?;
        let record = Self::session(&state)?;
        let value = self.recovery_request(
            &state,
            "GET",
            "/products/publisher/license/status",
            None,
            Some(&record.token),
        )?;
        let result: LicenseStatus = serde_json::from_value(value).map_err(|_| protocol_error())?;
        if result.account_id != record.snapshot.account.id
            || result.session_id != record.snapshot.session.id
        {
            return Err(protocol_error());
        }
        if let Some(expiry) = &result.expires_at {
            epoch(expiry)?;
        }
        if result.recovery_available
            && !matches!(
                result.reason,
                LicenseReason::Available | LicenseReason::DeviceMismatch
            )
        {
            return Err(protocol_error());
        }
        Ok(result)
    }

    pub(in crate::publisher) fn recovery_code(
        &self,
        input: &RecoveryCredentials,
    ) -> Result<RecoveryCode> {
        let state = self.lock()?;
        let body = self.recovery_body(&state, input)?;
        let data = self.recovery_request(
            &state,
            "POST",
            "/products/publisher/license/recovery/code",
            Some(&body),
            None,
        )?;
        let result: RecoveryCode = serde_json::from_value(data).map_err(|_| protocol_error())?;
        if !hex_revision(&result.revision)
            || result.retry_after_seconds > 3600
            || !matches!(result.delivery.as_str(), "email" | "development-inbox")
            || (state.preferences.origin == DEFAULT_ORIGIN && result.delivery != "email")
            || result
                .expires_at
                .as_deref()
                .map(epoch)
                .transpose()?
                .is_some_and(|t| t <= now())
        {
            return Err(protocol_error());
        }
        Ok(result)
    }

    pub(in crate::publisher) fn recovery_confirm(
        &self,
        input: &RecoveryConfirmation,
    ) -> Result<RecoveryResult> {
        let state = self.lock()?;
        if !hex_revision(&input.revision)
            || uuid::Uuid::parse_str(&input.operation_id).is_err()
            || input.code.len() != 6
            || !input.code.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(Error::business("INPUT_INVALID", "请核对恢复验证码后重试。"));
        }
        let mut body = self.recovery_body(&state, &input.credentials)?;
        body["revision"] = json!(input.revision);
        body["operationId"] = json!(input.operation_id);
        body["code"] = json!(input.code);
        let data = self.recovery_request(&state, "POST", "/products/publisher/license/recovery/confirm", Some(&body), None)
            .map_err(|error| if (error.http_status.is_none() || error.http_status.is_some_and(|status| status >= 500)) && !matches!(error.code.as_str(), "account_protocol_invalid" | "license_recovery_unsupported" | "LICENSE_RECOVERY_UNAVAILABLE") {
                Error::business("license_recovery_unconfirmed", "恢复结果尚未确认，请保留当前表单再次核对；也可尝试正常登录，不要重新导入其他文件。")
            } else { error })?;
        let confirmed: Confirmed = serde_json::from_value(data).map_err(|_| protocol_error())?;
        if confirmed.product_id != PRODUCT
            || confirmed.account_id.is_empty()
            || !matches!(confirmed.status.as_str(), "restored" | "already_restored")
            || confirmed
                .expires_at
                .as_deref()
                .map(epoch)
                .transpose()?
                .is_some_and(|t| t <= now())
            || state
                .record
                .as_ref()
                .is_some_and(|r| r.snapshot.account.id != confirmed.account_id)
        {
            return Err(protocol_error());
        }
        let saved = state.record.is_some();
        drop(state);
        let login = if saved {
            self.refresh()
        } else {
            self.login(&input.credentials.email, &input.credentials.password)
        };
        let logged_in = login.is_ok_and(|s| {
            s.logged_in
                && s.account.is_some_and(|a| a.id == confirmed.account_id)
                && s.access.is_some_and(|a| a.can_start)
        });
        Ok(RecoveryResult {
            logged_in,
            expires_at: confirmed.expires_at,
            message: if logged_in {
                "原授权已恢复至此设备，原到期时间保持不变。"
            } else {
                "授权已恢复，但本机登录尚未完成。请正常登录或刷新账号状态，无需再次导入文件。"
            }
            .into(),
        })
    }
}
