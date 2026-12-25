use super::*;
use crate::publisher::automation::*;
use crate::publisher::{Action, Audience, Stage, video_id};
use std::collections::{BTreeMap, BTreeSet};
use std::time::Instant;
mod batch_paid;
pub(super) mod ownership;
pub(super) use batch_paid::BatchPaidDecision;
mod pipeline;
mod retry;

pub(super) const TABLES: &str = "
CREATE TABLE IF NOT EXISTS automation_settings(id INTEGER PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS automation_batches(id TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS resource_claims(source_id TEXT PRIMARY KEY NOT NULL, batch_id TEXT NOT NULL, member_id TEXT NOT NULL, job_id TEXT);
CREATE TABLE IF NOT EXISTS upload_ledger(video_id TEXT PRIMARY KEY NOT NULL, job_id TEXT NOT NULL, channel_id TEXT NOT NULL, day TEXT, uploaded_at REAL);
CREATE TABLE IF NOT EXISTS automation_baselines(channel_id TEXT NOT NULL, day TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(channel_id,day));
CREATE TABLE IF NOT EXISTS automation_cursors(channel_id TEXT PRIMARY KEY NOT NULL, position INTEGER NOT NULL, selection_position INTEGER, selection_percent INTEGER);
";

pub(super) fn migrate_claims(db: &Connection, version: u32) -> Result<()> {
    if version < 23 {
        db.execute_batch("ALTER TABLE resource_claims RENAME TO resource_claims_old;
                CREATE TABLE resource_claims(theater TEXT NOT NULL CHECK(theater IN ('zh','en')), source_id TEXT NOT NULL, batch_id TEXT NOT NULL, member_id TEXT NOT NULL, job_id TEXT, PRIMARY KEY(theater,source_id));
                INSERT INTO resource_claims SELECT 'zh',source_id,batch_id,member_id,job_id FROM resource_claims_old;
                DROP TABLE resource_claims_old;")?;
    }
    Ok(())
}

pub(super) fn migrate_selection(db: &Connection, version: u32) -> Result<()> {
    if version < 20 {
        let has_column: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_table_info('automation_cursors') WHERE name='selection_position')",
            [], |row| row.get(0),
        )?;
        if !has_column {
            db.execute_batch("ALTER TABLE automation_cursors ADD COLUMN selection_position INTEGER; ALTER TABLE automation_cursors ADD COLUMN selection_percent INTEGER;")?;
        }
    }
    Ok(())
}

fn read_batch(db: &Connection, id: &str) -> Result<AutomationBatch> {
    let body: String = db
        .query_row(
            "SELECT body FROM automation_batches WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| invalid("该自动批次不存在，请刷新工作台。"))?;
    let batch: AutomationBatch = serde_json::from_str(&body)?;
    batch.validate_pipeline()?;
    Ok(batch)
}
pub(super) fn write_batch(db: &Connection, batch: &AutomationBatch) -> Result<()> {
    batch.validate_pipeline()?;
    db.execute("INSERT INTO automation_batches VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
        params![batch.id,serde_json::to_string(batch)?])?;
    Ok(())
}

pub(super) fn checkpoint_resource_cover(db: &Connection, before: &Job, job: &Job) -> Result<()> {
    if before.cover_path == job.cover_path
        || job.action != Some(Action::ResourcePublish)
        || job.state != JobState::Running
    {
        return Ok(());
    }
    let Some(member_id) = &job.automation_member else {
        return Ok(());
    };
    let expected = job_fingerprint(before)?;
    let mut metadata = job.clone();
    metadata.cover_path = before.cover_path.clone();
    if job_fingerprint(&metadata)? != expected {
        return Ok(());
    }
    let batch_id: Option<String> = db
        .query_row(
            "SELECT batch_id FROM resource_claims WHERE job_id=?1 AND member_id=?2",
            params![job.id, member_id],
            |row| row.get(0),
        )
        .optional()?;
    let Some(batch_id) = batch_id else {
        return Ok(());
    };
    let mut batch = read_batch(db, &batch_id)?;
    if let Some(member) = batch.members.iter_mut().find(|member| {
        member.id == *member_id
            && member.job_id.as_deref() == Some(&job.id)
            && member.state == MemberState::Running
            && member.job_fingerprint.as_ref() == Some(&expected)
    }) {
        // An internal poster checkpoint and its approval fingerprint must commit together.
        // User imports run while idle and continue to require a new confirmation.
        member.job_fingerprint = Some(job_fingerprint(job)?);
        batch.revision += 1;
        write_batch(db, &batch)?;
    }
    Ok(())
}

pub(super) fn migrate_upload_ledger(db: &Connection, jobs: &[Job]) -> Result<()> {
    for job in jobs.iter().filter(|job| !job.youtube_id.is_empty()) {
        // Historical IDs have no durable channel-readback evidence. The user confirms
        // their daily baseline before these records stop holding an unknown slot.
        db.execute(
            "INSERT OR IGNORE INTO upload_ledger VALUES(?1,?2,?3,NULL,NULL)",
            params![job.youtube_id, job.id, job.channel_id],
        )?;
    }
    Ok(())
}

impl Workspace {
    pub(in crate::publisher) fn edit_publication_evidence(
        &self,
        id: &str,
        revision: u64,
        member_id: &str,
        facts: String,
    ) -> Result<AutomationBatch> {
        if facts.chars().count() > 20000 {
            return Err(invalid("剧情依据最多20000字。"));
        }
        let at = self.resource_time()?.unwrap_or(f64::MAX);
        let batch = self
            .automation_batch()?
            .filter(|b| b.id == id)
            .ok_or_else(|| invalid("本批清单不存在。"))?;
        if batch.revision != revision
            || batch.state != AutomationState::Preview
            || batch.expires_at <= at
        {
            return Err(invalid("清单已变化或到期，请重新准备。"));
        }
        let member = batch
            .members
            .iter()
            .find(|m| m.id == member_id)
            .ok_or_else(|| invalid("清单成员不存在。"))?;
        if member.publication_confirmed || member.job_id.is_some() {
            return Err(invalid("本条文案已确认，请保留原发布资料。"));
        }
        let previous = member
            .publication
            .as_ref()
            .ok_or_else(|| invalid("本条文案草稿不存在。"))?;
        let mut input = previous.input.clone();
        input.facts = facts;
        let draft = self.prepare_publication_profile(
            input,
            previous.profile.clone(),
            previous.profile_revision,
        )?;
        self.mutate_automation(id, |batch| {
            if batch.revision != revision || batch.state != AutomationState::Preview {
                return Err(invalid("清单已变化，请重新核对。"));
            }
            let member = batch
                .members
                .iter_mut()
                .find(|m| m.id == member_id)
                .ok_or_else(|| invalid("清单成员不存在。"))?;
            member.publication = Some(draft.clone());
            member.message = draft.message.clone();
            member.state = if draft.state == crate::publisher::publication::PublicationState::Ready
            {
                MemberState::Pending
            } else {
                MemberState::Attention
            };
            batch.digest = digest(batch)?;
            Ok(())
        })
    }
    pub(in crate::publisher) fn review_publication_batch(
        &self,
        id: &str,
        revision: u64,
    ) -> Result<AutomationBatch> {
        let at = self
            .resource_time()?
            .ok_or_else(|| invalid("请先核对服务器时间。"))?;
        self.mutate_automation(id, |batch| {
            if batch.revision != revision
                || !matches!(
                    batch.state,
                    AutomationState::Paused | AutomationState::Attention
                )
                || batch.publication_version != Some(1)
                || batch.expires_at <= at
            {
                return Err(invalid("本批文案确认已变化或到期，请结束后重新准备。"));
            }
            if !batch
                .members
                .iter()
                .any(|m| m.publication.is_some() && !m.publication_confirmed && m.job_id.is_none())
            {
                return Err(invalid("本批没有可补充的未确认文案。"));
            }
            batch.state = AutomationState::Preview;
            batch.message = "请补充待处理文案，再核对就绪成员并确认。".into();
            batch.digest = digest(batch)?;
            Ok(())
        })
    }
    pub(in crate::publisher) fn edit_publication_member(
        &self,
        id: &str,
        revision: u64,
        member_id: &str,
        mut content: crate::publisher::publication::PublicationContent,
    ) -> Result<AutomationBatch> {
        use crate::publisher::publication::{PublicationState, normalize_tags, validate_content};
        content.hashtags = normalize_tags(&content.hashtags)?;
        validate_content(&content)?;
        let at = self.resource_time()?.unwrap_or(f64::MAX);
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, id)?;
        if batch.revision != revision
            || batch.state != AutomationState::Preview
            || batch.expires_at <= at
        {
            return Err(invalid("清单已变化或到期，请重新准备。"));
        }
        let member = batch
            .members
            .iter_mut()
            .find(|m| m.id == member_id)
            .ok_or_else(|| invalid("清单成员不存在。"))?;
        if member.publication_confirmed || member.job_id.is_some() {
            return Err(invalid("本条文案已确认，请保留原发布资料。"));
        }
        let previous = member
            .publication
            .as_ref()
            .ok_or_else(|| invalid("请先准备发布文案。"))?;
        let mut draft = super::publication::read_draft(&tx, &previous.id)?;
        if !draft.profile.resource_mode.is_channel_rules() && draft.input.source_metadata.is_none()
        {
            return Err(invalid("原视频资料尚未读取，请先重试准备本条。"));
        }
        if draft.profile.material_mode != Some(crate::publisher::MaterialMode::ReuseSource)
            && !draft.profile.resource_mode.is_channel_rules()
            && draft.input.source_metadata.as_ref().is_none_or(|source| {
                source
                    .thumbnail
                    .as_ref()
                    .is_none_or(|url| url.trim().is_empty())
            })
        {
            return Err(invalid(
                "原封面尚未读取，请重试准备本条或改用手动任务补充。",
            ));
        }
        if draft.revision != previous.revision {
            return Err(invalid("文案已变化，请重新读取。"));
        }
        content.title = crate::publisher::publication::title_prefix::apply(
            &content.title,
            draft.profile.title_prefix.as_deref(),
        )?;
        validate_content(&content)?;
        draft.content = content;
        if draft.input.text_policy.is_some() {
            if let Some(report) = draft.cleanup.as_mut() {
                report.needs_review = true;
            } else if draft.profile.material_mode.is_none() {
                return Err(invalid("请先生成AI清理结果，再编辑并核对。"));
            }
            if draft.profile.material_mode.is_some() {
                draft.description_state = Some(crate::publisher::DescriptionState::Manual);
            }
            draft.cleanup_reviewed = None;
        }
        draft.state = if draft.input.text_policy.is_some() {
            PublicationState::Attention
        } else {
            PublicationState::Ready
        };
        draft.message.clear();
        draft.revision += 1;
        super::publication::write_draft(&tx, &draft)?;
        member.state = if draft.state == PublicationState::Ready {
            MemberState::Pending
        } else {
            MemberState::Attention
        };
        member.publication = Some(draft);
        member.message.clear();
        batch.revision += 1;
        batch.digest = digest(&batch)?;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(batch)
    }
    pub(in crate::publisher) fn set_resource_clock(&self, timestamp: f64) -> Result<()> {
        if !timestamp.is_finite() || timestamp < 0.0 {
            return Err(invalid("服务器时间无效，请重新读取资源。"));
        }
        *self
            .resource_clock
            .lock()
            .map_err(|e| Error::internal("resource clock", e))? = Some((timestamp, Instant::now()));
        Ok(())
    }
    pub(in crate::publisher) fn resource_time(&self) -> Result<Option<f64>> {
        Ok(self
            .resource_clock
            .lock()
            .map_err(|e| Error::internal("resource clock", e))?
            .map(|(time, at)| time + at.elapsed().as_secs_f64()))
    }
    pub(in crate::publisher) fn automation_config(&self) -> Result<AutomationConfig> {
        self.load_automation_config(false)
    }
    pub(in crate::publisher) fn load_automation_config(
        &self,
        for_selection: bool,
    ) -> Result<AutomationConfig> {
        self.automation_config_in(&self.lock()?.connection, for_selection)
    }
    pub(super) fn automation_config_in(
        &self,
        db: &Connection,
        for_selection: bool,
    ) -> Result<AutomationConfig> {
        let body: Option<String> = db
            .query_row("SELECT body FROM automation_settings WHERE id=1", [], |r| {
                r.get(0)
            })
            .optional()?;
        if for_selection && let Some(raw) = &body {
            let saved: serde_json::Value = serde_json::from_str(raw)?;
            if saved["channels"]
                .as_array()
                .is_some_and(|channels| channels.iter().any(|ch| ch["genre"] == "novel"))
            {
                return Err(invalid(
                    "原选片分类「小说推文」已下线，请重新选择频道分类并保存。",
                ));
            }
        }
        let mut config = body
            .map(|s| serde_json::from_str::<AutomationConfig>(&s))
            .transpose()?
            .unwrap_or_default();
        config.validate()?;
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            if for_selection && config.channels.len() > 1 {
                return Err(invalid(
                    "原选片配置含多个频道，请在发布频道重新保存唯一频道的策略。",
                ));
            }
            let settings = self.read_settings(db)?;
            if let Ok(bound) = crate::publisher::google_pool::active_bound_channel(&settings) {
                let audience = bound_audience(&settings, &bound.id).unwrap_or(Audience::General);
                let theater = settings.bound_theater().unwrap_or_default();
                let existing = config.channels.into_iter().find(|target| {
                    target.channel_id == bound.id && target.account_id == bound.account_id
                });
                if existing.is_none() {
                    config.selection_defaults = Some(SelectionPolicy::default());
                }
                let mut channel = existing.unwrap_or_else(|| AutomationChannel {
                    theater,
                    selection_override: None,
                    account_id: bound.account_id.clone(),
                    channel_id: bound.id.clone(),
                    application_id: String::new(),
                    account_label: bound.account_label.clone(),
                    channel_name: bound.name.clone(),
                    target: 10,
                    genre: None,
                    visibility: crate::publisher::Visibility::Public,
                    audience,
                });
                channel.audience = audience;
                channel.theater = theater;
                config.channels = vec![channel];
            }
        }
        Ok(config)
    }
    pub(in crate::publisher) fn save_automation_config(
        &self,
        config: &AutomationConfig,
    ) -> Result<()> {
        Self::write_automation_config(&self.lock()?.connection, config)
    }
    pub(super) fn write_automation_config(
        db: &Connection,
        config: &AutomationConfig,
    ) -> Result<()> {
        config.validate()?;
        db.execute("INSERT INTO automation_settings VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
            [serde_json::to_string(config)?])?;
        Ok(())
    }
    pub(in crate::publisher) fn automation_batches(&self) -> Result<Vec<AutomationBatch>> {
        let data = self.lock()?;
        let mut query = data
            .connection
            .prepare("SELECT body FROM automation_batches ORDER BY rowid DESC")?;
        let bodies = query
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        bodies
            .into_iter()
            .map(|s| {
                let batch: AutomationBatch = serde_json::from_str(&s)?;
                batch.validate_pipeline()?;
                Ok(batch)
            })
            .collect()
    }
    pub(in crate::publisher) fn automation_batch(&self) -> Result<Option<AutomationBatch>> {
        let batches = self.automation_batches()?;
        Ok(batches
            .iter()
            .find(|b| !matches!(b.state, AutomationState::Completed | AutomationState::Ended))
            .cloned()
            .or_else(|| batches.into_iter().next()))
    }
    pub(in crate::publisher) fn mutate_automation(
        &self,
        id: &str,
        change: impl FnOnce(&mut AutomationBatch) -> Result<()>,
    ) -> Result<AutomationBatch> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, id)?;
        change(&mut batch)?;
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(batch)
    }
    #[cfg(test)]
    pub(in crate::publisher) fn automation_cursor(&self, channel: &str) -> Result<u64> {
        Ok(self
            .lock()?
            .connection
            .query_row(
                "SELECT position FROM automation_cursors WHERE channel_id=?1",
                [channel],
                |r| r.get::<_, u32>(0),
            )
            .optional()?
            .map(u64::from)
            .unwrap_or(0))
    }
    pub(in crate::publisher) fn selection_cursor(&self, channel: &str, percent: u8) -> Result<u64> {
        let data = self.lock()?;
        let value = data.connection.query_row(
            "SELECT position, selection_position, selection_percent FROM automation_cursors WHERE channel_id=?1",
            [channel], |row| Ok((row.get::<_, u32>(0)?, row.get::<_, Option<u32>>(1)?, row.get::<_, Option<u8>>(2)?)),
        ).optional()?;
        match value {
            Some((_, Some(position), Some(saved))) if position < 100 && saved <= 100 => {
                Ok(if saved == percent {
                    u64::from(position)
                } else {
                    0
                })
            }
            Some((position, None, None)) if position < 5 => Ok(if percent == 60 {
                u64::from(position)
            } else {
                0
            }),
            None => Ok(0),
            _ => Err(invalid("选片比例游标无效，请保留工作区后核对。")),
        }
    }
    fn validate_batch_binding(&self, db: &Connection, batch: &AutomationBatch) -> Result<()> {
        if !self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            return Ok(());
        }
        let settings = self.read_settings(db)?;
        let [target] = batch
            .selection_config
            .as_ref()
            .map(|c| c.channels.as_slice())
            .unwrap_or_default()
        else {
            return Err(invalid("请为当前唯一绑定频道重新准备清单。"));
        };
        validate_bound_target(&settings, &target.account_id, &target.channel_id)?;
        if settings.bound_theater()? != batch.theater || target.theater != batch.theater {
            return Err(invalid("批次剧场与当前绑定频道不一致。"));
        }
        Ok(())
    }
    pub(in crate::publisher) fn reserve_automation(&self, batch: &AutomationBatch) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        if self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
        {
            let [target] = batch
                .selection_config
                .as_ref()
                .map(|c| c.channels.as_slice())
                .unwrap_or_default()
            else {
                return Err(invalid("请为当前唯一绑定频道重新准备清单。"));
            };
            let settings = self.read_settings(&tx)?;
            validate_bound_target(&settings, &target.account_id, &target.channel_id)?;
            if settings.bound_theater()? != batch.theater
                || bound_audience(&settings, &target.channel_id).unwrap_or(Audience::General)
                    != target.audience
            {
                return Err(invalid("准备期间频道受众已变化，请重新准备清单。"));
            }
        }
        // Existing unresolved plans must be resumed or explicitly ended.
        let mut query = tx.prepare("SELECT body FROM automation_batches")?;
        let bodies = query
            .query_map([], |r| r.get::<_, String>(0))?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        drop(query);
        for body in bodies {
            let old: AutomationBatch = serde_json::from_str(&body)?;
            if !matches!(
                old.state,
                AutomationState::Completed | AutomationState::Ended
            ) {
                return Err(invalid("已有未完成批次，请继续或结束该批次。"));
            }
        }
        for member in &batch.members {
            let claimed: Option<Option<String>> = tx
                .query_row(
                    "SELECT job_id FROM resource_claims WHERE source_id=?1 AND theater=?2",
                    [member.resource.id.as_str(), batch.theater.as_str()],
                    |r| r.get(0),
                )
                .optional()?;
            match claimed {
                Some(Some(job)) if member.job_id.as_deref() == Some(&job) => {
                    tx.execute(
                        "UPDATE resource_claims SET batch_id=?1,member_id=?2 WHERE source_id=?3 AND theater=?4",
                        params![batch.id, member.id, member.resource.id,batch.theater.as_str()],
                    )?;
                }
                Some(_) => return Err(invalid("部分资源已被其他任务占用，请重新准备清单。")),
                None => {
                    tx.execute(
                        "INSERT INTO resource_claims VALUES(?5,?1,?2,?3,?4)",
                        params![
                            member.resource.id,
                            batch.id,
                            member.id,
                            member.job_id,
                            batch.theater.as_str()
                        ],
                    )?;
                }
            }
        }
        pipeline::recovery::reserve(&tx, batch)?;
        write_batch(&tx, batch)?;
        tx.commit()?;
        Ok(())
    }
    pub(in crate::publisher) fn confirm_automation(
        &self,
        id: &str,
        revision: u64,
        digest: &str,
        rights: bool,
        reviewed: bool,
        baselines: &[DailyBaseline],
    ) -> Result<AutomationBatch> {
        let youtube = self
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner);
        let at = self
            .resource_time()?
            .ok_or_else(|| invalid("请重新核对服务器时间后开始。"))?;
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, id)?;
        self.validate_batch_binding(&tx, &batch)?;
        if batch.digest != digest {
            return Err(invalid("清单已变化，请重新核对。"));
        }
        if batch.state == AutomationState::Running
            || (!youtube && batch.state == AutomationState::Countdown)
        {
            return Ok(batch);
        }
        if youtube && batch.state == AutomationState::Countdown {
            batch.state = AutomationState::Running;
            batch.revision += 1;
            batch.message = "正在执行已确认的批次。".into();
            write_batch(&tx, &batch)?;
            tx.commit()?;
            return Ok(batch);
        }
        if batch.state != AutomationState::Preview
            || batch.revision != revision
            || batch.expires_at <= at
            || (!youtube && (!rights || !reviewed))
            || batch.members.is_empty()
        {
            return Err(invalid("请核对有效清单，并确认内容授权和本批资料。"));
        }
        let channels: BTreeSet<_> = batch
            .members
            .iter()
            .map(|m| m.target.channel_id.as_str())
            .collect();
        let by_channel: BTreeMap<_, _> = baselines
            .iter()
            .map(|baseline| (baseline.channel_id.as_str(), baseline))
            .collect();
        if by_channel.len() != baselines.len() || (!youtube && by_channel.len() != channels.len()) {
            return Err(invalid("请核对所有参与频道的今日额外上传数量。"));
        }
        if baselines.iter().any(|baseline| {
            !channels.contains(baseline.channel_id.as_str())
                || baseline.count > 10000
                || (!youtube && !baseline.acknowledge_unknown)
        }) {
            return Err(invalid("请确认今日额外上传与历史待核对基线。"));
        }
        let today = day(at);
        for channel in channels {
            let count = match by_channel.get(channel) {
                Some(baseline) => baseline.count,
                None => tx
                    .query_row(
                        "SELECT count FROM automation_baselines WHERE channel_id=?1 AND day=?2",
                        params![channel, today],
                        |row| row.get(0),
                    )
                    .optional()?
                    .unwrap_or_default(),
            };
            tx.execute("INSERT INTO automation_baselines VALUES(?1,?2,?3) ON CONFLICT(channel_id,day) DO UPDATE SET count=excluded.count",
                params![channel,today,count])?;
            tx.execute("UPDATE upload_ledger SET day='legacy_baseline' WHERE channel_id=?1 AND day IS NULL", [channel])?;
            tx.execute("UPDATE retained_uploads SET baseline_acknowledged=1 WHERE channel_id=?1 AND video_id=''", [channel])?;
        }
        for member in &batch.members {
            if member.target.audience == Audience::Unknown {
                return Err(invalid("请为各频道明确儿童内容选项后重新生成清单。"));
            }
        }
        if batch.pipeline.is_none()
            && batch.publication_version == Some(1)
            && !batch.members.iter().any(|m| {
                m.job_id.is_some()
                    || m.publication.as_ref().is_some_and(|p| {
                        p.state == crate::publisher::publication::PublicationState::Ready
                    })
            })
        {
            return Err(invalid("本批尚无就绪的发布文案，请先生成或编辑。"));
        }
        for member in &mut batch.members {
            if batch.pipeline.is_none()
                && batch.publication_version == Some(1)
                && member.job_id.is_none()
                && member.publication.as_ref().is_none_or(|p| {
                    p.state != crate::publisher::publication::PublicationState::Ready
                })
            {
                member.state = MemberState::Attention;
            }
            if member
                .publication
                .as_ref()
                .is_some_and(|p| p.state == crate::publisher::publication::PublicationState::Ready)
            {
                member.publication_confirmed = true;
            }
        }
        (batch.state, batch.message) = if youtube {
            (AutomationState::Running, "正在执行已确认的批次。".into())
        } else {
            (
                AutomationState::Countdown,
                "本批已确认，正在倒计时。".into(),
            )
        };
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(batch)
    }
    pub(in crate::publisher) fn end_automation(&self, id: &str) -> Result<()> {
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, id)?;
        if batch.state.executing() {
            return Err(invalid("请先暂停并等待当前任务安全停止。"));
        }
        for member in &mut batch.members {
            if member.job_id.is_none() {
                tx.execute("DELETE FROM resource_claims WHERE source_id=?1 AND batch_id=?2 AND theater=?3 AND job_id IS NULL",
                    params![member.resource.id,id,batch.theater.as_str()])?;
                member.state = MemberState::Released;
            }
        }
        batch.state = AutomationState::Ended;
        batch.manual_retry = None;
        batch.revision += 1;
        batch.message = "本批已结束，已有文件和上传记录保留。".into();
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(())
    }
    pub(in crate::publisher) fn automation_job(
        &self,
        batch_id: &str,
        member_id: &str,
    ) -> Result<Job> {
        let mut data = self.lock()?;
        let before = read_batch(&data.connection, batch_id)?;
        let previous = before
            .members
            .iter()
            .find(|m| m.id == member_id)
            .and_then(|m| m.job_id.as_ref());
        let upload_session = if let Some(id) = previous {
            self.read_secret::<crate::publisher::UploadSession>(&data, &format!("upload_{id}"))?
        } else {
            None
        };
        let tx = data.connection.transaction()?;
        let mut batch = read_batch(&tx, batch_id)?;
        self.validate_batch_binding(&tx, &batch)?;
        if batch.state != AutomationState::Running {
            return Err(invalid("自动批次已暂停。"));
        }
        let member = batch
            .members
            .iter_mut()
            .find(|m| m.id == member_id)
            .ok_or_else(|| invalid("批次成员不存在。"))?;
        if member.upload_recovery == Some(UploadRecovery::RequiresApproval) {
            return Err(invalid("旧上传会话已解除，请在原批次重新确认重试。"));
        }
        if batch.pipeline.is_none()
            && batch.publication_version == Some(1)
            && member.publication.is_some()
            && !member.publication_confirmed
        {
            return Err(invalid("本条发布文案尚未重新确认。"));
        }
        let mut job = if let Some(id) = &member.job_id {
            let old = self.read_job(&tx, id)?;
            if old.theater != batch.theater
                || old.google_account_id != member.target.account_id
                || old.channel_id != member.target.channel_id
                || old.archived
            {
                return Err(invalid("原任务的频道或状态已变化，请到工作台核对。"));
            }
            if let Some(expected) = &member.job_fingerprint
                && job_fingerprint(&old)? != *expected
            {
                return Err(invalid("原任务资料已修改，请结束本批并重新核对清单。"));
            }
            old
        } else {
            let id = new_id();
            Job {
                id,
                created: now(),
                duration: member
                    .selection
                    .as_ref()
                    .and_then(|selection| selection.duration_seconds)
                    .filter(|seconds| *seconds > 0)
                    .map(|seconds| seconds as f64),
                ..Job::default()
            }
        };
        job.google_account_id = member.target.account_id.clone();
        job.channel_id = member.target.channel_id.clone();
        if member.upload_recovery == Some(UploadRecovery::BoundVideo)
            && !crate::publisher::rules::valid_video_id(&job.youtube_id)
        {
            return Err(invalid(
                "已核对视频的上传关联已变化，请先核对 Studio 结果。",
            ));
        }
        let upload_only = member.upload_recovery == Some(UploadRecovery::BoundVideo)
            || member.approved_upload(&job);
        if job.youtube_id.is_empty()
            && upload_session
                .as_ref()
                .is_some_and(|s| s.creating && s.url.is_empty())
        {
            return Err(invalid("上传创建结果不明，请先在 Studio 核对上传结果。"));
        }
        if !upload_only && job.youtube_id.is_empty() && upload_session.is_none() {
            if let Some(draft) = &member.publication {
                if batch.pipeline.is_some()
                    && draft.state != crate::publisher::publication::PublicationState::Ready
                {
                    job.title = if self
                        .owner()
                        .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
                    {
                        String::new()
                    } else {
                        member.resource.title.clone()
                    };
                    job.material_mode = draft.profile.material_mode;
                    job.text_policy = draft.profile.text_policy;
                    job.source_mode = Some(draft.profile.resource_mode);
                    job.publication = Some(draft.binding());
                } else {
                    crate::publisher::publication::apply_content(&mut job, draft)?;
                }
                job.publication_required = true;
            } else {
                job.title = member.resource.title.clone();
                job.description = member.resource.description.clone();
            }
            job.name = member.resource.title.clone();
            job.visibility = member.target.visibility;
            job.audience = member.target.audience;
            job.rights = true;
            job.reviewed = batch.pipeline.is_none();
        }
        job.theater = batch.theater;
        if !upload_only {
            job.source_url = member.resource.url.clone();
            job.source_title = member.resource.title.clone();
            job.resource = Some(member.resource.clone());
        }
        job.automation_member = Some(member.id.clone());
        job.action = Some(if upload_only {
            Action::Upload
        } else {
            Action::ResourcePublish
        });
        if !upload_only && job.text_policy.is_some() {
            job.cleanup_approval = Some(crate::publisher::publication::cleanup::job_fingerprint(
                &job,
            )?);
        }
        if let Some(owner) = &self.owner {
            job.owner_id = Some(owner.account_id.clone());
            job.product_id = Some(owner.product_id.clone());
        }
        tx.execute(
            "INSERT INTO jobs VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
            params![job.id, serde_json::to_string(&job)?],
        )?;
        tx.execute("UPDATE resource_claims SET job_id=?1 WHERE source_id=?2 AND batch_id=?3 AND member_id=?4 AND theater=?5",
            params![job.id,member.resource.id,batch.id,member.id,batch.theater.as_str()])?;
        if !member.cursor_advanced {
            if let Some(selection) = &member.selection {
                tx.execute("INSERT INTO automation_cursors(channel_id,position,selection_position,selection_percent) VALUES(?1,0,?2,?3) ON CONFLICT(channel_id) DO UPDATE SET selection_position=excluded.selection_position,selection_percent=excluded.selection_percent",
                    params![job.channel_id, (u32::from(selection.phase)+1)%100, selection.policy.hot_percent])?;
            } else {
                tx.execute("INSERT INTO automation_cursors(channel_id,position) VALUES(?1,1) ON CONFLICT(channel_id) DO UPDATE SET position=(position+1)%5", [&job.channel_id])?;
            }
            member.cursor_advanced = true;
        }
        member.job_id = Some(job.id.clone());
        member.state = MemberState::Running;
        member.message.clear();
        member.job_fingerprint = Some(job_fingerprint(&job)?);
        batch.revision += 1;
        write_batch(&tx, &batch)?;
        tx.commit()?;
        Ok(job)
    }
    pub(in crate::publisher) fn record_uploaded(&self, job: &Job) -> Result<()> {
        if job.youtube_id.is_empty() {
            return Ok(());
        }
        let at = self.resource_time()?;
        let data = self.lock()?;
        let existing: Option<String> = data
            .connection
            .query_row(
                "SELECT channel_id FROM upload_ledger WHERE video_id=?1",
                [&job.youtube_id],
                |r| r.get(0),
            )
            .optional()?;
        if existing.as_ref().is_some_and(|c| c != &job.channel_id) {
            return Err(invalid("上传记录的频道归属冲突，请核对。"));
        }
        data.connection.execute(
            "INSERT OR IGNORE INTO upload_ledger VALUES(?1,?2,?3,?4,?5)",
            params![job.youtube_id, job.id, job.channel_id, at.map(day), at],
        )?;
        Ok(())
    }
    pub(in crate::publisher) fn automation_daily(
        &self,
        channels: &[AutomationChannel],
    ) -> Result<Vec<AutomationDaily>> {
        let today = day(self.resource_time()?.unwrap_or_else(now));
        let batches = self.automation_batches()?;
        let data = self.lock()?;
        let jobs = self.read_jobs(&data.connection)?;
        let mut result = Vec::new();
        for channel in channels {
            let uploaded: usize = data.connection.query_row(
                "SELECT count(*) FROM upload_ledger WHERE channel_id=?1 AND day=?2",
                params![channel.channel_id, today],
                |r| r.get::<_, u32>(0).map(|v| v as usize),
            )?;
            let legacy: usize = data.connection.query_row(
                "SELECT count(*) FROM upload_ledger WHERE channel_id=?1 AND day IS NULL",
                [&channel.channel_id],
                |r| r.get::<_, u32>(0).map(|v| v as usize),
            )?;
            let external: u32 = data
                .connection
                .query_row(
                    "SELECT count FROM automation_baselines WHERE channel_id=?1 AND day=?2",
                    params![channel.channel_id, today],
                    |r| r.get(0),
                )
                .optional()?
                .unwrap_or(0);
            // Local removal does not prove that an accepted upload never reached Google.
            // Known video IDs remain in upload_ledger; unknown sessions retain one slot.
            let retained_unknown: usize = data.connection.query_row(
                "SELECT count(*) FROM retained_uploads WHERE channel_id=?1 AND video_id='' AND baseline_acknowledged=0",
                [&channel.channel_id],
                |r| r.get::<_, u32>(0).map(|v| v as usize),
            )?;
            let mut unknown = legacy + retained_unknown;
            let mut reserved = BTreeSet::new();
            for job in jobs.iter().filter(|j| j.channel_id == channel.channel_id) {
                if !job.youtube_id.is_empty() {
                    let recorded: bool = data.connection.query_row(
                        "SELECT EXISTS(SELECT 1 FROM upload_ledger WHERE video_id=?1)",
                        [&job.youtube_id],
                        |row| row.get(0),
                    )?;
                    if !recorded {
                        unknown += 1;
                    }
                } else if self
                    .read_secret::<serde_json::Value>(&data, &format!("upload_{}", job.id))?
                    .is_some()
                {
                    unknown += 1;
                } else if job.state.busy()
                    && job.action == Some(Action::Upload)
                    && job.automation_member.is_none()
                {
                    reserved.insert(format!("job:{}", job.id));
                }
            }
            for batch in &batches {
                if matches!(
                    batch.state,
                    AutomationState::Ended | AutomationState::Completed
                ) {
                    continue;
                }
                for member in batch.members.iter().filter(|m| {
                    m.target.channel_id == channel.channel_id && m.state != MemberState::Released
                }) {
                    let job = member
                        .job_id
                        .as_ref()
                        .and_then(|id| jobs.iter().find(|j| &j.id == id));
                    if job.is_some_and(|j| !j.youtube_id.is_empty()) {
                        continue;
                    }
                    if let Some(job) = job
                        && self
                            .read_secret::<serde_json::Value>(&data, &format!("upload_{}", job.id))?
                            .is_some()
                    {
                        continue;
                    }
                    reserved.insert(member.id.clone());
                }
            }
            let held = reserved.len().min(
                usize::from(channel.target).saturating_sub(uploaded + unknown + external as usize),
            );
            result.push(AutomationDaily {
                channel_id: channel.channel_id.clone(),
                target: channel.target,
                uploaded,
                unknown,
                reserved: held,
                external,
                remaining: usize::from(channel.target)
                    .saturating_sub(uploaded + unknown + external as usize + held),
            });
        }
        Ok(result)
    }
    pub(in crate::publisher) fn require_automation_upload_slot(&self, job: &Job) -> Result<()> {
        if !matches!(job.action, Some(Action::Upload | Action::ResourcePublish)) {
            return Ok(());
        }
        let Some(member_id) = &job.automation_member else {
            return Ok(());
        };
        let member = self
            .automation_batches()?
            .into_iter()
            .flat_map(|batch| batch.members)
            .find(|member| member.id == *member_id && member.job_id.as_deref() == Some(&job.id))
            .ok_or_else(|| invalid("原自动任务的频道绑定缺失，请核对本批清单。"))?;
        if member.upload_recovery.is_some() {
            return Err(invalid("该任务仍有上传核对记录，不能创建或传输新视频。"));
        }
        let target = member.target;
        if target.channel_id != job.channel_id || target.account_id != job.google_account_id {
            return Err(invalid("原自动任务的频道绑定已变化，请重新核对。"));
        }
        let counts = self.automation_daily(std::slice::from_ref(&target))?;
        let own_unknown = usize::from(job.youtube_id.is_empty() && self.upload_locked(job)?);
        let other_uploads = counts[0].uploaded
            + counts[0].unknown.saturating_sub(own_unknown)
            + counts[0].external as usize;
        if other_uploads >= usize::from(target.target) {
            return Err(Error::business(
                "automation_daily_limit",
                "今日名额已用完，原任务和上传会话已保留，待有剩余名额后继续。",
            ));
        }
        Ok(())
    }
    pub(in crate::publisher) fn resource_usage(&self) -> Result<Vec<ResourceUsage>> {
        self.resource_usage_with_history(
            !self
                .owner()
                .is_some_and(crate::publisher::platform_account::valid_youtube_owner),
        )
    }

    pub(in crate::publisher) fn resource_usage_with_history(
        &self,
        include_obsolete_manual: bool,
    ) -> Result<Vec<ResourceUsage>> {
        let data = self.lock()?;
        let jobs = self.read_jobs(&data.connection)?;
        let mut grouped: BTreeMap<_, Vec<&Job>> = BTreeMap::new();
        for job in &jobs {
            if self.superseded_manual_archive(&data.connection, job)?
                || (!include_obsolete_manual
                    && job.archived
                    && job.youtube_id.is_empty()
                    && Self::unpublished_manual_claim(&data.connection, &job.id)?)
            {
                continue;
            }
            if let Ok(id) = video_id(&job.source_url) {
                grouped.entry((job.theater, id)).or_default().push(job);
            }
        }
        let mut result = Vec::new();
        for ((theater, id), records) in grouped {
            let job = records
                .iter()
                .copied()
                .find(|j| !j.youtube_id.is_empty())
                .unwrap_or(records[0]);
            let state = if records.len() > 1 {
                "attention"
            } else if job.state == JobState::Done {
                "published"
            } else if job.state == JobState::Error || job.state == JobState::Paused {
                "attention"
            } else if !job.youtube_id.is_empty()
                || matches!(job.stage, Stage::Creating | Stage::Uploading)
            {
                "uploading"
            } else if job.state == JobState::Running && job.stage == Stage::Download {
                "downloading"
            } else if !job.video_path.is_empty() && Path::new(&job.video_path).is_file() {
                "downloaded"
            } else {
                "assigned"
            };
            result.push(ResourceUsage {
                duplicate_source: records.len() > 1,
                theater,
                resource_id: id,
                job_id: Some(job.id.clone()),
                channel_id: job.channel_id.clone(),
                state: state.into(),
                message: if records.len() > 1 {
                    "存在历史重复任务，请核对。".into()
                } else {
                    job.message.clone()
                },
            });
        }
        let mut query = data
            .connection
            .prepare("SELECT source_id,job_id,theater FROM resource_claims")?;
        let claims = query
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })?
            .collect::<std::result::Result<Vec<_>, _>>()?;
        for (id, job, name) in claims {
            let theater = serde_json::from_value(serde_json::Value::String(name))?;
            if !result
                .iter()
                .any(|u| u.theater == theater && u.resource_id == id)
            {
                let deleted = match &job {
                    Some(id) => super::deletion::is_deleted(&data.connection, id)?,
                    None => false,
                };
                if !include_obsolete_manual
                    && let Some(id) = &job
                    && (deleted || jobs.iter().any(|job| job.id == *id && job.archived))
                    && Self::unpublished_manual_claim(&data.connection, id)?
                {
                    continue;
                }
                result.push(ResourceUsage {
                    duplicate_source: false,
                    theater,
                    resource_id: id,
                    job_id: if deleted { None } else { job },
                    channel_id: String::new(),
                    state: if deleted { "deleted" } else { "assigned" }.into(),
                    message: if deleted {
                        "任务已删除，来源防重记录保留"
                    } else {
                        "已由自动批次预留"
                    }
                    .into(),
                });
            }
        }
        Ok(result)
    }
    pub(in crate::publisher) fn recover_automation(&self, recover: bool) -> Result<()> {
        // Validate persisted bodies before any recovery writes.
        self.automation_config()?;
        let batches = self.automation_batches()?;
        let jobs = self.jobs()?;
        for batch in &batches {
            if let Some(retry) = &batch.manual_retry
                && (retry.members.is_empty()
                    || retry.members.len() > 500
                    || retry.members.iter().collect::<BTreeSet<_>>().len() != retry.members.len()
                    || !matches!(
                        retry.return_state,
                        AutomationState::Running
                            | AutomationState::Paused
                            | AutomationState::Attention
                            | AutomationState::Ended
                    )
                    || retry
                        .members
                        .iter()
                        .any(|id| !batch.members.iter().any(|member| member.id == *id)))
            {
                return Err(invalid("工作区重试记录无效，请保留原数据并检查诊断。"));
            }
        }
        {
            let data = self.lock()?;
            for job in &jobs {
                if let Ok(source) = video_id(&job.source_url) {
                    data.connection.execute(
                        "INSERT OR IGNORE INTO resource_claims VALUES(?3,?1,'','',?2)",
                        params![source, job.id, job.theater.as_str()],
                    )?;
                }
            }
        }
        if recover {
            for batch in batches {
                if batch.state == AutomationState::Preview {
                    self.end_automation(&batch.id)?;
                } else if batch.state.executing() {
                    self.mutate_automation(&batch.id, |b| {
                        b.state = AutomationState::Paused;
                        b.pause_manual_retry();
                        b.message = if b.state == AutomationState::Ended {
                            "上次手动重试已中断，本批保持结束，可核对后重试失败任务。"
                        } else {
                            "上次运行已中断，检查后继续原批次。"
                        }
                        .into();
                        for member in &mut b.members {
                            if member.state == MemberState::Running {
                                member.state = MemberState::Attention;
                            }
                        }
                        Ok(())
                    })?;
                }
            }
        }
        Ok(())
    }
}

pub(super) fn backup_migration(
    db: &Connection,
    root: &Path,
    version: u32,
    owner: Option<&Owner>,
) -> Result<()> {
    if version == 0 || version >= super::SCHEMA_VERSION {
        return Ok(());
    }
    let current: Option<String> = db
        .query_row("SELECT body FROM workspace_owner WHERE id=1", [], |r| {
            r.get(0)
        })
        .optional()?;
    if let Some(current) = current
        && Some(serde_json::from_str::<Owner>(&current)?).as_ref() != owner
    {
        return Err(Error::business(
            "workspace_owner_mismatch",
            "工作区归属不匹配，升级已停止。",
        ));
    }
    let mut query = db.prepare("SELECT body FROM jobs")?;
    let bodies = query
        .query_map([], |r| r.get::<_, String>(0))?
        .collect::<std::result::Result<Vec<_>, _>>()?;
    for body in &bodies {
        serde_json::from_str::<Job>(body)?;
    }
    let settings: Option<String> = db
        .query_row("SELECT body FROM settings WHERE id=1", [], |r| r.get(0))
        .optional()?;
    if let Some(settings) = settings {
        serde_json::from_str::<ServiceSettings>(&settings)?;
    }
    let backup = root.join(format!(
        "workspace.before-schema{}.{}.sqlite3",
        super::SCHEMA_VERSION,
        new_id()
    ));
    db.backup(rusqlite::MAIN_DB, &backup, rusqlite::backup::NO_PROGRESS)?;
    let saved = Connection::open_with_flags(&backup, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let check: String = saved.pragma_query_value(None, "quick_check", |r| r.get(0))?;
    let count: i64 = saved.query_row("SELECT count(*) FROM jobs", [], |r| r.get(0))?;
    if check != "ok" || count != bodies.len() as i64 {
        return Err(invalid("升级备份核验失败，请保留工作区。"));
    }
    // Exercise a real restore into an isolated temporary database before changing the source.
    let restored = tempfile::tempdir()?;
    saved.backup(
        rusqlite::MAIN_DB,
        restored.path().join("restore.sqlite3"),
        rusqlite::backup::NO_PROGRESS,
    )?;
    let restored = Connection::open(restored.path().join("restore.sqlite3"))?;
    let restored_count: i64 = restored.query_row("SELECT count(*) FROM jobs", [], |r| r.get(0))?;
    if restored_count != count {
        return Err(invalid("备份恢复验证失败，升级已停止。"));
    }
    Ok(())
}
