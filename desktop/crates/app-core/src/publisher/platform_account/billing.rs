use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
pub(in crate::publisher) struct BillingSession {
    record: SessionRecord,
    generation: String,
    proxy: String,
}
impl BillingSession {
    pub(in crate::publisher) fn owner(&self) -> Owner {
        Owner {
            origin: self.record.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: self.record.snapshot.account.id.clone(),
        }
    }
}
impl DesktopAccount {
    pub(in crate::publisher) fn billing_session(
        &self,
        store: Option<&Workspace>,
    ) -> Result<BillingSession> {
        let state = self.lock()?;
        let record = match store {
            Some(store) => self.scoped_ai(&state, store)?,
            None => Self::session(&state)?,
        };
        Ok(BillingSession {
            record: record.clone(),
            generation: state.session_generation.clone(),
            proxy: state.preferences.proxy.clone(),
        })
    }
    pub(in crate::publisher) fn validate_billing_session(
        &self,
        session: &BillingSession,
    ) -> Result<()> {
        let state = self.lock()?;
        let active = Self::session(&state)?;
        if state.session_generation != session.generation
            || active.token != session.record.token
            || active.origin != session.record.origin
            || active.snapshot.account.id != session.record.snapshot.account.id
        {
            return Err(Error::business(
                "account_owner_mismatch",
                "软件账号已改变，请重新读取积分记录。",
            ));
        }
        Ok(())
    }
    pub(in crate::publisher) fn publisher_exchange(
        &self,
        store: &Workspace,
        method: &str,
        path: &str,
        body: Option<&Value>,
        key: Option<&str>,
        stop: &AtomicBool,
    ) -> Result<Value> {
        let session = self.billing_session(Some(store))?;
        self.publisher_account_exchange(&session, method, path, body, key, stop)
    }
    pub(in crate::publisher) fn publisher_account_exchange(
        &self,
        session: &BillingSession,
        method: &str,
        path: &str,
        body: Option<&Value>,
        key: Option<&str>,
        stop: &AtomicBool,
    ) -> Result<Value> {
        if stop.load(Ordering::SeqCst) {
            return Err(super::super::media::cancelled());
        }
        self.validate_billing_session(session)?;
        let record = &session.record;
        let response = self.gateway.publisher_billing(
            PublisherBillingRequest {
                origin: &record.origin,
                proxy: &session.proxy,
                token: &record.token,
                key,
                method,
                path,
                body,
            },
            stop,
        );
        self.validate_billing_session(session)?;
        let response = response?;
        if response.status >= 400 {
            let code = response.body["code"]
                .as_str()
                .unwrap_or("PUBLISHER_BILLING_UNAVAILABLE");
            let text = match code {
                "SESSION_EXPIRED" | "UNAUTHORIZED" => "账号会话已失效，请重新登录后查询。",
                "PRODUCT_SUSPENDED" => "当前视频发布业务账号已停用，请联系管理员。",
                "INSUFFICIENT_CREDITS" => "发布积分不足，请充值或联系管理员调整积分。",
                "PRICE_VERSION_CHANGED" | "PRODUCT_VERSION_CHANGED" => {
                    "平台价格已更新，请重试以读取最新价格。"
                }
                "QUOTE_EXPIRED" => "报价已过期，请重新核对费用。",
                "PUBLISHER_KEY_REQUIRED" => {
                    "当前 Key 不满足正式发布计费要求，请配置绑定此软件账号的发布专用 Key。"
                }
                "PUBLISHER_KEY_OWNER" => {
                    "当前 Key 与发布账号或原请求的绑定不一致，请使用原请求所属账号的发布专用 Key。"
                }
                "PAYMENTS_NOT_READY" => "充值渠道尚未开放，套餐可查看。",
                "PUBLISHER_RESULT_INVALID" => match response.body["error"].as_str() {
                    Some("剧情导语不能为空。") => {
                        "AI没有生成剧情导语，本次未扣积分。请核对内容依据或关闭“AI 生成剧情导语”后重新准备。"
                    }
                    Some("正文超出报告的清理替换范围。") => {
                        "AI正文与处理报告不一致，本次未扣积分。请核对处理结果后再继续。"
                    }
                    Some("完整说明或公开标签总量超限。") => {
                        "生成说明或公开标签超过发布限制，本次未扣积分。请精简说明或减少标签后重新准备。"
                    }
                    Some("发布名称为空、超长或含不支持字符。") => {
                        "发布标题为空、超过100字或含不支持的字符，本次未扣积分。请检查标题后重新准备。"
                    }
                    Some("视频简介超出5000字节或含不支持字符。") => {
                        "视频简介超过5000字节或含不支持的字符，本次未扣积分。请精简正文后重新准备。"
                    }
                    _ => "生成内容未通过发布校验，本次未结算积分。请重新生成或手动核对内容。",
                },
                "PUBLISHER_GENERATION_FAILED" => {
                    "原生成请求已失败，请选择重新生成，并核对本次积分记录。"
                }
                "AI_CODEX_RPC_REJECTED" => "上游 AI 服务拒绝了本次请求，请稍后重新生成。",
                "AI_GATEWAY_BUSY" => "AI 服务当前繁忙，已保留原请求编号，请稍后核对原请求并重试。",
                "PUBLISHER_AI_RETRY_LIMIT" => {
                    "相同素材与配置在24小时内已连续失败3次，已暂停再次调用AI。请先核对原结果或调整资料，也可联系服务方处理。"
                }
                "PUBLISHER_REQUEST_NOT_FOUND" | "ORDER_NOT_FOUND" => "当前发布账号中没有此记录。",
                "AI_GATEWAY_OUTCOME_UNKNOWN" | "AI_GATEWAY_REPLAY_UNAVAILABLE" => {
                    "生成结果尚未确认，保留原编号核对，不会重复生成。"
                }
                _ => "发布积分操作未完成，请保留原编号并核对平台记录。",
            };
            return Err(Error::business(code, text));
        }
        let value = response.body;
        if response.status != 200
            || value["protocolVersion"] != 5
            || value["publisherBillingVersion"] != 1
            || !["staging", "production"]
                .iter()
                .any(|p| value["profile"] == *p)
            || value["requestId"].as_str().is_none()
            || value["data"].is_null()
        {
            return Err(protocol_error());
        }
        Ok(value["data"].clone())
    }
}
