use super::*;
use std::sync::atomic::{AtomicBool, Ordering};
/// A frozen authorization result, never an alternate mutable account state.
pub(crate) struct AiSession {
    owner: Owner,
    identity: AiIdentity,
    valid_until: f64,
}

enum AiIdentity {
    Publisher {
        session_id: String,
        token_digest: String,
    },
    YouTube {
        generation: String,
    },
}

impl DesktopAccount {
    pub(super) fn scoped_ai<'a>(
        &self,
        state: &'a State,
        store: &Workspace,
    ) -> Result<&'a SessionRecord> {
        let record = Self::session(state)?;
        let owner = Owner {
            origin: record.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: record.snapshot.account.id.clone(),
        };
        if store.owner() != Some(&owner)
            || store.root() != self.root.join("profiles").join(Self::profile(record))
            || record.token.len() != 64
            || !record
                .token
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        {
            return Err(Error::business(
                "account_owner_mismatch",
                "软件会话与当前工作区不一致，未发送 AI 请求。",
            ));
        }
        Ok(record)
    }
    pub(crate) fn authorize_ai(&self, store: &Workspace, stop: &AtomicBool) -> Result<AiSession> {
        if stop.load(Ordering::SeqCst) {
            return Err(super::super::media::cancelled());
        }
        let (record, proxy) = {
            let mut state = self.lock()?;
            if state.record.is_none() && state.youtube_selected.is_some() {
                self.refresh_youtube_locked(&mut state)?;
                self.status_of(&state)?;
                self.update_gate.require()?;
                let member = Self::live_youtube(&state).ok_or_else(protocol_error)?;
                let owner = member.owner();
                if store.owner() != Some(&owner)
                    || store.root() != self.root.join("profiles").join(member.profile())
                {
                    return Err(Error::business(
                        "account_owner_mismatch",
                        "会员会话与工作区不一致，未发送 AI 请求。",
                    ));
                }
                if stop.load(Ordering::SeqCst) {
                    return Err(super::super::media::cancelled());
                }
                return Ok(AiSession {
                    owner,
                    identity: AiIdentity::YouTube {
                        generation: state.session_generation.clone(),
                    },
                    valid_until: epoch(&member.expires_at)?,
                });
            }
            self.status_of(&state)?;
            self.update_gate.require()?;
            (
                self.scoped_ai(&state, store)?.clone(),
                state.preferences.proxy.clone(),
            )
        };
        // License validation carries only the software token to its fixed origin.
        // The AI API key is never included in this request or persisted here.
        let current = checked_snapshot(checked_reply(self.gateway.check_license(
            LicenseRequest {
                origin: &record.origin,
                proxy: &proxy,
                token: &record.token,
            },
            stop,
        )?)?)?;
        if stop.load(Ordering::SeqCst) {
            return Err(super::super::media::cancelled());
        }
        if current.account.id != record.snapshot.account.id
            || current.session.id != record.snapshot.session.id
        {
            return Err(Error::business(
                "account_owner_mismatch",
                "平台返回的登录身份已变化，未发送 AI 请求。",
            ));
        }
        if epoch(&current.session.expires_at)? <= now() {
            return Err(Error::business(
                "SESSION_EXPIRED",
                "软件登录已到期，请重新登录。",
            ));
        }
        if !current.access.can_start
            || (!current.access.operator_exempt
                && current
                    .access
                    .expires_at
                    .as_ref()
                    .map(|v| epoch(v))
                    .transpose()?
                    .is_some_and(|t| t <= now()))
        {
            return Err(Error::business(
                "PRODUCT_ACCESS_REQUIRED",
                "发布业务尚未开通或已到期，请联系提供方。",
            ));
        }
        let mut valid_until = epoch(&current.session.expires_at)?;
        if !current.access.operator_exempt
            && let Some(expiry) = &current.access.expires_at
        {
            valid_until = valid_until.min(epoch(expiry)?);
        }
        let grant = AiSession {
            owner: store.owner().ok_or_else(protocol_error)?.clone(),
            identity: AiIdentity::Publisher {
                session_id: record.snapshot.session.id,
                token_digest: digest(record.token.as_bytes()),
            },
            valid_until,
        };
        self.check_ai_session(store, &grant)?;
        Ok(grant)
    }
    pub(crate) fn check_ai_session(&self, store: &Workspace, grant: &AiSession) -> Result<()> {
        self.with_verified_ai_session(store, grant, || Ok(()))
    }

    pub(in crate::publisher) fn with_verified_ai_session<T>(
        &self,
        store: &Workspace,
        grant: &AiSession,
        use_session: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let mut state = self.lock()?;
        if grant.valid_until <= now() {
            return Err(Error::business(
                "PRODUCT_ACCESS_REQUIRED",
                "软件授权已到期，本次 AI 结果未保存，请核对请求记录。",
            ));
        }
        let same_session = match &grant.identity {
            AiIdentity::Publisher {
                session_id,
                token_digest,
            } => {
                let record = self.scoped_ai(&state, store)?;
                &record.snapshot.session.id == session_id
                    && &digest(record.token.as_bytes()) == token_digest
            }
            AiIdentity::YouTube { generation } => {
                if &state.session_generation != generation
                    || state.record.is_some()
                    || state.youtube_selected.as_ref() != Some(&grant.owner)
                {
                    false
                } else {
                    self.refresh_youtube_locked(&mut state)?;
                    Self::live_youtube(&state).is_some_and(|member| member.owner() == grant.owner)
                }
            }
        };
        if store.owner() != Some(&grant.owner) || !same_session {
            return Err(Error::business(
                "account_owner_mismatch",
                "软件会话已变化，本次 AI 结果未保存。",
            ));
        }
        use_session()
    }
}
