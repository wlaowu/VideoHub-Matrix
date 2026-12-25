use super::*;
use crate::publisher::automation::*;
mod progress;
mod retry;
mod screening;
mod source_skip;

#[derive(Default)]
pub(super) struct AutomationRuntime {
    planning: Mutex<Option<PreparationProgress>>,
    screened: Mutex<Option<screening::ScreenedSources>>,
    recent_failures: Mutex<screening::RecentFailures>,
    request: Mutex<Option<String>>,
    countdown: Mutex<Option<(String, Instant)>>,
    // Rebuilt from persisted errors on whole-batch resume. Never changes the frozen order.
    source_recheck: Mutex<Option<String>>,
    recovery: Mutex<Option<(RecoveryStage, Instant, Duration)>>,
}

impl Execution {
    pub(in crate::publisher) fn with_resource_authority(
        mut self,
        account: Arc<DesktopAccount>,
    ) -> Self {
        self.authority = Some(account);
        self
    }
    pub(super) fn resource_authority(&self) -> Result<&DesktopAccount> {
        let account = self
            .authority
            .as_deref()
            .ok_or_else(|| invalid("当前后台尚未接入资源自动处理。"))?;
        account.require_work()?;
        if self.store.owner() != Some(&account.owner()?) {
            return Err(invalid("工作区身份已变化，请重新登录核对。"));
        }
        Ok(account)
    }
    pub(super) fn resource_scope(&self) -> Result<String> {
        self.resource_authority()?
            .status()?
            .session_scope
            .ok_or_else(|| invalid("请重新登录后操作。"))
    }
    pub(super) fn automation_busy(&self) -> Result<bool> {
        Ok(self
            .automation
            .planning
            .lock()
            .map_err(|e| Error::internal("automation planning", e))?
            .is_some()
            || self
                .store
                .automation_batch()?
                .is_some_and(|b| b.state.executing()))
    }
    pub(in crate::publisher) fn busy(&self) -> Result<bool> {
        Ok(self.publication_work.load(Ordering::SeqCst)
            || self.queue.busy()?
            || self.automation_busy()?)
    }
    pub(in crate::publisher) fn automation_snapshot(&self) -> Result<AutomationSnapshot> {
        self.expire_preview()?;
        let mut snapshot = self.automation_snapshot_for(self.store.automation_batch()?)?;
        snapshot.recovery_wait = self.current_wait(snapshot.batch.as_ref())?;
        Ok(snapshot)
    }

    // Only the live worker owns this timer. A historical batch, a reopened
    // workspace or a cancelled backoff must never advertise a phantom retry.
    pub(super) fn recovery_delay(
        &self,
        stop: &AtomicBool,
        stage: RecoveryStage,
        delay: Duration,
    ) -> Result<()> {
        let mut guard = self
            .automation
            .recovery
            .lock()
            .map_err(|e| Error::internal("recovery wait", e))?;
        *guard = Some((stage, Instant::now(), delay));
        drop(guard);
        let result = interruptible_wait(stop, delay);
        *self
            .automation
            .recovery
            .lock()
            .map_err(|e| Error::internal("recovery wait", e))? = None;
        result
    }

    pub(super) fn current_wait(
        &self,
        batch: Option<&AutomationBatch>,
    ) -> Result<Option<RecoveryWait>> {
        let waiting = *self
            .automation
            .recovery
            .lock()
            .map_err(|e| Error::internal("recovery wait", e))?;
        let Some((stage, started, delay)) = waiting else {
            return Ok(None);
        };
        if self.queue.cancellation().load(Ordering::SeqCst) {
            return Ok(None);
        }
        let affected = if let Some(batch) = batch.filter(|b| b.state == AutomationState::Running) {
            batch
                .members
                .iter()
                .filter(|m| {
                    matches!(m.state, MemberState::Pending | MemberState::Running)
                        && batch.manual_retry.as_ref().is_none_or(|retry| {
                            retry.return_state == AutomationState::Running
                                || retry.members.contains(&m.id)
                        })
                })
                .count()
        } else {
            self.queue.pending_count()? + 1
        };
        if affected == 0 {
            return Ok(None);
        }
        let seconds_left = delay.saturating_sub(started.elapsed()).as_secs_f64().ceil() as u64;
        Ok(Some(RecoveryWait {
            stage,
            seconds_left,
            affected,
        }))
    }
    fn automation_snapshot_for(
        &self,
        mut batch: Option<AutomationBatch>,
    ) -> Result<AutomationSnapshot> {
        let config = self.store.automation_config()?;
        let preparation_request = self
            .automation
            .planning
            .lock()
            .map_err(|e| Error::internal("automation planning", e))?
            .as_ref()
            .map(|progress| progress.request.clone());
        let countdown = self
            .automation
            .countdown
            .lock()
            .map_err(|e| Error::internal("automation countdown", e))?;
        let seconds_left = countdown
            .as_ref()
            .filter(|(id, _)| {
                batch
                    .as_ref()
                    .is_some_and(|b| b.id == *id && b.state == AutomationState::Countdown)
            })
            .map(|(_, end)| {
                end.saturating_duration_since(Instant::now())
                    .as_secs_f64()
                    .ceil() as u32
            })
            .unwrap_or(0);
        drop(countdown);
        let source_access = batch
            .as_ref()
            .map(|b| self.store.source_access(b))
            .transpose()?
            .flatten();
        let source_skip = batch
            .as_ref()
            .map(|b| self.source_skip(b, source_access.as_ref()))
            .transpose()?
            .flatten();
        // Candidate snapshots stay in SQLite; polling only needs the visible slots and history.
        if let Some(pipeline) = batch.as_mut().and_then(|batch| batch.pipeline.as_mut()) {
            pipeline.replacements.clear();
        }
        Ok(AutomationSnapshot {
            source_access,
            source_skip,
            recovery_wait: None,
            daily: self.store.automation_daily(&config.channels)?,
            config,
            batch,
            usage: self.store.resource_usage()?,
            day: day(self.store.resource_time()?.unwrap_or_else(now)),
            trusted_time: self.store.resource_time()?.is_some(),
            preparing: preparation_request.is_some(),
            preparation_request,
            seconds_left,
        })
    }
    fn expire_preview(&self) -> Result<()> {
        if let (Some(at), Some(batch)) =
            (self.store.resource_time()?, self.store.automation_batch()?)
            && batch.state == AutomationState::Preview
            && batch.expires_at <= at
        {
            self.store.end_automation(&batch.id)?;
        }
        Ok(())
    }
    pub(in crate::publisher) fn is_youtube_workspace(&self) -> bool {
        self.store
            .owner()
            .is_some_and(crate::publisher::platform_account::valid_youtube_owner)
    }

    fn normalize_automation_config(
        &self,
        mut config: AutomationConfig,
        preparing: bool,
    ) -> Result<AutomationConfig> {
        config.validate()?;
        let settings = self.store.settings()?;
        if self.is_youtube_workspace() {
            let [target] = config.channels.as_mut_slice() else {
                crate::publisher::google_pool::active_bound_channel(&settings)?;
                return Err(invalid("请为当前唯一绑定频道重新保存自动配置。"));
            };
            validate_bound_target(&settings, &target.account_id, &target.channel_id)?;
            if target
                .selection_override
                .as_ref()
                .or(config.selection_defaults.as_ref())
                .and_then(|policy| policy.max_duration_seconds)
                .is_some_and(|seconds| seconds <= 40 * 60)
            {
                return Err(invalid(
                    "资源库只收录大于 40 分钟的视频，请调高最长时长或留空。",
                ));
            }
            target.theater = if preparing {
                settings.bound_theater()?
            } else {
                settings.bound_theater().unwrap_or_default()
            };
            target.audience =
                bound_audience(&settings, &target.channel_id).unwrap_or(Audience::General);
        }
        for channel in &mut config.channels {
            let account = settings
                .google_accounts
                .iter()
                .find(|a| a.id == channel.account_id && a.state == GoogleState::Connected)
                .ok_or_else(|| invalid("请选择当前已连接的Google授权账号。"))?;
            let target = account
                .channels
                .iter()
                .find(|c| c.id == channel.channel_id)
                .ok_or_else(|| invalid("目标频道与所选授权账号不对应。"))?;
            channel.application_id = self
                .store
                .google_account_client(&account.id)?
                .ok_or_else(|| invalid("该授权缺少应用绑定，请从原账号行重新授权。"))?
                .client_id;
            channel.account_label = account.label.clone();
            channel.channel_name = target.name.clone();
        }
        Ok(config)
    }
    fn fresh_clock(&self, request: &str, scope: &str, theater: Theater) -> Result<()> {
        if self.is_youtube_workspace() && self.store.settings()?.bound_theater()? != theater {
            return Err(invalid("批次剧场与绑定频道不一致。"));
        }
        crate::publisher::automation::planning::read(
            self.resource_authority()?,
            &self.store,
            request,
            scope,
            theater,
            ResourceQuery::Videos {
                filters: CatalogQuery::default(),
            },
        )?;
        Ok(())
    }
    pub(in crate::publisher) fn prepare_manual_resource(
        &self,
        input: &ResourceTarget,
        requested_material_mode: Option<MaterialMode>,
        source_mode: Option<SourceMode>,
    ) -> Result<(
        Job,
        crate::publisher::resource_library::ResourceGenre,
        Option<String>,
    )> {
        let ResourceTarget {
            theater: requested_theater,
            request,
            scope,
            resource,
            account,
            channel,
        } = input.clone();
        if self.resource_scope()? != scope {
            return Err(invalid("资源身份已变化，请刷新。"));
        }
        let youtube = self.is_youtube_workspace();
        if youtube {
            self.check_manual_admission()?;
        } else if self.busy()? {
            return Err(invalid("请先暂停当前自动批次。"));
        }
        let (target, audience, theater, visibility) = if youtube {
            let settings = self.store.settings()?;
            validate_bound_target(&settings, &account, &channel)?;
            let audience = bound_audience(&settings, &channel).unwrap_or(Audience::General);
            let theater = settings.bound_theater()?;
            let visibility = self
                .store
                .automation_config()?
                .channels
                .into_iter()
                .find(|target| target.channel_id == channel)
                .map_or(Visibility::Public, |target| target.visibility);
            (
                settings.selected_google_account,
                audience,
                theater,
                visibility,
            )
        } else {
            (
                GooglePool::new(&self.store).resolve(&channel, &account)?,
                Audience::Unknown,
                Theater::Zh,
                Visibility::Private,
            )
        };
        if requested_theater != theater {
            return Err(invalid("资源剧场已变化，请刷新后重选。"));
        }
        let authority = self.resource_authority()?;
        let (video, server_time) =
            match authority.youtube_catalog_video(&scope, &resource, theater)? {
                Some((video, server_time)) => (video, Some(server_time)),
                None => (
                    crate::publisher::automation::planning::current(
                        authority,
                        &self.store,
                        &request,
                        &scope,
                        &resource,
                        theater,
                    )?,
                    None,
                ),
            };
        let mut source = crate::publisher::automation::selection::freeze(&video)
            .ok_or_else(|| invalid("此资源标题、简介或海报暂不符合任务要求。"))?;
        source.theater = theater;
        let material_mode = if youtube {
            Some(MaterialMode::AiRegenerate)
        } else {
            requested_material_mode.or(if source_mode.is_none() {
                self.store
                    .publication_profile(&channel)?
                    .profile
                    .and_then(|profile| profile.material_mode)
            } else {
                None
            })
        };
        let mode = match material_mode {
            Some(crate::publisher::MaterialMode::ReuseSource) => SourceMode::SourceWithChannel,
            Some(crate::publisher::MaterialMode::AiRegenerate) => SourceMode::ChannelRules,
            None => match source_mode {
                Some(mode) => mode,
                None => match self.store.publication_profile(&channel) {
                    Ok(record) => record
                        .profile
                        .map(|profile| profile.resource_mode)
                        .unwrap_or_default(),
                    Err(error) if error.code == "publication_not_configured" => {
                        SourceMode::ChannelRules
                    }
                    Err(error) => return Err(error),
                },
            },
        };
        let draft = Job {
            theater,
            duration: video
                .duration_seconds
                .filter(|seconds| *seconds > 0)
                .map(|seconds| seconds as f64),
            material_mode,
            text_policy: Some(if material_mode.is_some() {
                crate::publisher::ResourceTextPolicy::MaterialModesV1
            } else {
                crate::publisher::ResourceTextPolicy::AiSourceCleanupV1
            }),
            source_mode: (!mode.is_channel_rules()).then_some(mode),
            name: source.title.clone(),
            title: if youtube {
                String::new()
            } else {
                source.title.clone()
            },
            description: String::new(),
            facts: source.description.clone(),
            publication_required: true,
            source_title: source.title.clone(),
            source_url: source.url.clone(),
            resource: Some(source),
            google_account_id: target,
            channel_id: channel,
            audience,
            visibility,
            rights: youtube,
            ..Job::default()
        };
        Ok((draft, video.genre, server_time))
    }

    pub(in crate::publisher) fn publish_new_resource(
        self: &Arc<Self>,
        draft: Job,
        genre: crate::publisher::resource_library::ResourceGenre,
        scope: &str,
        server_time: Option<String>,
        check_scope: impl FnOnce() -> Result<()>,
    ) -> Result<String> {
        let mut running = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        self.check_manual_admission()?;
        if let Some(time) = server_time {
            self.store.set_resource_clock(timestamp(&time)?)?;
        }
        self.start_driver_locked(&mut running)?;
        self.queue
            .publish_new_resource(&self.store, draft, genre, scope, check_scope)
    }

    pub(in crate::publisher) fn automation_command(
        self: &Arc<Self>,
        command: AutomationCommand,
    ) -> Result<AutomationReply> {
        let mut job_id = None;
        match command {
            AutomationCommand::JobBatch { job } => {
                return Ok(AutomationReply {
                    publication_settings: None,
                    automation: self.automation_snapshot_for(self.store.original_batch(&job)?)?,
                    job_id: Some(job),
                    preparation_progress: None,
                });
            }
            AutomationCommand::PreparationProgress { request, scope } => {
                if uuid::Uuid::parse_str(&request).is_err() || self.resource_scope()? != scope {
                    return Err(invalid("资源请求身份已变化，请刷新。"));
                }
                return Ok(AutomationReply {
                    publication_settings: None,
                    automation: self.automation_snapshot()?,
                    job_id: None,
                    preparation_progress: self.current_preparation(&request)?,
                });
            }
            AutomationCommand::DirectPublish(_) => {
                return Err(invalid("请通过工作台核对发布权限。"));
            }
            AutomationCommand::SaveStrategy {
                scope,
                expected,
                config,
                revision,
                profile,
            } => {
                let authority = self.resource_authority()?;
                let [target] = config.channels.as_slice() else {
                    return Err(invalid("请只保存当前频道。"));
                };
                let desired = (target.theater, target.audience);
                let publication_settings = self.with_publication_work(|| {
                    if self.store.automation_batch()?.is_some_and(|batch| {
                        !matches!(
                            batch.state,
                            AutomationState::Completed | AutomationState::Ended
                        )
                    }) {
                        return Err(invalid("请先结束当前批次，再修改频道配置。"));
                    }
                    let mut normalized = self.normalize_automation_config(config, false)?;
                    // This operation changes the effective theater and audience together.
                    (
                        normalized.channels[0].theater,
                        normalized.channels[0].audience,
                    ) = desired;
                    authority.with_resource_source(&scope, || {
                        self.store.save_channel_strategy(
                            &expected,
                            &normalized,
                            revision,
                            *profile,
                            || authority.update_gate.require(),
                        )
                    })
                })?;
                return Ok(AutomationReply {
                    automation: self.automation_snapshot()?,
                    publication_settings: Some(publication_settings),
                    job_id: None,
                    preparation_progress: None,
                });
            }
            AutomationCommand::Save { config } => {
                self.resource_authority()?;
                if self.busy()?
                    || self.store.automation_batch()?.is_some_and(|b| {
                        !matches!(b.state, AutomationState::Completed | AutomationState::Ended)
                    })
                {
                    return Err(invalid("请先结束或取消现有批次，再修改自动配置。"));
                }
                self.store
                    .save_automation_config(&self.normalize_automation_config(config, false)?)?;
            }
            AutomationCommand::Prepare {
                screen_sources,
                request,
                scope,
                pipeline_version,
            } => {
                if uuid::Uuid::parse_str(&request).is_err() || self.resource_scope()? != scope {
                    return Err(invalid("资源请求身份已变化，请刷新。"));
                }
                if pipeline_version.is_some_and(|version| !matches!(version, 2 | 3)) {
                    return Err(invalid("当前自动流程版本不受支持，请更新客户端。"));
                }
                if self.is_youtube_workspace() {
                    self.store.settings()?.bound_theater()?;
                }
                if self.store.automation_batch()?.is_some_and(|batch| {
                    batch.request_id == request
                        && batch.pipeline.as_ref().map(|pipeline| pipeline.version)
                            == pipeline_version
                }) {
                    return Ok(AutomationReply {
                        publication_settings: None,
                        automation: self.automation_snapshot()?,
                        job_id: None,
                        preparation_progress: None,
                    });
                }
                self.expire_preview()?;
                {
                    let _driver = self
                        .driver
                        .lock()
                        .map_err(|e| Error::internal("worker driver", e))?;
                    if self.publication_work.load(Ordering::SeqCst)
                        || self.queue.busy()?
                        || self.automation_busy()?
                    {
                        return Err(invalid("请先等待当前任务安全停止。"));
                    }
                    let mut planning = self
                        .automation
                        .planning
                        .lock()
                        .map_err(|e| Error::internal("automation planning", e))?;
                    if planning.is_some() {
                        return Err(invalid("正在准备清单，请等待或取消。"));
                    }
                    *planning = Some(PreparationProgress {
                        request: request.clone(),
                        stage: PreparationStage::Checking,
                        processed: 0,
                        total: None,
                        catalog_pages: 0,
                        catalog_count: 0,
                        screening: None,
                        channel: None,
                        resource: None,
                    });
                    self.queue.reset_cancellation()?;
                }
                let result = (|| {
                    let config = self.normalize_automation_config(
                        self.store.load_automation_config(true)?,
                        true,
                    )?;
                    *self
                        .automation
                        .request
                        .lock()
                        .map_err(|e| Error::internal("automation request", e))? =
                        Some(request.clone());
                    for channel in &config.channels {
                        self.store.publication_profile(&channel.channel_id)?;
                    }
                    let youtube_batch = pipeline_version == Some(3) && self.is_youtube_workspace();
                    let (mut batch, cursor) = crate::publisher::automation::planning::prepare(
                        self.resource_authority()?,
                        &self.store,
                        &request,
                        &scope,
                        &self.queue.cancellation(),
                        &mut |pages, count| {
                            self.update_preparation(&request, |progress| {
                                progress.stage = PreparationStage::Catalog;
                                progress.catalog_pages = pages;
                                progress.catalog_count = count;
                            })
                        },
                        crate::publisher::automation::planning::PlanOptions {
                            expand_catalog: youtube_batch && !screen_sources,
                            recent: if youtube_batch && screen_sources {
                                self.recent_screening_failures(&scope)?
                            } else {
                                Default::default()
                            },
                            config,
                            pipeline_version,
                        },
                    )?;
                    if self.queue.cancellation().load(Ordering::SeqCst) {
                        return Err(media::cancelled());
                    }
                    let screened = if youtube_batch && screen_sources {
                        Some(self.screen_candidates(&mut batch, cursor)?)
                    } else {
                        None
                    };
                    let total = batch.members.len();
                    for (index, member) in batch.members.iter_mut().enumerate() {
                        self.preparation_item(
                            &request,
                            PreparationStage::Metadata,
                            index,
                            total,
                            member,
                        )?;
                        if member.job_id.is_some() {
                            continue;
                        }
                        let record = self.store.publication_profile(&member.target.channel_id)?;
                        let profile = record
                            .profile
                            .ok_or_else(|| invalid("请先配置该频道发布文案。"))?;
                        if pipeline_version.is_some() && profile.material_mode.is_none() {
                            return Err(invalid(
                                "请在发布文案中选择并保存素材处理模式，再启动新的自动批次。",
                            ));
                        }
                        let mode = profile.resource_mode;
                        let metadata = if pipeline_version.is_some()
                            || (profile.text_policy.is_none() && mode.is_channel_rules())
                        {
                            Ok(None)
                        } else {
                            self.read_preview_metadata(
                                &member.resource.url,
                                &self.queue.cancellation(),
                            )
                            .map(Some)
                        };
                        if metadata
                            .as_ref()
                            .is_err_and(|error| error.code == "cancelled")
                        {
                            return Err(media::cancelled());
                        }
                        let input = crate::publisher::publication::PublicationInput {
                            theater: member.target.theater,
                            automation_policy: (pipeline_version.is_some()).then_some(1),
                            material_mode: profile.material_mode,
                            text_policy: profile.text_policy,
                            source_keywords_approval: None,
                            source_mode: (!mode.is_channel_rules()).then_some(mode),
                            source_metadata: metadata.as_ref().ok().cloned().flatten(),
                            source_id: member.resource.id.clone(),
                            title: member.resource.title.clone(),
                            facts: member.resource.description.clone(),
                            genre: member.publication_genre.clone(),
                            channel_id: member.target.channel_id.clone(),
                            channel_name: member.target.channel_name.clone(),
                        };
                        let mut draft = self.store.prepare_publication_profile(
                            input,
                            profile,
                            record.revision,
                        )?;
                        if let Err(error) = metadata {
                            draft = self.store.mutate_publication(
                                &draft.id,
                                draft.revision,
                                |draft| {
                                    draft.state =
                                        crate::publisher::publication::PublicationState::Attention;
                                    draft.message = error.message;
                                    Ok(())
                                },
                            )?;
                        }
                        if pipeline_version.is_none()
                            && draft.state != crate::publisher::publication::PublicationState::Ready
                        {
                            member.state = MemberState::Attention;
                            member.message = if draft.message.is_empty() {
                                "发布文案待生成".into()
                            } else {
                                draft.message.clone()
                            };
                        }
                        member.publication = Some(draft);
                    }
                    self.update_preparation(&request, |progress| {
                        progress.processed = total;
                        progress.channel = None;
                        progress.resource = None;
                    })?;
                    if youtube_batch {
                        if self.resource_scope()? != scope
                            || self.store.settings()?.bound_theater()? != batch.theater
                        {
                            return Err(invalid("筛选期间账号或剧场已变化，请重新准备。"));
                        }
                        // Keep the original selection boundary. The user gets the full
                        // confirmation window only once the list is ready.
                        let ready = self
                            .store
                            .resource_time()?
                            .ok_or_else(|| invalid("未取得服务器时间，请重试。"))?;
                        batch.expires_at = ready + planning::PREVIEW_TTL.as_secs_f64();
                    }
                    batch.digest = crate::publisher::automation::digest(&batch)?;
                    let _planning = self
                        .automation
                        .planning
                        .lock()
                        .map_err(|e| Error::internal("automation planning", e))?;
                    check_stop(&self.queue.cancellation())?;
                    let mut cached = self
                        .automation
                        .screened
                        .lock()
                        .map_err(|e| Error::internal("screened sources", e))?;
                    self.store.reserve_automation(&batch)?;
                    *cached = screened;
                    drop(cached);
                    drop(_planning);
                    for (index, member) in batch
                        .members
                        .iter()
                        .enumerate()
                        .filter(|_| pipeline_version.is_none())
                    {
                        self.preparation_item(
                            &request,
                            PreparationStage::Materials,
                            index,
                            total,
                            member,
                        )?;
                        if self.queue.cancellation().load(Ordering::SeqCst) {
                            return Err(media::cancelled());
                        }
                        if member.publication.as_ref().is_some_and(|p| {
                            p.profile.needs_ai(&p.input)
                                && (p.profile.resource_mode.is_channel_rules()
                                    || p.state
                                        == crate::publisher::publication::PublicationState::Pending)
                                && p.state != crate::publisher::publication::PublicationState::Ready
                        }) {
                            let current = self
                                .store
                                .automation_batch()?
                                .ok_or_else(|| invalid("当前清单不存在。"))?;
                            if current.expires_at <= self.store.resource_time()?.unwrap_or(f64::MAX)
                            {
                                break;
                            }
                            if let Err(error) = self.generate_batch_publication(
                                &batch.id,
                                current.revision,
                                &member.id,
                                false,
                                &self.queue.cancellation(),
                            ) && error.code == "cancelled"
                            {
                                return Err(error);
                            }
                            // Failed members retain their draft while the next candidate continues.
                        }
                    }
                    self.update_preparation(&request, |progress| {
                        progress.stage = PreparationStage::Finalizing;
                        progress.processed = total;
                        progress.channel = None;
                        progress.resource = None;
                    })?;
                    Ok(())
                })();
                *self
                    .automation
                    .planning
                    .lock()
                    .map_err(|e| Error::internal("automation planning", e))? = None;
                *self
                    .automation
                    .request
                    .lock()
                    .map_err(|e| Error::internal("automation request", e))? = None;
                result?;
            }
            AutomationCommand::CancelPreparation { request } => {
                let preparing = self
                    .automation
                    .planning
                    .lock()
                    .map_err(|e| Error::internal("automation planning", e))?
                    .as_ref()
                    .is_some_and(|progress| progress.request == request);
                if preparing {
                    self.pause_automation()?;
                }
                if let Some(batch) = self.store.automation_batch()?
                    && batch.state == AutomationState::Preview
                    && batch.request_id == request
                {
                    self.store.end_automation(&batch.id)?;
                }
            }
            AutomationCommand::Confirm {
                id,
                revision,
                digest,
                rights,
                reviewed,
                baselines,
            } => {
                self.resource_authority()?;
                if let Some(batch) = self.store.automation_batch()?
                    && batch.id == id
                    && batch.revision == revision
                    && let Some(pipeline) = batch.pipeline
                {
                    self.pipeline_configuration_matches(
                        &pipeline.settings_fingerprint,
                        &AtomicBool::new(false),
                    )?;
                }
                let _driver = self
                    .driver
                    .lock()
                    .map_err(|e| Error::internal("worker driver", e))?;
                if self.publication_work.load(Ordering::SeqCst)
                    || self.queue.busy()?
                    || self
                        .automation
                        .planning
                        .lock()
                        .map_err(|e| Error::internal("automation planning", e))?
                        .is_some()
                {
                    return Err(invalid("当前有其他任务或文案正在准备，请等待结束。"));
                }
                if let Some(batch) = self.store.automation_batch()?
                    && batch.id == id
                    && let Some(pipeline) = &batch.pipeline
                    && !crate::publisher::automation::pipeline_settings_match(
                        &self.store,
                        &pipeline.settings_fingerprint,
                    )?
                {
                    return Err(invalid(
                        "连接或模型配置已变化，请取消本批并重新核对启动规则。",
                    ));
                }
                let batch = self
                    .store
                    .confirm_automation(&id, revision, &digest, rights, reviewed, &baselines)?;
                if matches!(
                    batch.state,
                    AutomationState::Countdown | AutomationState::Running
                ) {
                    self.queue.reset_cancellation()?;
                    let mut timer = self
                        .automation
                        .countdown
                        .lock()
                        .map_err(|e| Error::internal("automation countdown", e))?;
                    if batch.state == AutomationState::Running {
                        if timer.as_ref().is_some_and(|(current, _)| current == &id) {
                            *timer = None;
                        }
                    } else if timer.as_ref().is_none_or(|(current, _)| current != &id) {
                        *timer = Some((id, Instant::now() + Duration::from_secs(10)));
                    }
                }
                drop(_driver);
                self.start_driver()?;
            }
            AutomationCommand::Control {
                id,
                revision,
                action,
            } => {
                let batch = self
                    .store
                    .automation_batch()?
                    .filter(|b| b.id == id)
                    .ok_or_else(|| invalid("当前批次已变化，请刷新。"))?;
                if revision > batch.revision {
                    return Err(invalid("批次版本无效，请刷新。"));
                }
                match action {
                    AutomationControl::Pause => self.pause_automation()?,
                    AutomationControl::Cancel => {
                        if batch.state == AutomationState::Preview {
                            self.store.end_automation(&id)?;
                        } else if batch.state == AutomationState::Countdown {
                            self.pause_automation()?;
                            self.store.end_automation(&id)?;
                        } else {
                            self.pause_automation()?;
                        }
                    }
                    AutomationControl::End => {
                        let driver = self
                            .driver
                            .lock()
                            .map_err(|e| Error::internal("worker driver", e))?;
                        if *driver || self.busy()? {
                            return Err(invalid("请先暂停并等待安全停止，再结束本批。"));
                        }
                        if self
                            .store
                            .automation_batch()?
                            .is_none_or(|b| b.id != id || b.revision != revision)
                        {
                            return Err(invalid("批次状态已变化，请刷新后结束。"));
                        }
                        self.store.end_automation(&id)?;
                    }
                    AutomationControl::Resume => {
                        if !matches!(
                            batch.state,
                            AutomationState::Paused | AutomationState::Attention
                        ) || self.busy()?
                        {
                            return Err(invalid("请等待任务停止后再继续原批次。"));
                        }
                        let scope = self.resource_scope()?;
                        self.fresh_clock(&uuid::Uuid::new_v4().to_string(), &scope, batch.theater)?;
                        let driver = self
                            .driver
                            .lock()
                            .map_err(|e| Error::internal("worker driver", e))?;
                        if *driver || self.busy()? {
                            return Err(invalid("请等待任务或上传结果核对安全停止后再继续。"));
                        }
                        let mut blocked = std::collections::BTreeMap::new();
                        let mut recheck = self.store.source_access(&batch)?.and_then(|s| s.pinned);
                        for member in &batch.members {
                            if matches!(member.state, MemberState::Done | MemberState::Released) {
                                continue;
                            }
                            let Some(id) = &member.job_id else { continue };
                            let job = self.store.get(id)?;
                            if let Some(error) =
                                self.store.automation_member_blocker(member, &job, false)?
                            {
                                blocked.insert(member.id.clone(), error.message);
                            } else if batch.pipeline.is_some()
                                && recheck.is_none()
                                && failure_scope(&job.error_code) == FailureScope::SourceChallenge
                            {
                                recheck = Some(id.clone());
                            }
                        }
                        if let Some(id) = &recheck
                            && !batch.members.iter().any(|m| {
                                m.job_id.as_ref() == Some(id)
                                    && !blocked.contains_key(&m.id)
                                    && !matches!(m.state, MemberState::Done | MemberState::Released)
                            })
                        {
                            return Err(invalid("受阻原片暂不可复核，请先核对任务或结束本批。"));
                        }
                        let youtube = self.is_youtube_workspace();
                        let resumed = self.store.mutate_automation(&id, |batch| {
                            if batch.revision != revision
                                || !matches!(
                                    batch.state,
                                    AutomationState::Paused | AutomationState::Attention
                                )
                            {
                                return Err(invalid("批次状态已变化，请刷新后继续。"));
                            }
                            batch.scope = scope;
                            batch.manual_retry = None;
                            (batch.state, batch.message) = if youtube {
                                (AutomationState::Running, "正在继续执行原批次。".into())
                            } else {
                                (AutomationState::Countdown, "继续原批次，正在重新核对剩余名额。".into())
                            };
                            batch.blocked_accounts.clear();
                            for member in &mut batch.members {
                                if let Some(reason) = blocked.remove(&member.id) {
                                    member.state = MemberState::Attention;
                                    member.message = reason;
                                    continue;
                                }
                                if batch.pipeline.is_none() && batch.publication_version==Some(1) && member.publication.is_some() && !member.publication_confirmed {continue;}
                                if batch.pipeline.is_none() && member.publication.as_ref().is_some_and(|p|p.state!=crate::publisher::publication::PublicationState::Ready) { continue; }
                                if matches!(
                                    member.state,
                                    MemberState::Attention
                                        | MemberState::Deferred
                                        | MemberState::Running
                                ) {
                                    member.state = MemberState::Pending;
                                    member.message.clear();
                                }
                                if member.state == MemberState::Pending
                                    && let Some(job) = &member.job_id
                                    && let Some(pipeline) = &mut batch.pipeline
                                {
                                    // Explicit whole-batch resume starts a new finite recovery
                                    // attempt without resetting successful work or request IDs.
                                    pipeline.retries.remove(job);
                                    pipeline.retry_not_before.remove(job);
                                }
                            }
                            if !batch.members.iter().any(|m| m.state == MemberState::Pending)
                                && batch.members.iter().any(|m| m.state == MemberState::Attention)
                            {
                                batch.state = AutomationState::Attention;
                                batch.message = "剩余任务需要在原批次核对后继续。".into();
                            }
                            Ok(())
                        })?;
                        if matches!(
                            resumed.state,
                            AutomationState::Countdown | AutomationState::Running
                        ) {
                            *self
                                .automation
                                .source_recheck
                                .lock()
                                .map_err(|e| Error::internal("source recheck", e))? = recheck;
                            self.queue.reset_cancellation()?;
                            *self
                                .automation
                                .countdown
                                .lock()
                                .map_err(|e| Error::internal("automation countdown", e))? =
                                (resumed.state == AutomationState::Countdown)
                                    .then(|| (id, Instant::now() + Duration::from_secs(10)));
                            drop(driver);
                            self.start_driver()?;
                        }
                    }
                }
            }
            AutomationCommand::SkipChallenged {
                scope,
                id,
                revision,
                job,
                release,
            } => {
                self.skip_challenged(&scope, &id, revision, &job, release, false)?;
            }
            AutomationCommand::DeferSource {
                scope,
                id,
                revision,
                job,
                release,
            } => {
                self.skip_challenged(&scope, &id, revision, &job, release, true)?;
            }
            AutomationCommand::Retry {
                id,
                revision,
                members,
            } => {
                self.retry_automation_selection(&id, revision, &members)?;
            }
            AutomationCommand::Manual {
                theater: requested_theater,
                material_mode: requested_material_mode,
                request,
                scope,
                resource,
                account,
                channel,
                source_mode,
            } => {
                let input = ResourceTarget {
                    theater: requested_theater,
                    request,
                    scope,
                    resource,
                    account,
                    channel,
                };
                let (draft, genre, server_time) =
                    self.prepare_manual_resource(&input, requested_material_mode, source_mode)?;
                let youtube = self.is_youtube_workspace();
                let theater = draft.theater;
                let prepare_publication =
                    draft.material_mode.is_some() || draft.source_mode.is_none();
                let authority = self.resource_authority()?;
                let job = authority.with_resource_source(&input.scope, || {
                    let _driver = if youtube {
                        let driver = self
                            .driver
                            .lock()
                            .map_err(|e| Error::internal("worker driver", e))?;
                        self.check_manual_admission()?;
                        let settings = self.store.settings()?;
                        validate_bound_target(
                            &settings,
                            &draft.google_account_id,
                            &draft.channel_id,
                        )?;
                        if settings.bound_theater()? != theater {
                            return Err(invalid("资源剧场已变化，请刷新后重选。"));
                        }
                        Some(driver)
                    } else {
                        None
                    };
                    if let Some(server_time) = server_time {
                        self.store.set_resource_clock(timestamp(&server_time)?)?;
                    }
                    if youtube {
                        self.store.add_youtube_resource(draft, genre.clone())
                    } else {
                        self.store.add(draft)
                    }
                })?;
                if !youtube
                    && prepare_publication
                    && self.store.publication_profile(&job.channel_id).is_ok()
                {
                    match self.with_publication_for_manual(&job.id, &genre) {
                        Ok(_) => {}
                        Err(error) => {
                            self.store.update(&job.id, |j| {
                                j.message = error.message;
                                j.error_code = error.code;
                                Ok(())
                            })?;
                        }
                    }
                }
                job_id = Some(job.id);
            }
            AutomationCommand::PublishOriginal {
                request,
                scope,
                resource,
                account,
                channel,
                visibility,
                audience,
                rights,
                reviewed,
            } => {
                if !rights || !reviewed || uuid::Uuid::parse_str(&request).is_err() {
                    return Err(invalid("请先确认沿用原资料、发布设置与内容授权。"));
                }
                if self.resource_scope()? != scope
                    || self.automation_busy()?
                    || self.publication_work.load(Ordering::SeqCst)
                {
                    return Err(invalid("资源身份已变化或自动批次仍在处理，请刷新后重试。"));
                }
                let job=self.store.jobs()?.into_iter().find(|j|j.original_publication.as_ref().is_some_and(|a|a.request==request)).ok_or_else(||invalid("新资源任务请先使用统一AI文字清理，再确认发布；此入口仅恢复已有历史请求。"))?;
                let target = GooglePool::new(&self.store).resolve(&channel, &account)?;
                if job.resource.as_ref().is_none_or(|r| r.id != resource)
                    || job.google_account_id != target
                    || job.channel_id != channel
                    || job.visibility != visibility
                    || job.audience != audience
                    || job.text_policy.is_some()
                {
                    return Err(invalid("历史请求的来源、频道或设置已变化。"));
                }
                job.original_publication
                    .as_ref()
                    .ok_or_else(|| invalid("历史确认不存在。"))?
                    .validate(&job)?;
                if job.stage != Stage::Complete && !self.queue.contains(&job.id)? {
                    self.submit(
                        vec![job.id.clone()],
                        Submission::Single(Action::ResourcePublish),
                    )?;
                }
                job_id = Some(job.id);
            }
        }
        Ok(AutomationReply {
            publication_settings: None,
            automation: self.automation_snapshot()?,
            job_id,
            preparation_progress: None,
        })
    }
    pub(in crate::publisher) fn pause_tasks(&self) -> Result<()> {
        let _driver = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        if self.automation_busy()? || !self.is_youtube_workspace() {
            return self.pause_automation_locked();
        }
        self.queue.pause(&self.store)
    }

    pub(in crate::publisher) fn pause_automation(&self) -> Result<()> {
        let _driver = self
            .driver
            .lock()
            .map_err(|e| Error::internal("worker driver", e))?;
        self.pause_automation_locked()
    }

    fn pause_automation_locked(&self) -> Result<()> {
        if let Some(batch) = self.store.automation_batch()?
            && matches!(
                batch.state,
                AutomationState::Countdown
                    | AutomationState::Running
                    | AutomationState::Paused
                    | AutomationState::Attention
            )
        {
            self.store.mutate_automation(&batch.id, |b| {
                b.state = AutomationState::Paused;
                b.pause_manual_retry();
                b.message = "正在安全暂停，任务与文件会保留。".into();
                Ok(())
            })?;
        }
        self.queue.pause(&self.store)?;
        if let Some(request) = self
            .automation
            .request
            .lock()
            .map_err(|e| Error::internal("automation request", e))?
            .as_ref()
            && let Some(account) = &self.authority
        {
            account.resource_cancel(request)?;
        }
        Ok(())
    }
    // The runtime marker orders whole-batch dispatch. The persisted job determines
    // whether an interrupted check is still protected, including on selected retries.
    pub(super) fn source_recheck_interrupted(&self, id: &str, error: &Error) -> Result<bool> {
        let kind = error
            .code
            .strip_prefix("source_metadata_")
            .or_else(|| error.code.strip_prefix("download_"));
        Ok(matches!(
            kind,
            Some(
                "access_denied"
                    | "connection_failed"
                    | "proxy_auth"
                    | "dns_failed"
                    | "certificate_failed"
                    | "timeout"
                    | "connection_timeout"
                    | "rate_limited"
            )
        ) && self.store.get(id)?.pending_source_recheck())
    }

    pub(super) fn protect_source_recheck(&self, id: &str, error: &mut Error) -> Result<()> {
        // A paused slot may turn out to be a private or geo-restricted item
        // on recheck. Retain the user's recovery options without auto-swapping.
        let changed_item = matches!(
            error.code.as_str(),
            "resource_not_found"
                | "resource_expired"
                | "source_metadata_region_restricted"
                | "download_region_restricted"
                | "source_metadata_content_blocked"
                | "download_content_blocked"
                | "source_metadata_source_unavailable"
                | "download_source_unavailable"
                | "source_metadata_access_required"
                | "download_access_required"
                | "source_metadata_format_unavailable"
                | "download_format_unavailable"
        ) && self.store.get(id)?.pending_source_recheck()
            && self
                .store
                .automation_batch()?
                .as_ref()
                .map(|batch| self.store.source_access(batch))
                .transpose()?
                .flatten()
                .is_some_and(|a| a.pinned.as_deref() == Some(id));
        if changed_item || self.source_recheck_interrupted(id, error)? {
            error.diagnostic.get_or_insert_with(|| error.code.clone());
            error.code = "source_recheck_failed".into();
            error.message = format!("原片访问检测未通过，已保留原任务。{}", error.message);
        }
        Ok(())
    }

    pub(super) fn dispatch_automation(&self) -> Result<bool> {
        let Some(batch) = self.store.automation_batch()? else {
            return Ok(false);
        };
        if batch.state == AutomationState::Countdown {
            let end = self
                .automation
                .countdown
                .lock()
                .map_err(|e| Error::internal("automation countdown", e))?
                .as_ref()
                .filter(|(id, _)| id == &batch.id)
                .map(|(_, end)| *end);
            let Some(end) = end else {
                self.pause_automation()?;
                return Ok(false);
            };
            if Instant::now() < end {
                if interruptible_wait(&self.queue.cancellation(), Duration::from_millis(100))
                    .is_err()
                {
                    self.pause_automation()?;
                    return Ok(false);
                }
                return Ok(true);
            }
            self.store.mutate_automation(&batch.id, |b| {
                if b.state == AutomationState::Countdown {
                    b.state = AutomationState::Running;
                    b.message = "正在执行已确认的批次。".into();
                }
                Ok(())
            })?;
            return Ok(true);
        }
        if batch.state != AutomationState::Running {
            return Ok(false);
        }
        let pinned = self.store.source_access(&batch)?.and_then(|s| s.pinned);
        if let Err(error) = self.resource_authority() {
            if pinned.is_none() && batch.waits_for_dispatch_retry(&error) {
                self.store.mutate_automation(&batch.id, |current| {
                    current.message =
                        "正在等待平台连接恢复，已保留原任务与后续清单，将自动重新检测。".into();
                    Ok(())
                })?;
                let wait = error
                    .retry_after
                    .unwrap_or_default()
                    .max(Duration::from_secs(30));
                return Ok(self
                    .recovery_delay(&self.queue.cancellation(), RecoveryStage::Platform, wait)
                    .is_ok());
            }
            self.store.mutate_automation(&batch.id, |b| {
                if let Some(reason) = failure_scope(&error.code).pause_reason() {
                    b.pause_for_blocker(&error.message, reason);
                } else {
                    b.state = AutomationState::Paused;
                    b.pause_manual_retry();
                    b.message = error.message;
                }
                Ok(())
            })?;
            return Ok(false);
        }
        // Use the original job's cancellable source read before other pending work.
        // A selected retry retains its own admission and ordering rules.
        let recheck = self
            .automation
            .source_recheck
            .lock()
            .map_err(|e| Error::internal("source recheck", e))?
            .clone();
        let next = recheck
            .as_ref()
            .filter(|_| batch.manual_retry.is_none())
            .and_then(|id| {
                batch.members.iter().find(|member| {
                    member.state == MemberState::Pending && member.job_id.as_ref() == Some(id)
                })
            })
            .or_else(|| batch.next_pending_member());
        if let Some(pin) = pinned.as_ref()
            && next.and_then(|m| m.job_id.as_ref()) != Some(pin)
        {
            self.store.mutate_automation(&batch.id, |current| {
                current.state = AutomationState::Paused;
                current.pause_manual_retry();
                current.message = "原片尚未恢复访问，已暂停后续片源。".into();
                Ok(())
            })?;
            return Ok(false);
        }
        let Some(member) = next else {
            self.store.mutate_automation(&batch.id, |b| {
                if b.next_pending_member().is_some() {
                    return Ok(());
                }
                if let Some(retry) = b.manual_retry.take() {
                    if retry.return_state == AutomationState::Ended {
                        b.state = AutomationState::Ended;
                        b.message = "手动重试已结束，本批保持结束，结果见任务清单。".into();
                        return Ok(());
                    }
                    if retry.return_state == AutomationState::Paused
                        && !b.members.iter().all(|m| m.state == MemberState::Done)
                    {
                        b.state = AutomationState::Paused;
                        b.message = "选中任务的重试已处理，其余任务保持暂停。点击“继续原批次”接续所有剩余任务。".into();
                        return Ok(());
                    }
                }
                let source_shortfall = b
                    .pipeline
                    .as_ref()
                    .is_some_and(|pipeline| pipeline.version == 3)
                    && b.members.iter().all(|member| {
                        matches!(member.state, MemberState::Done | MemberState::Released)
                    });
                b.state = if b.members.iter().all(|m| m.state == MemberState::Done) {
                    AutomationState::Completed
                } else if source_shortfall {
                    AutomationState::Ended
                } else {
                    AutomationState::Attention
                };
                b.message = if source_shortfall && b.state == AutomationState::Ended {
                    let done = b
                        .members
                        .iter()
                        .filter(|member| member.state == MemberState::Done)
                        .count();
                    format!(
                        "本批处理结束，完成{done}条，未补足{}条。不可用来源及原因已保留。",
                        b.members.len() - done
                    )
                } else if b.state == AutomationState::Completed {
                    "本批已完成。".into()
                } else {
                    "本批存在待处理任务，已完成结果保留。".into()
                };
                Ok(())
            })?;
            return Ok(false);
        };
        if batch
            .pipeline
            .as_ref()
            .is_some_and(|pipeline| pipeline.version == 3)
            && member.job_id.is_none()
            && batch.replacement_budget_exhausted(&member.id)
        {
            self.store
                .release_unstarted_pipeline_member(&batch.id, &member.id)?;
            return Ok(true);
        }
        // A legacy persisted block still requires an explicit resume.
        if batch.blocked_accounts.contains(&member.target.account_id) {
            self.store.mutate_automation(&batch.id, |b| {
                b.pause_for_blocker(
                    "上次调度已记录该账号暂不可上传。",
                    "请核对频道授权和上传额度",
                );
                Ok(())
            })?;
            return Ok(false);
        }
        let result: Result<()> = (|| {
            self.resource_authority()?;
            let old = member
                .job_id
                .as_ref()
                .map(|id| self.store.get(id))
                .transpose()?;
            if let Some(job) = old.as_ref()
                && let Some(blocker) = self.store.automation_member_blocker(member, job, false)?
            {
                return Err(blocker);
            }
            if old.as_ref().is_some_and(|job| job.stage == Stage::Complete) {
                let job = self.store.automation_job(&batch.id, &member.id)?;
                if job.youtube_id.is_empty()
                    || job.actual_visibility != Some(job.visibility)
                    || job.visibility != member.target.visibility
                    || job.audience != member.target.audience
                {
                    return Err(invalid("原任务的发布结果尚未完整核验，请到任务详情核对。"));
                }
                if job.cover_uploaded {
                    self.store.finish_verified_upload(&job)?;
                } else {
                    // Legacy complete records without a cover receipt retain their
                    // original reconciliation path and cannot trigger media cleanup.
                    self.store.update(&job.id, |job| {
                        job.state = JobState::Done;
                        Ok(())
                    })?;
                }
                self.finish_automation_job(&job.id)?;
                return Ok(());
            }
            self.google
                .verify_resource_binding(
                    &member.target.account_id,
                    &member.target.channel_id,
                    &member.target.application_id,
                    &self.queue.cancellation(),
                )
                .map_err(super::pipeline::google_upload_error)?;
            let already_started = old
                .as_ref()
                .map(|j| Ok::<_, Error>(!j.youtube_id.is_empty() || self.store.upload_locked(j)?))
                .transpose()?
                .unwrap_or(false);
            if !already_started {
                let daily = self
                    .store
                    .automation_daily(std::slice::from_ref(&member.target))?;
                let counts = &daily[0];
                if counts.uploaded + counts.unknown + counts.external as usize
                    >= usize::from(member.target.target)
                {
                    return Err(Error::business(
                        "automation_daily_limit",
                        "本频道今日上传名额已用完。",
                    ));
                }
            }
            // The same lock protects pause and publication into the existing queue.
            let _driver = self
                .driver
                .lock()
                .map_err(|e| Error::internal("worker driver", e))?;
            check_stop(&self.queue.cancellation())?;
            if !already_started
                && batch.pipeline.as_ref().is_some_and(|p| p.version == 3)
                && self.is_youtube_workspace()
                && let Some(job) = old.as_ref()
            {
                // Admission reapplies the preview. Preserve the producing draft so the
                // generation code can install received images or stop on an unresolved key.
                if let Some(binding) = &job.publication
                    && self.store.pipeline_has_ai(job)?
                {
                    let draft = self.store.publication_draft(&binding.draft_id)?;
                    if member.publication.as_ref().is_none_or(|preview| {
                        preview.id != draft.id || preview.revision != draft.revision
                    }) {
                        let fingerprint = job_fingerprint(job)?;
                        self.store.mutate_automation(&batch.id, |current| {
                            if current.state != AutomationState::Running
                                || current.revision != batch.revision
                            {
                                return Err(invalid("批次状态已变化，请刷新后继续。"));
                            }
                            let entry = current
                                .members
                                .iter_mut()
                                .find(|entry| {
                                    entry.id == member.id
                                        && entry.job_id.as_deref() == Some(job.id.as_str())
                                        && entry
                                            .job_fingerprint
                                            .as_ref()
                                            .is_none_or(|v| v == &fingerprint)
                                })
                                .ok_or_else(|| invalid("原任务已变化，请刷新批次。"))?;
                            entry.publication = Some(draft.clone());
                            Ok(())
                        })?;
                    }
                }
            }
            let job = self.store.automation_job(&batch.id, &member.id)?;
            let action = job
                .action
                .ok_or_else(|| invalid("自动任务缺少执行步骤，请核对原批次。"))?;
            self.queue.submit(&self.store, vec![(job.id, action)])?;
            Ok(())
        })();
        if let Err(error) = result {
            if self.queue.cancellation().load(Ordering::SeqCst) {
                return Ok(false);
            }
            if pinned.is_none() && batch.waits_for_dispatch_retry(&error) {
                self.store.mutate_automation(&batch.id, |current| {
                    current.message =
                        "正在等待发布连接恢复，已保留原任务与后续清单，将自动重新检查。".into();
                    Ok(())
                })?;
                let wait = error
                    .retry_after
                    .unwrap_or_default()
                    .max(Duration::from_secs(30));
                return Ok(self
                    .recovery_delay(&self.queue.cancellation(), RecoveryStage::Channel, wait)
                    .is_ok());
            }
            self.store.mutate_automation(&batch.id, |b| {
                if let Some(reason) = failure_scope(&error.code).pause_reason() {
                    b.pause_for_blocker(&error.message, reason);
                    return Ok(());
                }
                if let Some(item) = b.members.iter_mut().find(|m| m.id == member.id) {
                    item.state = MemberState::Attention;
                    item.message = error.message;
                }
                Ok(())
            })?;
        }
        Ok(true)
    }
    pub(super) fn finish_automation_job(&self, id: &str) -> Result<()> {
        let Some(batch) = self.store.automation_batch()? else {
            return Ok(());
        };
        if !batch
            .members
            .iter()
            .any(|m| m.job_id.as_deref() == Some(id) && m.state == MemberState::Running)
        {
            return Ok(());
        }
        self.automation
            .source_recheck
            .lock()
            .map_err(|e| Error::internal("source recheck", e))?
            .take_if(|job| job == id);
        let job = self.store.get(id)?;
        // Only a verified fresh download clears the persistent barrier. A different error on
        // the original must never fall through to item replacement or a scheduled retry.
        let pinned = self
            .store
            .source_access(&batch)?
            .is_some_and(|s| s.pinned.as_deref() == Some(id));
        self.store.mutate_automation(&batch.id, |b| {
            if let Some(member) = b
                .members
                .iter_mut()
                .find(|m| m.job_id.as_deref() == Some(id))
            {
                member.state = if job.state == JobState::Done {
                    member.upload_recovery = None;
                    MemberState::Done
                } else {
                    MemberState::Attention
                };
                member.message = job.message.clone();
                member.job_fingerprint = Some(job_fingerprint(&job)?);
            }
            if pinned && b.state == AutomationState::Running {
                b.pause_for_blocker(&job.message, "请核对受阻原片或结束本批");
            } else if job.state != JobState::Done
                && let Some(reason) = failure_scope(&job.error_code).pause_reason()
            {
                b.pause_for_blocker(&job.message, reason);
            }
            Ok(())
        })?;
        Ok(())
    }
    pub(super) fn prepare_resource_assets(
        &self,
        id: &str,
        reuse_download_source: bool,
        stop: &AtomicBool,
    ) -> Result<()> {
        let job = self.store.get(id)?;
        if job.resource.is_none() && job.material_mode.is_some() {
            self.ensure_source_metadata(id, false, stop)?;
            return Ok(());
        }
        if job.resource.is_none() {
            return Err(invalid("任务缺少资源资料，请重新核对。"));
        }
        if !job.youtube_id.is_empty() || self.store.upload_locked(&job)? {
            return Ok(());
        }
        let source = job
            .resource
            .as_ref()
            .ok_or_else(|| invalid("任务缺少资源资料。"))?;
        let account = self.resource_authority()?;
        // A local download does not extend the catalog's publication permission.
        {
            let request = uuid::Uuid::new_v4().to_string();
            let scope = self.resource_scope()?;
            *self
                .automation
                .request
                .lock()
                .map_err(|e| Error::internal("automation request", e))? = Some(request.clone());
            let result = crate::publisher::automation::planning::current(
                account,
                &self.store,
                &request,
                &scope,
                &source.id,
                job.theater,
            );
            *self
                .automation
                .request
                .lock()
                .map_err(|e| Error::internal("automation request", e))? = None;
            result?;
        }
        check_stop(stop)?;
        let needs_source = !job.source_mode.unwrap_or_default().is_channel_rules()
            || (job.text_policy.is_some()
                && (job.action != Some(Action::ResourcePublish)
                    || job.source_metadata.is_none()
                    || job.source_download_mismatch
                    || job.pending_source_recheck()));
        let local = job.action != Some(Action::Download)
            && self.store.registered_source_video(&job, Some(stop))?;
        let job = if needs_source && !reuse_download_source && !local {
            self.ensure_source_metadata(id, false, stop)?
        } else {
            job
        };
        let source = job
            .resource
            .as_ref()
            .ok_or_else(|| invalid("任务缺少资源资料。"))?;
        if job.material_mode == Some(crate::publisher::MaterialMode::AiRegenerate) {
            if let Some(binding) = &job.publication {
                let draft = self.store.publication_draft(&binding.draft_id)?;
                self.install_material_cover(&job.id, &draft, stop)?;
            }
            return Ok(());
        }
        if job.material_mode == Some(crate::publisher::MaterialMode::ReuseSource) {
            // The poster can be recovered from the local video once the download finishes.
            return Ok(());
        }
        if !Path::new(&job.cover_path).is_file() {
            let thumbnail = if job.source_mode.unwrap_or_default().is_channel_rules() {
                source.thumbnail.as_str()
            } else {
                job.source_metadata
                    .as_ref()
                    .and_then(|metadata| metadata.thumbnail.as_deref())
                    .filter(|value| !value.is_empty())
                    .ok_or_else(|| invalid("原视频封面暂不可用，请重试读取或手动导入封面。"))?
            };
            let path = super::source_cover::download_source_poster(
                self.media.as_ref(),
                &source.id,
                Some(thumbnail),
                Some(&source.thumbnail),
                &self.store.folder(id)?,
                &DownloadOptions::from_settings(&self.store.settings()?),
                stop,
            )?;
            self.store.register_generated_file(id, &path, stop)?;
            self.store.update(id, |j| {
                j.cover_path = compatibility::stored_path(&path);
                if !j.source_mode.unwrap_or_default().is_channel_rules() {
                    j.source_cover_path = j.cover_path.clone();
                }
                Ok(())
            })?;
        }
        Ok(())
    }
}
