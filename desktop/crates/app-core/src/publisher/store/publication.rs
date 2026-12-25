use super::*;
use crate::publisher::{Theater, publication::*};
use serde_json::Value;
use sha2::{Digest, Sha256};
pub(super) mod cleanup;
mod covers;
mod paid_text;
pub(super) use paid_text::pending_owned_draft;

pub(super) const TABLES: &str = "
CREATE TABLE IF NOT EXISTS publication_profiles(scope TEXT PRIMARY KEY NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS publication_drafts(id TEXT PRIMARY KEY NOT NULL,fingerprint TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,source_id TEXT NOT NULL,channel_id TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS publication_requests(draft_id TEXT PRIMARY KEY NOT NULL,body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS retired_cover_receipts(request_key TEXT PRIMARY KEY NOT NULL,retired_at REAL NOT NULL,body TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS publication_material_profile_history(scope TEXT NOT NULL,revision INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(scope,revision)) STRICT;";

fn profile_scope(theater: crate::publisher::Theater, channel: &str) -> String {
    match (theater, channel) {
        (crate::publisher::Theater::En, "") => "theater:en".into(),
        (crate::publisher::Theater::En, id) => format!("theater:en:{id}"),
        (_, id) => id.into(),
    }
}
fn read_profile_row(db: &Connection, scope: &str) -> Result<Option<(u32, String)>> {
    Ok(db
        .query_row(
            "SELECT revision,body FROM publication_profiles WHERE scope=?1",
            [scope],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}
fn read_profile(db: &Connection, scope: &str) -> Result<PublicationProfileRecord> {
    match read_profile_row(db, scope)? {
        Some((revision, body)) => Ok(PublicationProfileRecord {
            scope: scope.into(),
            revision,
            profile: serde_json::from_str(&body)?,
        }),
        None => Ok(PublicationProfileRecord {
            scope: scope.into(),
            revision: 0,
            profile: None,
        }),
    }
}

fn youtube_prefix(theater: Theater, value: Option<&str>) -> Result<Option<String>> {
    let Some(prefix) = value.map(str::trim) else {
        return Ok(None);
    };
    // Only built-in English options may exceed the custom length or use non-ASCII symbols.
    let preset = theater == Theater::En
        && matches!(
            prefix,
            "[COMPLETE SERIES]" | "»FULL MOVIE« 💤" | "»FULL MOVIE« 🏍" | "»FULL MOVIE« 💍"
        );
    if !preset
        && (prefix.chars().count() > 15
            || (theater == Theater::En
                && (!prefix.is_ascii() || !prefix.bytes().any(|b| b.is_ascii_alphabetic()))))
    {
        return Err(invalid(
            "自定义频道标题前缀须为 1 至 15 字，英文剧场仅支持英文字符。",
        ));
    }
    title_prefix::validate(Some(prefix))?;
    Ok(Some(prefix.to_owned()))
}

fn youtube_badge_policy(
    theater: Theater,
    value: Option<CoverBadgePolicy>,
) -> Result<CoverBadgePolicy> {
    let policy = value.unwrap_or_default();
    if !policy.valid_for(theater) {
        return Err(invalid("请选择当前内容剧场支持的封面左上角标。"));
    }
    Ok(policy)
}

fn read_youtube_profile(
    db: &Connection,
    theater: Theater,
    channel: &str,
) -> Result<PublicationProfileRecord> {
    let scope = profile_scope(theater, channel);
    if channel.is_empty() {
        return Ok(PublicationProfileRecord {
            scope,
            revision: 0,
            profile: Some(youtube_materials::profile(theater, None, None)),
        });
    }
    let (revision, prefix, badge_policy) = match read_profile_row(db, &scope)? {
        Some((revision, body)) => {
            // Read only channel strategy. Old template fields can have an obsolete format.
            let value = serde_json::from_str::<Value>(&body).ok();
            let prefix = value.as_ref().and_then(|value| {
                youtube_prefix(theater, value.get("title_prefix").and_then(Value::as_str))
                    .ok()
                    .flatten()
            });
            let badge = value
                .and_then(|value| value.get("cover_badge_policy").cloned())
                .and_then(|value| serde_json::from_value(value).ok())
                .filter(|badge: &CoverBadgePolicy| badge.valid_for(theater));
            (revision, prefix, badge)
        }
        None => (
            0,
            Some(youtube_materials::default_prefix(theater).into()),
            None,
        ),
    };
    Ok(PublicationProfileRecord {
        scope,
        revision,
        profile: Some(youtube_materials::profile(theater, prefix, badge_policy)),
    })
}
pub(super) fn read_request(db: &Connection, id: &str) -> Result<Option<PublicationRequest>> {
    let body: Option<String> = db
        .query_row(
            "SELECT body FROM publication_requests WHERE draft_id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?;
    body.map(|b| serde_json::from_str(&b).map_err(Into::into))
        .transpose()
}
pub(super) fn read_draft(db: &Connection, id: &str) -> Result<PublicationDraft> {
    let body: String = db
        .query_row(
            "SELECT body FROM publication_drafts WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| invalid("发布文案草稿不存在，请重新准备。"))?;
    Ok(serde_json::from_str(&body)?)
}
pub(super) fn write_draft(db: &Connection, draft: &PublicationDraft) -> Result<()> {
    db.execute("INSERT INTO publication_drafts VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,body=excluded.body",
        params![draft.id,draft.fingerprint,draft.revision,serde_json::to_string(draft)?,draft.input.source_id,draft.input.channel_id])?;
    Ok(())
}
pub(super) fn validate_title_prefix_upgrade(db: &Connection, youtube: bool) -> Result<()> {
    if !youtube {
        let profiles = db
            .prepare("SELECT body FROM publication_profiles")?
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for body in profiles {
            if let Some(profile) = serde_json::from_str::<Option<PublicationProfile>>(&body)? {
                crate::publisher::publication::title_prefix::validate(
                    profile.title_prefix.as_deref(),
                )?;
            }
        }
    }
    let drafts = db
        .prepare("SELECT body FROM publication_drafts")?
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    for body in drafts {
        let draft: PublicationDraft = serde_json::from_str(&body)?;
        crate::publisher::publication::title_prefix::validate(
            draft.profile.title_prefix.as_deref(),
        )?;
    }
    Ok(())
}
fn draft_fingerprint(
    profile: &PublicationProfile,
    input: &PublicationInput,
    job: Option<&str>,
) -> Result<String> {
    let mut identity_input = input.clone();
    if let Some(metadata) = &mut identity_input.source_metadata {
        metadata.fetched_at = 0.0;
    }
    let identity = match job {
        Some(job) => serde_json::to_vec(&(1, job, profile, &identity_input))?,
        None => serde_json::to_vec(&(1, profile, &identity_input))?,
    };
    Ok(format!("{:x}", Sha256::digest(identity)))
}

fn bind_task_draft(
    store: &Workspace,
    db: &Connection,
    expected: &Job,
    draft: &PublicationDraft,
) -> Result<()> {
    let mut current = store.read_job(db, &expected.id)?;
    if publication_guard(&current)? != publication_guard(expected)? {
        return Err(invalid("任务资料已变化，请重新读取。"));
    }
    if current.publication.as_ref().map(|b| &b.draft_id)
        != expected.publication.as_ref().map(|b| &b.draft_id)
    {
        return Err(invalid("任务绑定已变化，请重新读取。"));
    }
    current.publication = Some(draft.binding());
    db.execute(
        "UPDATE jobs SET body=?1 WHERE id=?2",
        params![serde_json::to_string(&current)?, current.id],
    )?;
    Ok(())
}

fn ensure_replaceable_draft(db: &Connection, draft: &PublicationDraft) -> Result<()> {
    if draft.cover_request.as_ref().is_some_and(|cover| {
        matches!(
            cover.state,
            crate::publisher::RequestState::Pending | crate::publisher::RequestState::Received
        )
    }) || read_request(db, &draft.id)?.is_some_and(|request| request.pending())
    {
        return Err(Error::business(
            "ai_request_pending",
            "上次生成尚未核对，请先处理原任务的待决请求。",
        ));
    }
    Ok(())
}

pub(super) fn guard_draft_replacement(
    db: &Connection,
    before: Option<&PublicationBinding>,
    after: &Job,
) -> Result<()> {
    if let Some(binding) = before
        && after
            .publication
            .as_ref()
            .is_none_or(|next| next.draft_id != binding.draft_id)
    {
        ensure_replaceable_draft(db, &read_draft(db, &binding.draft_id)?)?;
    }
    Ok(())
}

pub(in crate::publisher) fn publication_guard(job: &Job) -> Result<String> {
    if let Some(mode) = job.material_mode {
        let mut legacy = job.clone();
        legacy.material_mode = None;
        return Ok(format!(
            "{:x}",
            Sha256::digest(serde_json::to_vec(&(
                "material-guard-v1",
                mode,
                publication_guard(&legacy)?
            ))?)
        ));
    }
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            job_content(job),
            &job.channel_id,
            &job.google_account_id,
            &job.source_url,
            &job.source_title,
            &job.facts,
            &job.source_mode,
            &job.source_metadata,
            &job.source_tags,
            job.source_download_mismatch,
            job.publication_required,
            job.reviewed
        ))?)
    ))
}
const MANUAL_EDIT_NOTICE: &str = "发布文字已修改，请检查后采用本次结果。";

impl Workspace {
    pub(in crate::publisher) fn install_source_metadata(
        &self,
        expected: &Job,
        source: crate::publisher::SourceMetadata,
    ) -> Result<Job> {
        let data = self.lock()?;
        let tx = data.connection.unchecked_transaction()?;
        let mut job = self.read_job(&tx, &expected.id)?;
        if publication_guard(&job)? != publication_guard(expected)?
            || job.publication != expected.publication
            || !job.youtube_id.is_empty()
            || self
                .read_secret::<Value>(&data, &format!("upload_{}", job.id))?
                .is_some()
        {
            return Err(invalid("任务资料已变化，请重新核对。"));
        }
        source.validate(&job.source_url)?;
        let retain_profile = job.resource.is_some()
            && job.material_mode == Some(MaterialMode::AiRegenerate)
            && self
                .owner()
                .is_some_and(crate::publisher::platform_account::valid_youtube_owner);
        let draft = job
            .publication
            .as_ref()
            .map(|binding| read_draft(&tx, &binding.draft_id))
            .transpose()?;
        let carry_manual_approval = if let Some(draft) = draft.as_ref()
            && job.source_metadata.is_none()
            && !job.source_download_mismatch
            && job.text_policy.is_some()
            && job.automation_member.is_none()
            && job.publication.as_ref() == Some(&draft.binding())
            && draft.input.source_id == source.source_id
            && draft.state == PublicationState::Ready
            && draft.description_state == Some(DescriptionState::Manual)
            && draft.content == job_content(&job)
            && draft.cleanup_reviewed.as_deref()
                == Some(&crate::publisher::publication::cleanup::review_fingerprint(
                    draft,
                )?)
            && crate::publisher::rules::publish::text_approval_valid(&job)?
            && job.ai_requests.is_empty()
            && job.platform_ai_requests.is_empty()
            && read_request(&tx, &draft.id)?.is_none()
            && draft.cover_request.is_none()
        {
            validate_content(&draft.content)?;
            crate::publisher::source_metadata::validate_keywords(
                &job.source_tags,
                &job.source_url,
            )?;
            true
        } else {
            false
        };
        let before = job.clone();
        if job
            .source_metadata
            .as_ref()
            .is_some_and(|old| old.thumbnail != source.thumbnail)
            && !job.source_cover_path.is_empty()
            && job.cover_path == job.source_cover_path
        {
            job.cover_path.clear();
            job.source_cover_path.clear();
        }
        if carry_manual_approval {
            let mut draft = draft.expect("approval requires the bound manual draft");
            draft.input.source_metadata = Some(source.clone());
            draft.fingerprint = draft_fingerprint(&draft.profile, &draft.input, Some(&job.id))?;
            draft.cleanup_reviewed = Some(
                crate::publisher::publication::cleanup::review_fingerprint(&draft)?,
            );
            draft.revision += 1;
            job.publication = Some(draft.binding());
            write_draft(&tx, &draft)?;
        } else if !retain_profile {
            job.publication = None;
        }
        job.source_metadata = Some(source);
        job.source_download_mismatch = false;
        job.cleanup_approval = if carry_manual_approval {
            Some(crate::publisher::publication::cleanup::job_fingerprint(
                &job,
            )?)
        } else {
            None
        };
        job.reviewed = false;
        guard_draft_replacement(&tx, before.publication.as_ref(), &job)?;
        super::automation::checkpoint_resource_cover(&tx, &before, &job)?;
        self.checkpoint_batch_paid(&tx, &job, None)?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, job.id],
        )?;
        tx.commit()?;
        Ok(job)
    }
}

pub(super) fn bind_manual(db: &Connection, job: &mut Job, youtube: bool) -> Result<()> {
    if job.text_policy.is_some() {
        if let Some(binding) = &job.publication {
            let mut draft = read_draft(db, &binding.draft_id)?;
            if draft.profile.material_mode != job.material_mode {
                return Ok(());
            }
            // Never hide an unresolved generation by changing its state to Attention.
            crate::publisher::rules::publish::require_settled_generation(
                job,
                Some(&draft),
                read_request(db, &draft.id)?.is_some_and(|r| r.pending()),
            )?;
            draft.content = job_content(job);
            draft.description_state = Some(DescriptionState::Manual);
            draft.cleanup_reviewed = None;
            draft.state = PublicationState::Attention;
            draft.message = MANUAL_EDIT_NOTICE.into();
            if youtube && job.material_mode == Some(MaterialMode::AiRegenerate) {
                validate_content(&draft.content)?;
                crate::publisher::source_metadata::validate_keywords(
                    &draft.content.keywords,
                    &job.source_url,
                )?;
                draft.state = PublicationState::Ready;
                draft.message.clear();
                draft.cleanup_reviewed = Some(
                    crate::publisher::publication::cleanup::review_fingerprint(&draft)?,
                );
                job.cleanup_approval = Some(
                    crate::publisher::publication::cleanup::job_fingerprint(job)?,
                );
            } else if let Some(report) = &mut draft.cleanup {
                report.needs_review = true;
            }
            draft.revision += 1;
            write_draft(db, &draft)?;
            job.publication = Some(draft.binding());
        }
        return Ok(());
    }
    if !job.publication_required
        || job
            .publication
            .as_ref()
            .is_some_and(|p| p.channel_id == job.channel_id)
        || job.channel_id.is_empty()
    {
        return Ok(());
    }
    let mut record = read_profile(db, &profile_scope(job.theater, &job.channel_id))?;
    if record.profile.is_none() {
        record = read_profile(db, &profile_scope(job.theater, ""))?;
    }
    let mut profile = match record.profile {
        Some(profile) => profile,
        None if job.source_mode == Some(crate::publisher::SourceMode::SourceOriginal) => {
            PublicationProfile::default()
        }
        None => return Ok(()),
    };
    profile.text_policy = job.text_policy;
    if job.text_policy.is_none() {
        profile.append_template = None;
    }
    profile.resource_mode = job.source_mode.unwrap_or_default();
    validate_profile(&profile)?;
    let content = job_content(job);
    if validate_content(&content).is_err() {
        return Ok(());
    }
    let source_id = job
        .resource
        .as_ref()
        .map(|r| r.id.clone())
        .or_else(|| crate::publisher::video_id(&job.source_url).ok())
        .unwrap_or_else(|| job.id.clone());
    let fingerprint = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&(
            "manual-v1",
            &job.id,
            &content,
            record.revision,
            &job.channel_id
        ))?)
    );
    let draft = PublicationDraft {
        cover_badge: None,
        overlay_text: None,
        cover_path: None,
        poster_reference: None,
        cover_request: None,
        cover_prompt: None,
        description_state: None,
        cleanup: None,
        cleanup_reviewed: None,

        id: new_id(),
        revision: 1,
        fingerprint,
        profile_revision: record.revision,
        profile,
        input: PublicationInput {
            theater: job.theater,
            automation_policy: None,
            material_mode: job.material_mode,
            text_policy: None,

            source_keywords_approval: None,
            source_mode: job.source_mode,
            source_metadata: job.source_metadata.clone(),
            source_id,
            title: job.source_title.clone(),
            facts: job.facts.clone(),
            genre: None,
            channel_id: job.channel_id.clone(),
            channel_name: String::new(),
        },
        state: PublicationState::Ready,
        content,
        message: "用户已保存单条文案".into(),
    };
    write_draft(db, &draft)?;
    job.publication = Some(draft.binding());
    Ok(())
}
impl Workspace {
    pub(in crate::publisher) fn publication_reference_folder(&self, id: &str) -> Result<PathBuf> {
        if id.len() != 32 || !id.bytes().all(|value| value.is_ascii_hexdigit()) {
            return Err(invalid("文案草稿身份无效。"));
        }
        self.publication_draft(id)?;
        create_output_child(
            Path::new(&self.settings()?.output_dir),
            &["publication-reference", id],
        )
    }
    pub(in crate::publisher) fn seed_publication(&self, job: Job, worker: bool) -> Result<Job> {
        if !job.publication_required
            || job.publication.is_some()
            || !job.title.is_empty()
            || !job.description.is_empty()
            || job.channel_id.is_empty()
            || (job.source_title.is_empty() && job.video_path.is_empty())
        {
            return Ok(job);
        }
        let input = match self.publication_input(&job) {
            Ok(input) => input,
            Err(error) if error.code == "publication_validation" => {
                return self.update(&job.id, |j| {
                    j.message = error.message;
                    Ok(())
                });
            }
            Err(error) => return Err(error),
        };
        let prepared = if job.material_mode.is_some() {
            self.prepare_job_publication(&job, input)
        } else {
            self.prepare_publication(input)
        };
        let draft = match prepared {
            Ok(draft) => draft,
            Err(error) if error.code == "publication_not_configured" => {
                return self.update(&job.id, |j| {
                    j.message = error.message;
                    Ok(())
                });
            }
            Err(error) => return Err(error),
        };
        if draft.state == PublicationState::Ready {
            self.apply_publication(&job.id, &draft, &publication_guard(&job)?, worker)
        } else {
            self.update(&job.id, |j| {
                j.message = "发布文案待生成，请在任务编辑中核对。".into();
                Ok(())
            })
        }
    }
    pub(in crate::publisher) fn publication_settings(&self) -> Result<PublicationSettings> {
        self.publication_settings_in(&self.lock()?.connection)
    }
    fn publication_settings_in(&self, db: &Connection) -> Result<PublicationSettings> {
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            let settings = self.read_settings(db)?;
            let profiles = match super::super::google_pool::active_bound_channel(&settings) {
                Ok(channel) => [Theater::Zh, Theater::En]
                    .into_iter()
                    .map(|theater| read_youtube_profile(db, theater, &channel.id))
                    .collect::<Result<_>>()?,
                Err(_) => Vec::new(),
            };
            return Ok(PublicationSettings {
                version: 4,
                profiles,
                migration_sources: Default::default(),
            });
        }
        let mut query = db.prepare("SELECT scope FROM publication_profiles ORDER BY scope")?;
        let scopes = query
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        let mut profiles = Vec::new();
        for scope in scopes {
            profiles.push(read_profile(db, &scope)?);
        }
        if !profiles.iter().any(|p| p.scope.is_empty()) {
            profiles.insert(0, read_profile(db, "")?);
        }
        let mut migration_sources = std::collections::BTreeMap::new();
        let rows = db
            .prepare("SELECT scope,revision,body FROM publication_legacy_profiles")?
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, u32>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for (scope, revision, body) in rows {
            if profiles
                .iter()
                .any(|p| p.scope == scope && p.revision == revision + 1)
                && let Some(original) = serde_json::from_str::<Option<PublicationProfile>>(&body)?
            {
                migration_sources.insert(scope, original.resource_mode);
            }
        }
        Ok(PublicationSettings {
            version: 4,
            profiles,
            migration_sources,
        })
    }
    pub(in crate::publisher) fn save_publication_profile(
        &self,
        scope: &str,
        revision: u32,
        profile: Option<PublicationProfile>,
    ) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        self.write_publication_profile(&tx, scope, revision, profile)?;
        tx.commit()?;
        Ok(())
    }

    pub(in crate::publisher) fn save_channel_strategy(
        &self,
        expected: &crate::publisher::automation::AutomationConfig,
        config: &crate::publisher::automation::AutomationConfig,
        revision: u32,
        profile: PublicationProfile,
        check: impl FnOnce() -> Result<()>,
    ) -> Result<PublicationSettings> {
        use crate::publisher::{Audience, ChannelAudience, ChannelAudienceValue, ChannelTheater};
        let [target] = config.channels.as_slice() else {
            return Err(invalid("请只保存当前频道的配置。"));
        };
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if self.automation_config_in(&tx, false)? != *expected {
            return Err(Error::business(
                "publication_conflict",
                "频道规则已更新，请刷新并核对后重试。",
            ));
        }
        let mut settings = self.read_settings(&tx)?;
        crate::publisher::automation::validate_bound_target(
            &settings,
            &target.account_id,
            &target.channel_id,
        )?;
        let youtube = self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner);
        let next_theater = Some(ChannelTheater {
            channel_id: target.channel_id.clone(),
            theater: target.theater,
        });
        self.require_channel_idle(&tx, !youtube && settings.channel_theater != next_theater)?;
        settings.channel_theater = next_theater;
        settings.channel_audience = Some(ChannelAudience {
            channel_id: target.channel_id.clone(),
            audience: match target.audience {
                Audience::General => ChannelAudienceValue::General,
                Audience::Kids => ChannelAudienceValue::Kids,
                Audience::Unknown => return Err(invalid("请选择儿童内容设置。")),
            },
        });
        tx.execute(
            "INSERT OR REPLACE INTO settings VALUES(1,?1)",
            [serde_json::to_string(&settings)?],
        )?;
        let scope = profile_scope(target.theater, &target.channel_id);
        // An edit to the selection rules must not rewrite an existing template.
        // Compare the effective channel fields even for legacy YouTube records.
        let current = if youtube {
            read_youtube_profile(&tx, target.theater, &target.channel_id)?
        } else {
            read_profile(&tx, &scope)?
        };
        let unchanged = current.revision == revision
            && revision > 0
            && current.profile.is_some_and(|saved| {
                saved.title_prefix == profile.title_prefix
                    && profile
                        .cover_badge_policy
                        .is_none_or(|policy| Some(policy) == saved.cover_badge_policy)
            });
        if !unchanged {
            self.write_publication_profile(&tx, &scope, revision, Some(profile))?;
        }
        Self::write_automation_config(&tx, config)?;
        let saved = self.publication_settings_in(&tx)?;
        check()?;
        tx.commit()?;
        Ok(saved)
    }

    fn write_publication_profile(
        &self,
        tx: &Connection,
        scope: &str,
        revision: u32,
        mut profile: Option<PublicationProfile>,
    ) -> Result<()> {
        let english = scope == "theater:en" || scope.starts_with("theater:en:");
        let local = if scope == "theater:en" {
            ""
        } else {
            scope.strip_prefix("theater:en:").unwrap_or(scope)
        };
        if (local.is_empty() && scope == "theater:en:")
            || !local.is_empty()
                && (local.len() != 24
                    || !local.starts_with("UC")
                    || !local
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-'))
        {
            return Err(invalid("请选择真实的目标频道。"));
        }
        let youtube = self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner);
        if youtube {
            let settings = self.read_settings(tx)?;
            let channel = super::super::google_pool::active_bound_channel(&settings)?;
            let theater = settings.bound_theater()?;
            if scope != profile_scope(theater, &channel.id) {
                return Err(Error::business(
                    "publication_scope",
                    "只能修改当前绑定频道和剧场的发布素材策略。",
                ));
            }
            let prefix = profile
                .as_ref()
                .and_then(|value| value.title_prefix.as_deref());
            let badge = profile.as_ref().and_then(|value| value.cover_badge_policy);
            let badge = match badge {
                Some(policy) => Some(youtube_badge_policy(theater, Some(policy))?),
                None => read_youtube_profile(tx, theater, &channel.id)?
                    .profile
                    .and_then(|value| value.cover_badge_policy),
            };
            profile = Some(youtube_materials::profile(
                theater,
                youtube_prefix(theater, prefix)?,
                badge,
            ));
        }
        if let Some(profile) = &mut profile {
            profile.title_prefix = profile
                .title_prefix
                .as_ref()
                .map(|value| value.trim().to_string());
            profile.normalize_material_mode();
            validate_profile(profile)?;
            if english {
                crate::publisher::publication::english::profile(profile)?;
            }
            profile.fixed_tags = normalize_tags(&profile.fixed_tags)?;
        } else if local.is_empty() {
            return Err(invalid("请先填写并保存通用说明模板。"));
        }
        let current = if youtube {
            read_profile_row(tx, scope)?.map_or(0, |(value, _)| value)
        } else {
            read_profile(tx, scope)?.revision
        };
        if current != revision {
            return Err(Error::business(
                "publication_conflict",
                "配置已在其他页面修改，请重新读取并核对当前草稿。",
            ));
        }
        let next = revision
            .checked_add(1)
            .ok_or_else(|| invalid("频道配置版本已达上限，请联系支持。"))?;
        tx.execute("INSERT OR IGNORE INTO publication_material_profile_history SELECT scope,revision,body FROM publication_profiles WHERE scope=?1", [scope])?;
        tx.execute("INSERT INTO publication_profiles VALUES(?1,?2,?3) ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision,body=excluded.body",
            params![scope,next,serde_json::to_string(&profile)?])?;

        Ok(())
    }
    pub(in crate::publisher) fn publication_profile(
        &self,
        channel: &str,
    ) -> Result<PublicationProfileRecord> {
        let settings = self.settings()?;
        let theater = settings
            .channel_theater
            .as_ref()
            .filter(|s| s.channel_id == channel)
            .map(|s| s.theater)
            .unwrap_or_default();
        self.theater_profile(channel, theater)
    }
    fn theater_profile(
        &self,
        channel: &str,
        theater: crate::publisher::Theater,
    ) -> Result<PublicationProfileRecord> {
        let data = self.lock()?;
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            return read_youtube_profile(&data.connection, theater, channel);
        }
        let channel = read_profile(&data.connection, &profile_scope(theater, channel))?;
        let record = if channel.profile.is_some() {
            channel
        } else {
            read_profile(&data.connection, &profile_scope(theater, ""))?
        };
        if record.profile.is_none() {
            return Ok(PublicationProfileRecord {
                scope: record.scope,
                revision: record.revision,
                profile: Some(PublicationProfile {
                    material_mode: Some(super::super::publication::MaterialMode::ReuseSource),
                    text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                    resource_mode: super::super::SourceMode::SourceWithChannel,
                    append_template: Some(false),
                    ..PublicationProfile::default()
                }),
            });
        }
        Ok(record)
    }
    pub(in crate::publisher) fn publication_input(&self, job: &Job) -> Result<PublicationInput> {
        let settings = self.settings()?;
        let channel = settings
            .channels
            .iter()
            .find(|c| c.id == job.channel_id)
            .ok_or_else(|| invalid("请先选择已授权的目标频道。"))?;
        let source_id = job
            .resource
            .as_ref()
            .map(|r| r.id.clone())
            .or_else(|| crate::publisher::video_id(&job.source_url).ok())
            .unwrap_or_else(|| job.id.clone());
        let bound = job
            .publication
            .as_ref()
            .map(|binding| self.publication_draft(&binding.draft_id))
            .transpose()?;
        let genre = bound.as_ref().and_then(|draft| draft.input.genre.clone());
        let source_keywords_approval =
            if let (Some(source), Some(bound)) = (&job.source_metadata, bound) {
                let approval = source.keyword_plan(&channel.id, "")?.approval;
                bound
                    .input
                    .source_keywords_approval
                    .filter(|previous| previous == &approval)
            } else {
                None
            };
        let automatic = self.pipeline_member(&job.id)?;
        Ok(PublicationInput {
            theater: job.theater,
            automation_policy: automatic.as_ref().map(|_| 1),
            material_mode: job.material_mode,
            text_policy: job.text_policy,
            source_keywords_approval,
            source_mode: job.source_mode,
            source_metadata: job.source_metadata.clone(),
            source_id,
            title: if job.source_title.trim().is_empty() {
                if job.title.trim().is_empty() {
                    job.name.clone()
                } else {
                    job.title.clone()
                }
            } else {
                job.source_title.clone()
            },
            facts: if job.facts.trim().is_empty() {
                job.resource
                    .as_ref()
                    .map(|r| r.description.clone())
                    .unwrap_or_default()
            } else {
                job.facts.clone()
            },
            genre,
            channel_id: channel.id.clone(),
            channel_name: automatic
                .map(|member| member.target.channel_name)
                .unwrap_or_else(|| channel.name.clone()),
        })
    }
    pub(in crate::publisher) fn prepare_publication(
        &self,
        input: PublicationInput,
    ) -> Result<PublicationDraft> {
        self.prepare_publication_for(input, None)
    }
    pub(in crate::publisher) fn prepare_job_publication(
        &self,
        job: &Job,
        mut input: PublicationInput,
    ) -> Result<PublicationDraft> {
        input.material_mode = job.material_mode;
        self.prepare_publication_for(input, Some(job))
    }
    fn prepare_publication_for(
        &self,
        input: PublicationInput,
        job: Option<&Job>,
    ) -> Result<PublicationDraft> {
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
            && let Some(binding) = job.and_then(|job| job.publication.as_ref())
        {
            let mut bound = self.publication_draft(&binding.draft_id)?;
            bound.profile.material_mode = input.material_mode.or(bound.profile.material_mode);
            return self.prepare_publication_profile_for(
                input,
                bound.profile,
                bound.profile_revision,
                job,
            );
        }
        if let Some(binding) = job
            .filter(|_| input.automation_policy == Some(1))
            .and_then(|job| job.publication.as_ref())
        {
            let mut bound = self.publication_draft(&binding.draft_id)?;
            bound.profile.material_mode = input.material_mode;
            return self.prepare_publication_profile_for(
                input,
                bound.profile,
                bound.profile_revision,
                job,
            );
        }
        let record = match self.theater_profile(&input.channel_id, input.theater) {
            Ok(record) => record,
            Err(error)
                if error.code == "publication_not_configured"
                    && input.source_mode == Some(crate::publisher::SourceMode::SourceOriginal) =>
            {
                PublicationProfileRecord {
                    scope: input.channel_id.clone(),
                    revision: 0,
                    profile: Some(PublicationProfile::default()),
                }
            }
            Err(error) => return Err(error),
        };
        let mut profile = record
            .profile
            .ok_or_else(|| invalid("请先配置说明模板。"))?;
        let mut profile_revision = record.revision;
        if let Some(binding) = job
            .filter(|job| job.material_mode.is_some() || input.automation_policy.is_some())
            .and_then(|job| job.publication.as_ref())
        {
            let bound = self.publication_draft(&binding.draft_id)?;
            profile_revision = bound.profile_revision;
            profile = bound.profile;
        }
        profile.material_mode = input.material_mode;
        profile.text_policy = input.text_policy;
        if input.text_policy.is_none() {
            profile.append_template = None;
        }
        // Channel mode is frozen on resource tasks; direct/local legacy callers keep their rules.
        profile.resource_mode = input
            .source_mode
            .unwrap_or(crate::publisher::SourceMode::ChannelRules);
        if job.is_some()
            && !profile.resource_mode.is_channel_rules()
            && profile.material_mode.is_none()
        {
            build(&input, &profile, None)?;
        }
        self.prepare_publication_profile_for(input, profile, profile_revision, job)
    }
    pub(in crate::publisher) fn prepare_publication_profile(
        &self,
        input: PublicationInput,
        profile: PublicationProfile,
        profile_revision: u32,
    ) -> Result<PublicationDraft> {
        self.prepare_publication_profile_for(input, profile, profile_revision, None)
    }
    fn prepare_publication_profile_for(
        &self,
        input: PublicationInput,
        profile: PublicationProfile,
        profile_revision: u32,
        job: Option<&Job>,
    ) -> Result<PublicationDraft> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let draft = self.prepare_publication_in(&tx, input, profile, profile_revision, job)?;
        tx.commit()?;
        Ok(draft)
    }

    pub(super) fn freeze_youtube_resource_publication(
        &self,
        tx: &Connection,
        job: &Job,
        genre: super::super::resource_library::ResourceGenre,
    ) -> Result<PublicationDraft> {
        let settings = self.read_settings(tx)?;
        let channel = super::super::google_pool::active_bound_channel(&settings)?;
        let source = job
            .resource
            .as_ref()
            .ok_or_else(|| invalid("缺少资源快照。"))?;
        let input = PublicationInput {
            theater: job.theater,
            automation_policy: None,
            material_mode: job.material_mode,
            text_policy: job.text_policy,
            source_keywords_approval: None,
            source_mode: job.source_mode,
            source_metadata: None,
            source_id: source.id.clone(),
            title: job.source_title.clone(),
            facts: job.facts.clone(),
            genre: Some(genre),
            channel_id: channel.id.clone(),
            channel_name: channel.name.clone(),
        };
        let record = read_youtube_profile(tx, job.theater, &channel.id)?;
        self.prepare_publication_in(
            tx,
            input,
            record
                .profile
                .ok_or_else(|| invalid("频道发布配置无法读取。"))?,
            record.revision,
            Some(job),
        )
    }

    pub(super) fn prepare_publication_in(
        &self,
        tx: &Connection,
        mut input: PublicationInput,
        mut profile: PublicationProfile,
        profile_revision: u32,
        job: Option<&Job>,
    ) -> Result<PublicationDraft> {
        if input.automation_policy.is_some_and(|version| version != 1) {
            return Err(invalid("当前自动文案策略不受支持。"));
        }
        profile.normalize_material_mode();
        if profile.material_mode.is_some() {
            input.material_mode = profile.material_mode;
            input.text_policy = profile.text_policy;
            input.source_mode = Some(profile.resource_mode);
        }
        validate_profile(&profile)?;
        if !input.theater.is_zh() {
            crate::publisher::publication::english::profile(&profile)?;
        }
        let fingerprint = draft_fingerprint(&profile, &input, job.map(|job| job.id.as_str()))?;
        // A task can already own the confirmed draft prepared by its automatic batch.
        // Reuse that exact input/profile before considering a task-scoped replacement.
        if let Some(job) = job
            && let Some(bound) = paid_text::pending_owned_draft(tx, job)?
        {
            if draft_fingerprint(&bound.profile, &bound.input, None)?
                == draft_fingerprint(&profile, &input, None)?
            {
                if job.publication.is_none() {
                    bind_task_draft(self, tx, job, &bound)?;
                }
                return Ok(bound);
            }
            ensure_replaceable_draft(tx, &bound)?;
        }
        if job.is_none() {
            let mut query=tx.prepare("SELECT body FROM publication_drafts WHERE source_id=?1 AND channel_id=?2 AND fingerprint!=?3")?;
            for row in query.query_map(
                params![input.source_id, input.channel_id, fingerprint],
                |r| r.get::<_, String>(0),
            )? {
                let previous: PublicationDraft = serde_json::from_str(&row?)?;
                if previous.input.theater == input.theater
                    && draft_fingerprint(&previous.profile, &previous.input, None)?
                        == previous.fingerprint
                {
                    ensure_replaceable_draft(tx, &previous)?;
                }
            }
        }
        let existing:Option<String>=tx.query_row("SELECT body FROM publication_drafts WHERE fingerprint=?1 ORDER BY rowid DESC LIMIT 1",[&fingerprint],|r|r.get(0)).optional()?;
        if let Some(body) = existing {
            let draft = serde_json::from_str(&body)?;
            if let Some(job) = job {
                bind_task_draft(self, tx, job, &draft)?;
            }
            return Ok(draft);
        }
        let (content, message) = match build(&input, &profile, None) {
            Ok(content) => (content, String::new()),
            Err(error) => (
                PublicationContent {
                    keywords: input
                        .source_metadata
                        .as_ref()
                        .map_or_else(Vec::new, |source| source.keywords()),
                    title: if profile.resource_mode.is_channel_rules() {
                        clean_title(&input.title)
                    } else {
                        input
                            .source_metadata
                            .as_ref()
                            .and_then(|source| source.title.clone())
                            .unwrap_or_else(|| input.title.clone())
                    },
                    body: String::new(),
                    hashtags: Vec::new(),
                },
                error.message,
            ),
        };
        let state = if !profile.resource_mode.is_channel_rules() && !message.is_empty() {
            PublicationState::Attention
        } else if profile.needs_ai(&input) {
            PublicationState::Pending
        } else if message.is_empty() {
            PublicationState::Ready
        } else {
            PublicationState::Attention
        };
        let notice = super::super::publication::topic_budget_notice(&input);
        let message = [message.as_str(), notice]
            .into_iter()
            .filter(|value| !value.is_empty())
            .collect::<Vec<_>>()
            .join(" ");
        let draft = PublicationDraft {
            cover_badge: None,
            overlay_text: None,
            cover_path: None,
            poster_reference: None,
            cover_request: None,
            cover_prompt: None,
            description_state: (profile.material_mode.is_some() && !profile.needs_ai(&input))
                .then_some(DescriptionState::Empty),
            cleanup: (profile.material_mode.is_some() && !profile.needs_ai(&input)).then_some(
                CleanupReport {
                    version: Some(3),
                    needs_review: false,
                    findings: Vec::new(),
                },
            ),
            cleanup_reviewed: None,

            id: new_id(),
            revision: 1,
            fingerprint,
            profile_revision,
            profile,
            input,
            state,
            content,
            message,
        };
        write_draft(tx, &draft)?;
        if let Some(job) = job {
            bind_task_draft(self, tx, job, &draft)?;
        }
        Ok(draft)
    }
    pub(in crate::publisher) fn publication_draft(&self, id: &str) -> Result<PublicationDraft> {
        read_draft(&self.lock()?.connection, id)
    }
    pub(in crate::publisher) fn mutate_publication(
        &self,
        id: &str,
        revision: u32,
        change: impl FnOnce(&mut PublicationDraft) -> Result<()>,
    ) -> Result<PublicationDraft> {
        let mut data = self.lock()?;
        let tx = data
            .connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut draft = read_draft(&tx, id)?;
        if draft.revision != revision {
            return Err(invalid("文案已变化，请重新读取。"));
        }
        change(&mut draft)?;
        draft.revision += 1;
        write_draft(&tx, &draft)?;
        tx.commit()?;
        Ok(draft)
    }
    pub(in crate::publisher) fn publication_request(
        &self,
        id: &str,
    ) -> Result<Option<PublicationRequest>> {
        let mut request = read_request(&self.lock()?.connection, id)?;
        if let Some(r) = request.as_mut().filter(|r| r.pending()) {
            self.fill_ai_header_receipt(&r.key, &mut r.upstream_request_id);
        }
        Ok(request)
    }
    #[cfg(test)]
    pub(in crate::publisher) fn save_publication_request(
        &self,
        id: &str,
        request: &PublicationRequest,
    ) -> Result<()> {
        self.lock()?.connection.execute("INSERT INTO publication_requests VALUES(?1,?2) ON CONFLICT(draft_id) DO UPDATE SET body=excluded.body",
            params![id,serde_json::to_string(request)?])?;
        Ok(())
    }
    pub(in crate::publisher) fn apply_publication(
        &self,
        id: &str,
        draft: &PublicationDraft,
        guard: &str,
        worker: bool,
    ) -> Result<Job> {
        self.apply_draft_result(id, draft, guard, worker, None)
    }

    pub(in crate::publisher) fn apply_draft_result(
        &self,
        id: &str,
        draft: &PublicationDraft,
        guard: &str,
        worker: bool,
        text_key: Option<&str>,
    ) -> Result<Job> {
        let mut data = self.lock()?;
        let upload_locked = self
            .read_secret::<serde_json::Value>(&data, &format!("upload_{id}"))?
            .is_some();
        let tx = data.connection.transaction()?;
        let mut job = self.read_job(&tx, id)?;
        if let Some(key) = text_key
            && (job
                .publication
                .as_ref()
                .is_none_or(|bound| bound.draft_id != draft.id)
                || read_draft(&tx, &draft.id)?.revision != draft.revision
                || read_request(&tx, &draft.id)?
                    .is_none_or(|r| r.key != key || r.pending() || r.abandoned))
        {
            return Err(invalid("本次文案已变化，请刷新任务后核对。"));
        }
        if publication_guard(&job)? != guard
            || job.theater != draft.input.theater
            || job.material_mode != draft.profile.material_mode
            || job.archived
            || (!worker && job.state.busy())
            || job.reviewed
            || !job.youtube_id.is_empty()
            || upload_locked
        {
            return Err(invalid("任务资料或确认状态已变化，请先核对草稿。"));
        }
        if draft.input.text_policy.is_some()
            && draft.state == PublicationState::Attention
            && draft.cleanup.is_some()
        {
            if job.channel_id != draft.input.channel_id {
                return Err(invalid("目标频道已变化。"));
            }
            // Expose an unapproved candidate in the existing editor so the user can correct it.
            job.title = draft.content.title.clone();
            job.description = draft.content.body.clone();
            job.hashtags = draft.content.hashtags.clone();
            job.source_tags = draft.content.keywords.clone();
            job.source_metadata = draft.input.source_metadata.clone();
            job.publication = Some(draft.binding());
            job.cleanup_approval = None;
            job.reviewed = false;
            job.message = draft.message.clone();
        } else {
            apply_content(&mut job, draft)?;
        }
        self.checkpoint_batch_paid(&tx, &job, Some(draft))?;
        tx.execute(
            "UPDATE jobs SET body=?1 WHERE id=?2",
            params![serde_json::to_string(&job)?, id],
        )?;
        tx.commit()?;
        Ok(job)
    }
}
