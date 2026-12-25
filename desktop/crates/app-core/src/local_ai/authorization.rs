use super::{
    provider::{Pending, Profile, Record, State, checked},
    *,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, sync::atomic::AtomicBool};

fn fields<const N: usize>(items: [(&str, &str); N]) -> BTreeMap<String, String> {
    items
        .into_iter()
        .map(|(k, v)| (k.into(), v.into()))
        .collect()
}
impl Provider {
    fn discovery(&self, state: &mut State, stop: &AtomicBool) -> Result<Value> {
        if let Some(value) = &state.metadata {
            return Ok(value.clone());
        }
        let data = self.json(SubscriptionOperation::Discovery, stop)?;
        if data["issuer"] != ISSUER {
            return Err(Error::new(
                "invalid_issuer",
                "官方授权服务身份不匹配。",
                502,
            ));
        }
        for field in ["jwks_uri", "revocation_endpoint"] {
            if !data[field]
                .as_str()
                .and_then(|s| url::Url::parse(s).ok())
                .is_some_and(|u| {
                    u.scheme() == "https"
                        && u.host_str() == Some("auth.openai.com")
                        && u.port_or_known_default() == Some(443)
                        && u.username().is_empty()
                        && u.password().is_none()
                        && u.query().is_none()
                        && u.fragment().is_none()
                })
            {
                return Err(Error::new(
                    "invalid_discovery",
                    "官方授权服务配置未通过校验。",
                    502,
                ));
            }
        }
        state.metadata = Some(data.clone());
        Ok(data)
    }
    fn jwks(&self, state: &mut State, stop: &AtomicBool) -> Result<Value> {
        let data = self.discovery(state, stop)?;
        self.json(
            SubscriptionOperation::Jwks {
                url: data["jwks_uri"]
                    .as_str()
                    .ok_or_else(Error::internal)?
                    .into(),
            },
            stop,
        )
    }
    pub fn begin_authorization(&self, redirect: &str, new_account: bool) -> Result<String> {
        if !url::Url::parse(redirect).is_ok_and(|u| {
            u.scheme() == "http"
                && u.host_str() == Some("127.0.0.1")
                && u.path() == "/auth/callback"
        }) {
            return Err(Error::new(
                "invalid_callback",
                "只允许本机官方授权回调。",
                400,
            ));
        }
        let mut state = self.lock()?;
        if state.busy {
            return Err(Error::new(
                "local_busy",
                "请等待当前生成结束后再连接账号。",
                409,
            ));
        }
        let profile = if new_account {
            None
        } else {
            state
                .record
                .active
                .as_ref()
                .and_then(|id| state.record.profiles.get(id))
        };
        let client = profile.map(|p| p.client_id.clone()).or_else(|| {
            if new_account {
                None
            } else {
                state.record.pending_client.clone()
            }
        });
        let subject = profile.map(|p| p.subject.clone());
        let consent = profile.is_none_or(|p| !p.scopes.iter().any(|s| s == DIRECT_SCOPE));
        let pending = Pending {
            state: random_token(32)?,
            nonce: random_token(32)?,
            verifier: random_token(64)?,
            redirect_uri: redirect.into(),
            expires: self.clock.now() + 1800.,
            client_id: client.clone(),
            subject,
        };
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(pending.verifier.as_bytes()));
        let mut url = url::Url::parse(AUTHORIZE).map_err(|_| Error::internal())?;
        {
            let mut params = url.query_pairs_mut();
            for (key, value) in [
                (
                    "client_id",
                    client.as_deref().unwrap_or("dynamic_agent_client"),
                ),
                ("ext_agent_host_id", &state.record.host_id),
                ("response_type", "code"),
                ("redirect_uri", redirect),
                ("scope", SCOPES),
                ("resource", RESOURCE),
                ("state", &pending.state),
                ("nonce", &pending.nonce),
                ("code_challenge_method", "S256"),
                ("code_challenge", &challenge),
            ] {
                params.append_pair(key, value);
            }
            if client.is_none() {
                params.append_pair("agent_name_hint", "VideoPublisher Local AI");
            } else if consent {
                params.append_pair("prompt", "consent");
            }
        }
        state.pending = Some(pending);
        Ok(url.into())
    }
    pub fn finish_authorization(
        &self,
        query: &BTreeMap<String, String>,
        stop: &AtomicBool,
    ) -> Result<bool> {
        let mut state = self.lock()?;
        if state.busy {
            return Err(Error::new(
                "local_busy",
                "当前生成尚未结束，请稍后重新连接账号。",
                409,
            ));
        }
        let supplied = query.get("state").map(String::as_str).unwrap_or("");
        if !state
            .pending
            .as_ref()
            .is_some_and(|p| p.expires >= self.clock.now() && constant_eq(supplied, &p.state))
        {
            return Err(Error::new(
                "invalid_oauth_state",
                "授权已失效或来源不匹配，请从本机控制页重新连接。",
                400,
            ));
        }
        let pending = state.pending.take().ok_or_else(Error::internal)?;
        if query.get("error").is_some_and(|s| !s.is_empty()) {
            return Err(Error::new(
                "authorization_declined",
                "官方授权未完成，原有连接未被替换。",
                400,
            ));
        }
        let client = query
            .get("client_id")
            .filter(|s| !s.is_empty())
            .cloned()
            .or(pending.client_id.clone())
            .filter(|s| {
                (5..=200).contains(&s.len())
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
                    && s != "dynamic_agent_client"
                    && pending
                        .client_id
                        .as_ref()
                        .is_none_or(|previous| previous == s)
            })
            .ok_or_else(|| {
                Error::new(
                    "invalid_client",
                    "未收到有效的应用注册身份，请重新授权。",
                    400,
                )
            })?;
        let code = query
            .get("code")
            .filter(|s| !s.is_empty() && s.chars().count() <= 8192)
            .ok_or_else(|| Error::new("invalid_code", "未收到有效的官方授权结果。", 400))?;
        let result = self.json(
            SubscriptionOperation::Token {
                fields: fields([
                    ("grant_type", "authorization_code"),
                    ("client_id", &client),
                    ("code", code),
                    ("code_verifier", &pending.verifier),
                    ("redirect_uri", &pending.redirect_uri),
                    ("resource", RESOURCE),
                ]),
            },
            stop,
        );
        let data = match result {
            Ok(data) => data,
            Err(error) => {
                let mut record = state.record.clone();
                record.pending_client = Some(client);
                self.save(&mut state, record)?;
                return Err(error);
            }
        };
        let claims = validate_id_token(
            data["id_token"].as_str().ok_or_else(|| {
                Error::new(
                    "identity_validation_failed",
                    "账号身份校验未通过，请重新授权。",
                    401,
                )
            })?,
            &self.jwks(&mut state, stop)?,
            &client,
            Some(&pending.nonce),
            pending.subject.as_deref(),
            self.clock.now(),
        )?;
        let profile = token_record(&data, &client, &claims, None, self.clock.now())?;
        let enabled = profile.scopes.iter().any(|s| s == DIRECT_SCOPE);
        let mut record = state.record.clone();
        record.profiles.insert(client.clone(), profile);
        record.active = Some(client);
        record.pending_client = None;
        self.save(&mut state, record)?;
        state.catalog = None;
        Ok(enabled)
    }
    pub(super) fn access_locked(&self, state: &mut State, stop: &AtomicBool) -> Result<String> {
        let profile = self.active(state)?.clone();
        if profile.expires_at > self.clock.now() + 60. {
            return profile.access_token.ok_or_else(Error::internal);
        }
        let refresh = profile
            .refresh_token
            .as_ref()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                Error::new(
                    "reauthorization_required",
                    "授权已到期，请重新连接 ChatGPT。",
                    401,
                )
            })?;
        let data = match self.json(
            SubscriptionOperation::Token {
                fields: fields([
                    ("grant_type", "refresh_token"),
                    ("client_id", &profile.client_id),
                    ("refresh_token", refresh),
                    ("resource", RESOURCE),
                ]),
            },
            stop,
        ) {
            Ok(data) => data,
            Err(error) => {
                if [
                    "invalid_grant",
                    "invalid_refresh_token",
                    "token_expired",
                    "refresh_token_expired",
                    "refresh_token_invalidated",
                    "refresh_token_reused",
                    "refresh_token_invalid",
                ]
                .contains(&error.code.as_str())
                {
                    let mut record = state.record.clone();
                    clear_tokens(&mut record);
                    self.save(state, record)?;
                    return Err(Error::new(
                        "reauthorization_required",
                        "授权已失效，请重新连接 ChatGPT。",
                        401,
                    ));
                }
                return Err(error);
            }
        };
        let claims = if let Some(token) = data["id_token"].as_str().filter(|s| !s.is_empty()) {
            validate_id_token(
                token,
                &self.jwks(state, stop)?,
                &profile.client_id,
                None,
                Some(&profile.subject),
                self.clock.now(),
            )?
        } else {
            serde_json::json!({"sub":profile.subject})
        };
        let replacement = token_record(
            &data,
            &profile.client_id,
            &claims,
            Some(&profile),
            self.clock.now(),
        )?;
        let mut record = state.record.clone();
        record.profiles.insert(profile.client_id, replacement);
        self.save(state, record)?;
        self.active(state)?
            .access_token
            .clone()
            .ok_or_else(Error::internal)
    }
    pub fn disconnect(&self, stop: &AtomicBool) -> Result<Value> {
        let mut state = self.lock()?;
        if state.busy {
            return Err(Error::new(
                "local_busy",
                "请等待当前生成结束后再断开。",
                409,
            ));
        }
        let profile = state
            .record
            .active
            .as_ref()
            .and_then(|id| state.record.profiles.get(id))
            .cloned();
        let mut confirmed = true;
        if let Some(profile) = profile
            && let Some(token) = profile.refresh_token.filter(|s| !s.is_empty())
        {
            confirmed = (|| {
                let discovery = self.discovery(&mut state, stop)?;
                let reply = self.gateway.request(
                    SubscriptionOperation::Revoke {
                        url: discovery["revocation_endpoint"]
                            .as_str()
                            .ok_or_else(Error::internal)?
                            .into(),
                        fields: fields([
                            ("token", &token),
                            ("token_type_hint", "refresh_token"),
                            ("client_id", &profile.client_id),
                        ]),
                    },
                    stop,
                )?;
                checked(&reply)?;
                Ok::<_, Error>(reply.status == 200)
            })()
            .unwrap_or(false);
        }
        let mut record = state.record.clone();
        clear_tokens(&mut record);
        self.save(&mut state, record)?;
        state.pending = None;
        state.catalog = None;
        Ok(serde_json::json!({"local_cleared":true,"remote_revocation_confirmed":confirmed}))
    }
}
fn clear_tokens(record: &mut Record) {
    if let Some(profile) = record
        .active
        .as_ref()
        .and_then(|id| record.profiles.get_mut(id))
    {
        profile.access_token = None;
        profile.refresh_token = None;
        profile.id_token = None;
        profile.scopes.clear();
    }
}
fn token_record(
    data: &Value,
    client: &str,
    claims: &Value,
    previous: Option<&Profile>,
    now: f64,
) -> Result<Profile> {
    if !data["token_type"]
        .as_str()
        .is_some_and(|s| s.eq_ignore_ascii_case("bearer"))
        || !data["access_token"].as_str().is_some_and(|s| !s.is_empty())
        || !data["expires_in"].as_f64().is_some_and(|n| n > 0.)
    {
        return Err(Error::new(
            "invalid_token_response",
            "授权凭据格式未通过验证。",
            502,
        ));
    }
    let scopes = if data.get("scope").is_none_or(Value::is_null) && previous.is_some() {
        previous.map(|p| p.scopes.clone()).unwrap_or_default()
    } else {
        data["scope"]
            .as_str()
            .ok_or_else(|| Error::new("missing_scopes", "官方授权未返回已授予权限。", 502))?
            .split_whitespace()
            .map(str::to_owned)
            .collect()
    };
    let token = |name: &str, old: Option<&String>| match data.get(name) {
        None => old.cloned(),
        Some(value) => value.as_str().map(str::to_owned),
    };
    Ok(Profile {
        client_id: client.into(),
        subject: claims["sub"].as_str().ok_or_else(Error::internal)?.into(),
        email: claims["email"]
            .as_str()
            .unwrap_or_else(|| previous.map(|p| p.email.as_str()).unwrap_or(""))
            .into(),
        name: claims["name"]
            .as_str()
            .unwrap_or_else(|| previous.map(|p| p.name.as_str()).unwrap_or(""))
            .into(),
        access_token: Some(
            data["access_token"]
                .as_str()
                .ok_or_else(Error::internal)?
                .into(),
        ),
        refresh_token: token(
            "refresh_token",
            previous.and_then(|p| p.refresh_token.as_ref()),
        ),
        id_token: token("id_token", previous.and_then(|p| p.id_token.as_ref())),
        scopes,
        expires_at: now + data["expires_in"].as_f64().ok_or_else(Error::internal)?,
        earliest_refresh_at: data.get("earliest_refresh_at").cloned(),
    })
}
