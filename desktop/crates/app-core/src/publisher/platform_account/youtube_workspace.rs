use super::*;
use crate::publisher::AiConnection;
use crate::publisher::Theater;
use crate::publisher::resource_library::{self as resource, ResourceQuery};
use std::collections::BTreeMap;
use std::time::Instant;

const PRODUCT: &str = "youtube-member";
const SELECTION: &str = "youtube-workspace.json";
const RECHECK_SECONDS: f64 = 45.0;

pub(in crate::publisher) fn valid_youtube_owner(owner: &Owner) -> bool {
    owner.product_id == PRODUCT
        && uuid::Uuid::parse_str(&owner.account_id).is_ok_and(|id| !id.is_nil())
        && url::Url::parse(&owner.origin).is_ok_and(|origin| {
            origin.path() == "/"
                && origin.username().is_empty()
                && origin.password().is_none()
                && origin.query().is_none()
                && origin.fragment().is_none()
                && account_origin(&origin.origin().ascii_serialization()).is_ok()
        })
}

/// The desktop adapter supplies only an identity verified by the device session.
pub trait YouTubeMembership: Send + Sync {
    /// Called under the account lock. Must not lock the device or perform I/O.
    fn session_revision(&self) -> u64 {
        0
    }
    fn verify(&self) -> Result<VerifiedYouTubeMember>;
    fn verify_on_open(&self) -> Result<VerifiedYouTubeMember> {
        self.verify()
    }
    fn model_connection(&self, _origin: &str, _member: &str) -> Result<Option<AiConnection>> {
        Ok(None)
    }

    fn read_published_catalog(
        &self,
        _origin: &str,
        _member: &str,
        _params: BTreeMap<String, String>,
    ) -> Result<Value> {
        Err(Error::business(
            "resource_unavailable",
            "热点视频库暂不可用。",
        ))
    }
}

pub struct VerifiedYouTubeMember {
    pub origin: String,
    pub member_id: String,
    pub email: String,
    pub expires_at: String,
}

impl VerifiedYouTubeMember {
    pub fn validated(mut self) -> Result<Self> {
        let id = uuid::Uuid::parse_str(&self.member_id)
            .ok()
            .filter(|id| !id.is_nil());
        let Some(id) = id.filter(|_| {
            !self.email.trim().is_empty() && epoch(&self.expires_at).is_ok_and(|t| t > now())
        }) else {
            return Err(Error::business(
                "youtube_access_required",
                "YouTube 会员授权无效或已到期。",
            ));
        };
        self.member_id = id.to_string();
        if !valid_youtube_owner(&self.owner()) {
            return Err(Error::business(
                "workspace_owner_invalid",
                "YouTube 工作区来源无效。",
            ));
        }
        Ok(self)
    }

    pub(super) fn owner(&self) -> Owner {
        Owner {
            origin: self.origin.clone(),
            product_id: PRODUCT.into(),
            account_id: self.member_id.clone(),
        }
    }

    pub(super) fn profile(&self) -> String {
        digest(python_json(&json!([self.origin, PRODUCT, self.member_id]), true).as_bytes())
    }
}

impl DesktopAccount {
    pub(in crate::publisher) fn managed_model_connection(
        &self,
        owner: &Owner,
    ) -> Result<AiConnection> {
        self.youtube_membership
            .as_ref()
            .and_then(|session| {
                session
                    .model_connection(&owner.origin, &owner.account_id)
                    .transpose()
            })
            .transpose()?
            .ok_or_else(|| {
                Error::business(
                    "youtube_models_unavailable",
                    "模型服务暂不可用，请稍后重试。",
                )
            })
    }

    pub(in crate::publisher) fn youtube_catalog_video(
        &self,
        expected: &str,
        id: &str,
        theater: Theater,
    ) -> Result<Option<(resource::CatalogVideo, String)>> {
        let query = ResourceQuery::Videos {
            filters: resource::CatalogQuery {
                video_id: Some(id.into()),
                ..Default::default()
            },
        };
        let Some(page) = self.youtube_catalog_page(expected, &query, theater, None)? else {
            return Ok(None);
        };
        let video = page
            .page
            .items
            .into_iter()
            .find(|item| item.id == id)
            .ok_or_else(|| {
                Error::business(
                    "resource_not_found",
                    "该资源不存在或当前不可见，请刷新列表。",
                )
            })?;
        Ok(Some((video, page.server_time)))
    }

    pub(in crate::publisher) fn youtube_catalog_page(
        &self,
        expected: &str,
        query: &ResourceQuery,
        theater: Theater,
        request: Option<&str>,
    ) -> Result<Option<resource::CatalogPage>> {
        let Some(reader) = &self.youtube_membership else {
            return Ok(None);
        };
        let authority = {
            let state = self.lock()?;
            if state.record.is_some() {
                return Ok(None);
            }
            let member = self.youtube_resource_member(&state, expected)?;
            member.owner()
        };
        let kind = match query {
            ResourceQuery::Videos { .. } => "videos",
            ResourceQuery::Discovery { .. } => "discovery",
            _ => return Err(resource::invalid()),
        };
        let pending = request
            .map(|id| self.resource_requests.register(id))
            .transpose()?;
        let path = query.path()?;
        let (_, encoded) = path.split_once('?').ok_or_else(resource::invalid)?;
        let mut params: BTreeMap<String, String> = url::form_urlencoded::parse(encoded.as_bytes())
            .into_owned()
            .collect();
        params.insert("theater".into(), theater.as_str().into());
        params.insert("kind".into(), kind.into());
        let started = Instant::now();
        let value =
            reader.read_published_catalog(&authority.origin, &authority.account_id, params)?;
        if let Some(pending) = &pending {
            pending.check()?;
        }
        // Profile describes the authenticated catalog response format, never the owner.
        let profile = value["profile"]
            .as_str()
            .filter(|profile| matches!(*profile, "production" | "local-development"))
            .ok_or_else(|| Error::business("resource_protocol", "资源库响应格式不兼容。"))?
            .to_owned();
        let page = if let ResourceQuery::Discovery { board, page } = query {
            let decoded = resource::cache::decode_page(
                value,
                &profile,
                &resource::CatalogQuery {
                    discovery: Some(*board),
                    page: *page,
                    ..Default::default()
                },
            )?;
            let valid_for_ms = decoded.metadata.display_ms()?;
            resource::CatalogPage {
                discovery: decoded.metadata.discovery,
                page: decoded.data,
                valid_until: decoded
                    .metadata
                    .valid_until
                    .unwrap_or_else(|| decoded.metadata.server_time.clone()),
                server_time: decoded.metadata.server_time,
                valid_for_ms,
                cache: None,
            }
        } else {
            let resource::ResourceData::Videos(page) =
                resource::decode_result(query, value, &profile)?
            else {
                return Err(resource::invalid());
            };
            page
        };
        let state = self.lock()?;
        if self.youtube_resource_member(&state, expected)?.owner() != authority {
            return Err(Error::business(
                "resource_scope",
                "会员工作区已切换，请重新打开资源详情。",
            ));
        }
        if !page.page.items.is_empty() && page.valid_for_ms as u128 <= started.elapsed().as_millis()
        {
            return Err(Error::business(
                "resource_not_found",
                "资源有效期已过，请刷新列表。",
            ));
        }
        Ok(Some(page))
    }

    pub(super) fn youtube_resource_member<'a>(
        &self,
        state: &'a State,
        expected: &str,
    ) -> Result<&'a VerifiedYouTubeMember> {
        let member = Self::live_youtube(state)
            .ok_or_else(|| Error::business("resource_access", "会员授权失效，请重新登录。"))?;
        if self.youtube_status(state)?.session_scope.as_deref() != Some(expected) {
            return Err(Error::business(
                "resource_scope",
                "会员工作区已切换，请重新打开资源详情。",
            ));
        }
        Ok(member)
    }

    pub(in crate::publisher) fn reject_legacy_ai_endpoint(&self, url: &str) -> Result<()> {
        let state = self.lock()?;
        if [
            Some(DEFAULT_ORIGIN),
            Some(FORMER_ORIGIN),
            Some(state.preferences.origin.as_str()),
            state
                .youtube_selected
                .as_ref()
                .map(|owner| owner.origin.as_str()),
        ]
        .into_iter()
        .flatten()
        .any(|origin| url.trim_end_matches('/') == format!("{origin}/ai/v1"))
        {
            return Err(Error::business(
                "legacy_billing_requires_publisher",
                "此地址使用原 Publisher 结算，请在服务连接中填写自己的模型接入地址与 Key。",
            ));
        }
        Ok(())
    }

    pub fn with_youtube_membership(
        mut self,
        authority: Arc<dyn YouTubeMembership>,
    ) -> Result<Self> {
        {
            let mut state = self.lock()?;
            // A saved Publisher session retains precedence, including before re-verification.
            if state.record.is_none() {
                state.youtube_selected = match fs::read(self.root.join(SELECTION)) {
                    Ok(bytes) => Some(serde_json::from_slice::<Owner>(&bytes)?),
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                    Err(error) => return Err(error.into()),
                };
            }
        }
        self.youtube_membership = Some(authority);
        Ok(self)
    }

    pub(super) fn invalidate_changed_youtube_session(&self, state: &mut State) -> Result<()> {
        if let Some(grant) = &state.youtube
            && self
                .youtube_membership
                .as_ref()
                .is_none_or(|authority| authority.session_revision() != grant.revision)
        {
            self.revoke_youtube(state, "登录状态已变化，请重新验证账号。")?;
        }
        Ok(())
    }

    fn revoke_youtube(&self, state: &mut State, message: &str) -> Result<()> {
        if state.youtube.take().is_some() {
            state.session_generation = new_id();
        }
        state.verified_at = 0.0;
        state.message = message.into();
        self.update_gate.observe(None, None)
    }

    pub(super) fn live_youtube(state: &State) -> Option<&VerifiedYouTubeMember> {
        let grant = state.youtube.as_ref()?;
        let member = &grant.member;
        let wall = now();
        (state.record.is_none()
            && grant.verified.elapsed().as_secs_f64() < RECHECK_SECONDS
            && (0.0..RECHECK_SECONDS).contains(&(wall - state.verified_at))
            && epoch(&member.expires_at).is_ok_and(|expiry| expiry > wall)
            && state.youtube_selected.as_ref() == Some(&member.owner()))
        .then_some(member)
    }

    pub(super) fn youtube_status(&self, state: &State) -> Result<AccountStatus> {
        let member = Self::live_youtube(state);
        let scope = member.map(|m| {
            digest(python_json(&json!([m.profile(), state.session_generation]), true).as_bytes())
        });
        let expires = member
            .map(|m| {
                epoch(&m.expires_at).map(|expiry| expiry.min(state.verified_at + RECHECK_SECONDS))
            })
            .transpose()?;
        self.update_gate.observe(scope.clone(), expires)?;
        Ok(AccountStatus {
            workspace_provider: Some("youtube"),
            profile_key: member.map(VerifiedYouTubeMember::profile),
            session_scope: scope,
            logged_in: member.is_some(),
            has_saved_session: state.youtube_selected.is_some(),
            online: member.is_some(),
            message: state.message.clone(),
            account: member.map(|m| PlatformIdentity {
                id: m.member_id.clone(),
                email: m.email.clone(),
            }),
            access: member.map(|m| PlatformAccess {
                state: "active".into(),
                expires_at: Some(m.expires_at.clone()),
                operator_exempt: false,
                can_start: true,
            }),
            expires_at: member.map(|m| m.expires_at.clone()),
            legacy_available: false,
            legacy_source_required: false,
        })
    }

    fn verify_youtube(
        &self,
        opening: bool,
        previous: Option<&MembershipGrant>,
    ) -> Result<MembershipGrant> {
        let authority = self.youtube_membership.as_ref().ok_or_else(|| {
            Error::business(
                "youtube_membership_unavailable",
                "未配置 YouTube 会员验证。",
            )
        })?;
        let revision = authority.session_revision();
        let member = if opening {
            authority.verify_on_open()
        } else {
            authority.verify()
        }?
        .validated()?;
        if revision != authority.session_revision()
            || previous.is_some_and(|grant| grant.revision != revision)
        {
            return Err(Error::business(
                "youtube_access_required",
                "登录状态已变化，请重新验证账号。",
            ));
        }
        Ok(MembershipGrant {
            member,
            revision,
            verified: Instant::now(),
        })
    }

    pub(super) fn refresh_youtube_locked(&self, state: &mut State) -> Result<()> {
        self.refresh_youtube_session(state, false)
    }

    pub(super) fn refresh_youtube_session(&self, state: &mut State, opening: bool) -> Result<()> {
        let result = self
            .verify_youtube(opening, state.youtube.as_ref())
            .and_then(|grant| {
                if state.youtube_selected.as_ref() != Some(&grant.member.owner()) {
                    return Err(Error::business(
                        "workspace_owner_mismatch",
                        "设备会员已变化，请退出后重新进入工作台。",
                    ));
                }
                Ok(grant)
            });
        match result {
            Ok(grant) => {
                state.youtube = Some(grant);
                state.verified_at = now();
                state.message = "已验证 YouTube 会员授权。".into();
                Ok(())
            }
            Err(error) => {
                self.revoke_youtube(state, &error.message)?;
                Err(error)
            }
        }
    }

    pub(in crate::publisher) fn enter_youtube(&self) -> Result<()> {
        let mut state = self.lock()?;
        if state.record.is_some() {
            return Err(Error::business(
                "account_error",
                "请先退出现有软件账号，再进入 YouTube 工作台。",
            ));
        }
        if state.youtube.is_some() {
            return self.refresh_youtube_session(&mut state, true);
        }
        // An explicit entry may select a newly verified member after sign-out.
        // Background refresh must keep the saved owner and reject an identity change.
        let grant = self.verify_youtube(true, None)?;
        let owner = grant.member.owner();
        let mut temporary = tempfile::NamedTempFile::new_in(&self.root)?;
        temporary.write_all(&serde_json::to_vec(&owner)?)?;
        temporary.as_file().sync_all()?;
        temporary
            .persist(self.root.join(SELECTION))
            .map_err(|error| Error::internal("youtube workspace selection", error.error))?;
        state.youtube_selected = Some(owner);
        state.youtube = Some(grant);
        state.session_generation = new_id();
        state.verified_at = now();
        state.message = "已验证 YouTube 会员授权。".into();
        Ok(())
    }

    pub(in crate::publisher) fn refresh_youtube_if_due(&self) -> Result<()> {
        let mut state = self.lock()?;
        if state.record.is_none() && state.youtube.is_some() && Self::live_youtube(&state).is_none()
        {
            // The refreshed snapshot is signed out on a failed verification.
            let _ = self.refresh_youtube_locked(&mut state);
        }
        Ok(())
    }

    pub(super) fn logout_youtube_locked(&self, state: &mut State) -> Result<LogoutResult> {
        match fs::remove_file(self.root.join(SELECTION)) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
        state.youtube_selected = None;
        state.youtube = None;
        state.verified_at = 0.0;
        state.session_generation = new_id();
        state.message = "已退出 YouTube 工作台。".into();
        self.update_gate.observe(None, None)?;
        Ok(LogoutResult {
            local_cleared: true,
            remote_revoked: false,
            message: state.message.clone(),
        })
    }
}
