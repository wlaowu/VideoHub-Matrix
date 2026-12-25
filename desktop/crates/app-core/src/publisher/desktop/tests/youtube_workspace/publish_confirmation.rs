use super::*;
use crate::publisher::publication::{PublicationDraft, PublicationInput, PublicationState};

struct Fixture {
    desktop: PublisherDesktop,
    store: Arc<Workspace>,
    scope: String,
    google: String,
    adapters: Arc<Adapters>,
    temp: tempfile::TempDir,
}

const CHANNEL: &str = "UC-one";

struct CatalogMember(Members);

impl YouTubeMembership for CatalogMember {
    fn verify(&self) -> Result<VerifiedYouTubeMember> {
        self.0.verify()
    }

    fn model_connection(&self, _: &str, _: &str) -> Result<Option<AiConnection>> {
        Ok(Some(AiConnection {
            base_url: "https://managed.example.test/v1".into(),
            key: "key-for-one".into(),
            proxy: String::new(),
        }))
    }

    fn read_published_catalog(
        &self,
        _: &str,
        _: &str,
        params: BTreeMap<String, String>,
    ) -> Result<Value> {
        assert_eq!(params["theater"], "zh");
        let mut reply = serde_json::from_str::<Value>(include_str!(
            "../../../../../../../contracts/fixtures/resource-library.json"
        ))
        .unwrap()["videos"]
            .clone();
        reply["profile"] = json!("local-development");
        reply["data"]["items"][0]["thumbnail"] =
            json!("https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg");
        Ok(reply)
    }
}

impl Fixture {
    fn open() -> Self {
        Self::open_with_membership(|members| Arc::new(members))
    }

    fn open_with_membership(make: impl FnOnce(Members) -> Arc<dyn YouTubeMembership>) -> Self {
        Self::open_for_channel(CHANNEL, make)
    }

    fn open_for_channel(
        channel: &str,
        make: impl FnOnce(Members) -> Arc<dyn YouTubeMembership>,
    ) -> Self {
        let temp = tempfile::tempdir().unwrap();
        let member = new_id();
        let account = DesktopAccount::open_youtube(
            temp.path(),
            Arc::new(Secrets::default()),
            Arc::new(Accounts(Mutex::new(member.clone()))),
            make(Members(Mutex::new((member, "2099-01-01T00:00:00Z")))),
        )
        .unwrap();
        let adapters = Arc::new(Adapters::default());
        adapters.hold_upload.store(true, Ordering::SeqCst);
        let desktop = PublisherDesktop::new(
            account,
            Arc::new(Factory::default()),
            temp.path().join("output"),
            adapters.clone(),
            adapters.clone(),
            adapters.clone(),
            adapters.clone(),
        );
        let scope = desktop
            .youtube_workspace_login()
            .unwrap()
            .session_scope
            .unwrap();
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        let google = register_test_channel(&store, channel);
        store
            .update_settings(|s| {
                s.channel_theater = Some(ChannelTheater {
                    channel_id: channel.into(),
                    theater: Theater::Zh,
                });
                Ok(())
            })
            .unwrap();
        Self {
            desktop,
            store,
            scope,
            google,
            adapters,
            temp,
        }
    }

    fn job(&self, audience: Audience) -> Job {
        let dir = self.temp.path().join(new_id());
        std::fs::create_dir(&dir).unwrap();
        let video = dir.join("video.mp4");
        let cover = dir.join("cover.jpg");
        std::fs::write(&video, b"synthetic video").unwrap();
        std::fs::write(&cover, b"synthetic cover").unwrap();
        self.store
            .add(Job {
                title: "合成故事".into(),
                description: "合成说明".into(),
                audience,
                channel_id: CHANNEL.into(),
                google_account_id: self.google.clone(),
                video_path: video.to_string_lossy().into(),
                cover_path: cover.to_string_lossy().into(),
                ..Default::default()
            })
            .unwrap()
    }

    // Persist a completed mock text result. Preview and confirm must handle the same
    // SQLite rows as production without invoking a generation provider.
    fn attach_draft(&self, job: &Job, needs_review: bool) -> PublicationDraft {
        let input: PublicationInput = serde_json::from_value(json!({
            "title":job.title,"facts":"合成资料","channel_id":CHANNEL,"channel_name":"隔离频道","source_id":job.id
        })).unwrap();
        let seed = self
            .store
            .prepare_publication_profile(
                input,
                PublicationProfile {
                    template: "合成频道说明".into(),
                    ..Default::default()
                },
                1,
            )
            .unwrap();
        let draft = self
            .store
            .mutate_publication(&seed.id, seed.revision, |draft| {
                draft.state = PublicationState::Ready;
                draft.input.text_policy = Some(ResourceTextPolicy::AiSourceCleanupV1);
                draft.profile.text_policy = draft.input.text_policy;
                draft.content = crate::publisher::publication::job_content(job);
                draft.cleanup = Some(CleanupReport {
                    version: Some(3),
                    needs_review,
                    findings: vec![],
                });
                Ok(())
            })
            .unwrap();
        self.store
            .update(&job.id, |current| {
                current.publication = Some(draft.binding());
                current.publication_required = true;
                current.text_policy = draft.input.text_policy;
                Ok(())
            })
            .unwrap();
        draft
    }
}

fn edit_audience(value: Audience) -> JobEdit {
    JobEdit {
        audience: Some(value),
        ..Default::default()
    }
}

#[test]
fn historical_audience_requires_a_separate_confirmation_for_the_current_unlocked_target() {
    let f = Fixture::open();
    f.store
        .update_settings(|settings| {
            settings.channel_audience = None;
            Ok(())
        })
        .unwrap();
    let job = f.job(Audience::Unknown);
    let edited = f
        .store
        .edit(
            &job.id,
            JobEdit {
                title: Some("编辑后仍无受众".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(edited.audience, Audience::Unknown);
    assert!(matches!(
        f.desktop.preview_task_publish(&job.id, &f.scope).unwrap(),
        TaskPublishPreview::Blocked { .. }
    ));
    let draft = f.attach_draft(&edited, false);
    let reviewed = f
        .store
        .review_cleanup(&job.id, &draft.id, draft.revision, &draft.fingerprint)
        .unwrap();
    let approved = reviewed.cleanup_approval.unwrap();
    let publish = |value| {
        f.store
            .confirm_cleanup_publish(&job.id, &approved, Visibility::Private, value, true)
    };
    assert!(publish(Audience::General).is_err());
    assert!(
        f.store
            .edit(&job.id, edit_audience(Audience::General))
            .is_err()
    );
    f.desktop
        .save_services(
            ServiceEdit {
                channel_audience: Some(ChannelAudience {
                    channel_id: CHANNEL.into(),
                    audience: ChannelAudienceValue::Kids,
                }),
                ..Default::default()
            },
            "",
        )
        .unwrap();
    assert!(
        f.store
            .edit(&job.id, edit_audience(Audience::General))
            .is_err()
    );
    assert!(
        f.store
            .edit(
                &job.id,
                JobEdit {
                    title: Some("未确认的编辑".into()),
                    ..edit_audience(Audience::Kids)
                }
            )
            .is_err()
    );
    f.store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&json!({"session":"mock"})),
        )
        .unwrap();
    assert!(
        f.store
            .edit(&job.id, edit_audience(Audience::Kids))
            .is_err()
    );
    f.store
        .set_secret::<Value>(&format!("upload_{}", job.id), None)
        .unwrap();
    assert!(publish(Audience::Kids).is_err());
    assert_eq!(f.store.get(&job.id).unwrap().audience, Audience::Unknown);
    for wrong_account in [true, false] {
        let other = f.job(Audience::Unknown);
        f.store
            .update(&other.id, |current| {
                if wrong_account {
                    current.google_account_id = "old-google".into();
                } else {
                    current.channel_id = "UC-old".into();
                }
                Ok(())
            })
            .unwrap();
        assert!(
            f.store
                .edit(&other.id, edit_audience(Audience::Kids))
                .is_err()
        );
        assert_eq!(f.store.get(&other.id).unwrap().audience, Audience::Unknown);
    }
    assert_eq!(
        f.store
            .edit(&job.id, edit_audience(Audience::Kids))
            .unwrap()
            .audience,
        Audience::Kids
    );
    f.guard(&job);
    assert!(publish(Audience::General).is_err());
    assert!(
        f.store
            .edit(&job.id, edit_audience(Audience::General))
            .is_err()
    );
    assert!(
        f.store
            .edit(&job.id, edit_audience(Audience::Unknown))
            .is_err()
    );
    assert_eq!(f.store.get(&job.id).unwrap().audience, Audience::Kids);
}

impl Fixture {
    fn guard(&self, job: &Job) -> TaskPublishGuard {
        match self
            .desktop
            .preview_task_publish(&job.id, &self.scope)
            .unwrap()
        {
            TaskPublishPreview::Ready { guard, .. } => guard,
            TaskPublishPreview::Blocked { blocker, .. } => {
                panic!("unexpected blocker: {blocker:?}")
            }
        }
    }

    fn persisted(&self, job_id: &str, draft_id: &str) -> (String, String, u32) {
        let db = rusqlite::Connection::open(self.store.root().join("workspace.sqlite3")).unwrap();
        db.query_row("SELECT j.body, d.body, d.revision FROM jobs j, publication_drafts d WHERE j.id=?1 AND d.id=?2",
            [job_id, draft_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?))).unwrap()
    }
}

#[test]
fn publish_preview_cancel_and_stale_confirmations_leave_the_entire_batch_untouched() {
    let f = Fixture::open();
    let first = f.job(Audience::Kids);
    let second = f.job(Audience::General);
    let draft1 = f.attach_draft(&first, false);
    let draft2 = f.attach_draft(&second, false);
    let before_first = f.persisted(&first.id, &draft1.id);
    let before_second = f.persisted(&second.id, &draft2.id);
    let guards = [f.guard(&first), f.guard(&second)];
    assert_eq!(guards[0].draft_revision, Some(draft1.revision));
    assert_eq!(f.persisted(&first.id, &draft1.id), before_first);
    assert_eq!(f.persisted(&second.id, &draft2.id), before_second);

    let queue = TaskQueue::default();
    // Session loss between preflight and transaction commit rolls back both staged jobs.
    assert!(
        queue
            .confirm_task_publish(&f.store, &guards, &f.scope, || Err(Error::business(
                "session_changed",
                "会话已变化"
            )))
            .is_err()
    );
    assert_eq!(f.persisted(&first.id, &draft1.id), before_first);
    assert_eq!(f.persisted(&second.id, &draft2.id), before_second);
    assert!(!queue.busy().unwrap());
    // Change bytes, not the path or length. The valid first member must roll back.
    let cover = std::fs::read(&second.cover_path).unwrap();
    let mut changed = cover.clone();
    *changed.last_mut().unwrap() ^= 1;
    std::fs::write(&second.cover_path, changed).unwrap();
    assert!(
        queue
            .confirm_task_publish(&f.store, &guards, &f.scope, || Ok(()))
            .is_err()
    );
    assert_eq!(f.persisted(&first.id, &draft1.id), before_first);
    assert_eq!(f.persisted(&second.id, &draft2.id), before_second);
    assert!(!queue.busy().unwrap());

    std::fs::write(&second.cover_path, cover).unwrap();
    f.desktop.platform_logout().unwrap();
    let new_scope = f
        .desktop
        .youtube_workspace_login()
        .unwrap()
        .session_scope
        .unwrap();
    assert_ne!(new_scope, f.scope);
    assert_eq!(
        f.desktop
            .confirm_task_publish(&guards, &f.scope)
            .unwrap_err()
            .code,
        "session_changed"
    );
    assert!(f.desktop.confirm_task_publish(&guards, &new_scope).is_err());
    assert_eq!(f.persisted(&first.id, &draft1.id), before_first);
    assert_eq!(f.persisted(&second.id, &draft2.id), before_second);

    f.store
        .mutate_publication(&draft2.id, draft2.revision, |_| Ok(()))
        .unwrap();
    let revised_second = f.persisted(&second.id, &draft2.id);
    assert!(
        queue
            .confirm_task_publish(&f.store, &guards, &f.scope, || Ok(()))
            .is_err()
    );
    assert_eq!(f.persisted(&first.id, &draft1.id), before_first);
    assert_eq!(f.persisted(&second.id, &draft2.id), revised_second);
    assert!(queue.next().unwrap().is_none());
    assert!(!f.adapters.upload_started.load(Ordering::SeqCst));
}

#[test]
fn final_confirmation_commits_approval_and_enqueues_each_job_exactly_once() {
    let f = Fixture::open();
    let first = f.job(Audience::Kids);
    let second = f.job(Audience::General);
    f.attach_draft(&first, false);
    let guards = [f.guard(&first), f.guard(&second)];
    let queue = TaskQueue::default();
    let confirm = || queue.confirm_task_publish(&f.store, &guards, &f.scope, || Ok(()));
    assert_eq!(confirm().unwrap(), 2);
    assert!(confirm().is_err());
    for original in [&first, &second] {
        let saved = f.store.get(&original.id).unwrap();
        assert_eq!(saved.state, JobState::Queued);
        assert!(saved.rights && saved.reviewed);
        assert_eq!(
            saved
                .history
                .iter()
                .filter(|e| e.state == JobState::Queued)
                .count(),
            1
        );
        if original.id == first.id {
            assert!(saved.cleanup_approval.is_some());
            assert!(crate::publisher::rules::publish::text_approval_valid(&saved).unwrap());
        }
        assert_eq!(
            queue.next().unwrap(),
            Some((original.id.clone(), Action::Upload))
        );
        queue.finish(&original.id).unwrap();
    }
    assert!(queue.next().unwrap().is_none());
    assert!(!f.adapters.upload_started.load(Ordering::SeqCst));
}

#[test]
fn manual_publish_admission_is_atomic_and_dispatches_only_missing_work() {
    let f = Fixture::open();
    let ready = f.job(Audience::Kids);
    let draft = f.job(Audience::General);
    let unapproved = f.job(Audience::General);
    f.store
        .update(&draft.id, |job| {
            job.title.clear();
            job.description.clear();
            job.video_path.clear();
            job.cover_path.clear();
            job.resource = Some(crate::publisher::automation::ResourceSnapshot {
                theater: Theater::Zh,
                id: "AAAAAAAAAAA".into(),
                url: "https://www.youtube.com/watch?v=AAAAAAAAAAA".into(),
                title: "原片".into(),
                description: "原片简介".into(),
                thumbnail: "https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg".into(),
                published_at: String::new(),
                fetched_at: String::new(),
            });
            Ok(())
        })
        .unwrap();
    let resource = f.store.get(&draft.id).unwrap().resource.unwrap();
    f.store
        .update(&unapproved.id, |job| {
            job.title = resource.title.clone();
            job.source_title = resource.title.clone();
            job.resource = Some(resource);
            job.material_mode = Some(MaterialMode::AiRegenerate);
            job.text_policy = Some(ResourceTextPolicy::MaterialModesV1);
            Ok(())
        })
        .unwrap();
    assert_eq!(
        f.desktop
            .publish_manual_tasks(vec![ready.id.clone()], "stale")
            .unwrap_err()
            .code,
        "session_changed"
    );
    let queue = TaskQueue::default();
    let ids = [ready.id.clone(), draft.id.clone(), unapproved.id.clone()];
    assert!(
        queue
            .publish_manual_tasks(&f.store, &ids, &f.scope, || Err(Error::business(
                "session_changed",
                "test"
            )))
            .is_err()
    );
    assert!(!queue.busy().unwrap());
    assert!(!f.store.get(&ready.id).unwrap().reviewed);
    assert!(
        queue
            .publish_manual_tasks(
                &f.store,
                &[ready.id.clone(), ready.id.clone()],
                &f.scope,
                || Ok(())
            )
            .is_err()
    );
    assert_eq!(
        queue
            .publish_manual_tasks(&f.store, &ids, &f.scope, || Ok(()))
            .unwrap(),
        3
    );
    assert!(
        queue
            .publish_manual_tasks(&f.store, &ids, &f.scope, || Ok(()))
            .is_err()
    );
    assert_eq!(
        queue.next().unwrap(),
        Some((ready.id.clone(), Action::Upload))
    );
    queue.finish(&ready.id).unwrap();
    assert_eq!(
        queue.next().unwrap(),
        Some((draft.id.clone(), Action::ResourcePublish))
    );
    let saved = f.store.get(&draft.id).unwrap();
    assert_eq!(saved.material_mode, Some(MaterialMode::AiRegenerate));
    assert!(saved.rights && !saved.reviewed && saved.title.is_empty());
    queue.finish(&draft.id).unwrap();
    assert_eq!(
        queue.next().unwrap(),
        Some((unapproved.id, Action::ResourcePublish))
    );
    assert!(!f.adapters.upload_started.load(Ordering::SeqCst));
}

#[test]
fn manual_publish_refuses_unsettled_ai_and_resumes_a_paused_queue() {
    let f = Fixture::open();
    let job = f.job(Audience::Kids);
    let queue = TaskQueue::default();
    let ids = [job.id.clone()];
    assert_eq!(
        queue
            .publish_manual_tasks(&f.store, &ids, &f.scope, || Ok(()))
            .unwrap(),
        1
    );
    queue.pause(&f.store).unwrap();
    assert_eq!(f.store.get(&job.id).unwrap().state, JobState::Paused);
    f.store
        .update(&job.id, |job| {
            job.ai_requests.insert(
                "cover".into(),
                serde_json::from_value(
                    json!({"key":"old","state":"pending","fingerprint":"old","prompt_version":1}),
                )?,
            );
            Ok(())
        })
        .unwrap();
    assert_eq!(
        queue
            .publish_manual_tasks(&f.store, &ids, &f.scope, || Ok(()))
            .unwrap_err()
            .code,
        "ai_request_pending"
    );
    f.store
        .update(&job.id, |job| {
            job.ai_requests.clear();
            Ok(())
        })
        .unwrap();
    assert_eq!(
        queue
            .publish_manual_tasks(&f.store, &ids, &f.scope, || Ok(()))
            .unwrap(),
        1
    );
    assert_eq!(queue.next().unwrap(), Some((job.id, Action::Upload)));
}

#[test]
fn manual_bad_container_stops_before_upload_and_next_job_still_publishes() {
    let f = Fixture::open();
    f.adapters.complete_upload.store(true, Ordering::SeqCst);
    f.adapters.two_uploads.store(true, Ordering::SeqCst);
    f.adapters
        .release_first_upload
        .store(true, Ordering::SeqCst);
    let broken = f.job(Audience::General);
    std::fs::write(&broken.video_path, b"broken container").unwrap();
    let valid = f.job(Audience::Kids);
    f.desktop
        .publish_manual_tasks(vec![broken.id.clone(), valid.id.clone()], &f.scope)
        .unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let first = f.store.get(&broken.id).unwrap();
    assert_eq!(first.error_code, "video_not_ready");
    assert!(!f.store.upload_locked(&first).unwrap());
    assert_eq!(f.store.get(&valid.id).unwrap().state, JobState::Done);
    assert_eq!(f.adapters.upload_number.load(Ordering::SeqCst), 1);
}

#[test]
fn direct_manual_publish_uses_the_ready_files_and_finishes_mock_upload() {
    let f = Fixture::open();
    f.adapters.complete_upload.store(true, Ordering::SeqCst);
    let job = f.job(Audience::Kids);
    assert_eq!(
        f.desktop
            .publish_manual_tasks(vec![job.id.clone()], &f.scope)
            .unwrap(),
        1
    );
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let uploaded = f.store.get(&job.id).unwrap();
    assert_eq!(uploaded.state, JobState::Done, "{}", uploaded.message);
    assert_eq!(uploaded.youtube_id, "MOCKVIDEO01");
    assert_eq!(uploaded.title, job.title);
    assert!(uploaded.cover_uploaded && uploaded.reviewed && uploaded.rights);
    assert!(!f.adapters.download_started.load(Ordering::SeqCst));
    assert!(
        f.desktop
            .publish_manual_tasks(vec![job.id], &f.scope)
            .is_err()
    );
}

#[test]
fn paused_worker_rejects_guarded_confirmation_until_it_finishes() {
    let f = Fixture::open();
    let first = f.job(Audience::General);
    let other = f.job(Audience::General);
    let queue = TaskQueue::default();
    let confirm = |job| queue.confirm_task_publish(&f.store, &[f.guard(job)], &f.scope, || Ok(()));
    confirm(&first).unwrap();
    queue.next().unwrap().unwrap();
    queue.pause(&f.store).unwrap();
    assert_eq!(confirm(&other).unwrap_err().code, "job_busy");
    assert!(!f.store.get(&other.id).unwrap().reviewed);
    queue.finish(&first.id).unwrap();
    assert_eq!(confirm(&other).unwrap(), 1);
}

#[test]
fn consumed_guard_cannot_be_replayed_after_returning_to_paused() {
    let f = Fixture::open();
    let job = f.job(Audience::General);
    f.store
        .update(&job.id, |current| {
            current.state = JobState::Paused;
            current.rights = true;
            current.reviewed = true;
            current.action = Some(Action::Upload);
            Ok(())
        })
        .unwrap();
    let queue = TaskQueue::default();
    let original = f.guard(&job);
    let submit = |guard| {
        queue.confirm_task_publish(&f.store, std::slice::from_ref(guard), &f.scope, || Ok(()))
    };
    assert_eq!(submit(&original).unwrap(), 1);
    queue.pause(&f.store).unwrap();
    assert_eq!(f.store.get(&job.id).unwrap().state, JobState::Paused);
    let fresh = f.guard(&job);
    assert_ne!(original.state_digest, fresh.state_digest);
    assert!(submit(&original).is_err());
    assert!(!queue.busy().unwrap());
    assert_eq!(submit(&fresh).unwrap(), 1);
}

#[test]
fn suspicious_and_manually_edited_drafts_block_preview_until_reviewed() {
    let f = Fixture::open();
    let job = f.job(Audience::Kids);
    let draft = f.attach_draft(&job, true);
    let blocked = || {
        matches!(
            f.desktop.preview_task_publish(&job.id, &f.scope).unwrap(),
            TaskPublishPreview::Blocked { .. }
        )
    };
    assert!(blocked());
    f.store
        .review_cleanup(&job.id, &draft.id, draft.revision, &draft.fingerprint)
        .unwrap();
    f.guard(&job);
    f.store
        .edit(
            &job.id,
            JobEdit {
                title: Some("人工修订后的标题".into()),
                ..Default::default()
            },
        )
        .unwrap();
    assert!(blocked());
    let edited = f.store.publication_draft(&draft.id).unwrap();
    assert_eq!(edited.state, PublicationState::Attention);
    f.store
        .review_cleanup(&job.id, &edited.id, edited.revision, &edited.fingerprint)
        .unwrap();
    f.guard(&job);
}

#[test]
fn saving_valid_manual_copy_makes_the_ai_draft_ready_for_publish_preview() {
    let f = Fixture::open();
    let job = f.job(Audience::Kids);
    let draft = f.attach_draft(&job, false);
    let draft = f
        .store
        .mutate_publication(&draft.id, draft.revision, |draft| {
            draft.cleanup = None;
            draft.profile.material_mode = Some(MaterialMode::AiRegenerate);
            draft.input.material_mode = draft.profile.material_mode;
            draft.input.text_policy = Some(ResourceTextPolicy::MaterialModesV1);
            draft.profile.text_policy = draft.input.text_policy;
            Ok(())
        })
        .unwrap();
    f.store
        .update(&job.id, |job| {
            job.material_mode = draft.profile.material_mode;
            job.text_policy = draft.input.text_policy;
            job.publication = Some(draft.binding());
            Ok(())
        })
        .unwrap();
    f.store
        .edit(
            &job.id,
            JobEdit {
                title: Some("采用手工标题".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let edited = f.store.publication_draft(&draft.id).unwrap();
    assert!(edited.cleanup.is_none());
    assert_eq!(edited.state, PublicationState::Ready);
    assert!(edited.cleanup_reviewed.is_some());
    assert!(f.store.get(&job.id).unwrap().cleanup_approval.is_some());
    f.guard(&job);
}

#[test]
fn desktop_confirmation_starts_the_worker_finishes_mock_upload_and_releases_it() {
    use std::sync::mpsc::{RecvTimeoutError, channel};

    // Bound the entire scenario: a regression that reacquires the account lock inside
    // confirm would also hang a synchronous test before any polling assertion could run.
    let (done, completion) = channel();
    let scenario = std::thread::spawn(move || {
        let f = Fixture::open();
        f.adapters.complete_upload.store(true, Ordering::SeqCst);
        let job = f.job(Audience::Kids);
        let guard = f.guard(&job);
        let execution = Arc::downgrade(f.desktop.lock().unwrap().execution.as_ref().unwrap());
        assert_eq!(
            f.desktop.confirm_task_publish(&[guard], &f.scope).unwrap(),
            1
        );
        wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);

        let saved = f.store.get(&job.id).unwrap();
        assert!(f.adapters.upload_started.load(Ordering::SeqCst));
        assert_eq!(saved.state, JobState::Done, "{}", saved.message);
        assert_eq!(saved.stage, Stage::Complete);
        assert!(saved.rights && saved.reviewed && saved.cover_uploaded);
        assert_eq!(saved.youtube_id, "MOCKVIDEO01");
        assert_eq!(saved.actual_visibility, Some(Visibility::Private));
        assert_eq!(
            saved
                .history
                .iter()
                .filter(|e| e.state == JobState::Queued)
                .count(),
            1
        );
        f.desktop.platform_logout().unwrap();
        // Logout removes the context owner. The driver and monitors must release theirs too.
        wait(|| execution.upgrade().is_none());
        done.send(()).unwrap();
    });
    if completion.recv_timeout(Duration::from_secs(20)) == Err(RecvTimeoutError::Timeout) {
        panic!(
            "desktop confirmation or its worker did not release the session/driver/workspace locks"
        );
    }
    scenario.join().unwrap();
}

fn legacy_manual_draft(f: &Fixture) -> (Job, PublicationDraft) {
    let job = f.job(Audience::Kids);
    let draft = f.attach_draft(&job, false);
    let edited = f
        .store
        .edit(
            &job.id,
            JobEdit {
                description: Some("经人工核对的成品说明".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let marked = f.store.publication_draft(&draft.id).unwrap();
    assert_eq!(marked.description_state, Some(DescriptionState::Manual));
    assert_eq!(marked.profile.material_mode, None);
    // Reproduce the old bind_manual bytes: same binding revision and edited content,
    // but no typed description marker and no AI report.
    let db = rusqlite::Connection::open(f.store.root().join("workspace.sqlite3")).unwrap();
    db.execute("UPDATE publication_drafts SET body=json_remove(body,'$.description_state','$.cleanup') WHERE id=?1", [&draft.id]).unwrap();
    f.store
        .update(&job.id, |j| {
            j.reviewed = true;
            j.cleanup_approval = None;
            Ok(())
        })
        .unwrap();
    (edited, f.store.publication_draft(&draft.id).unwrap())
}

#[test]
fn markerless_legacy_manual_text_is_reviewed_atomically_even_with_stale_final_review() {
    let f = Fixture::open();
    let (job, draft) = legacy_manual_draft(&f);
    let before = f.persisted(&job.id, &draft.id);
    let review = || {
        f.store
            .review_cleanup(&job.id, &draft.id, draft.revision, &draft.fingerprint)
    };
    let db = rusqlite::Connection::open(f.store.root().join("workspace.sqlite3")).unwrap();
    db.execute_batch("CREATE TRIGGER fail_job_review BEFORE UPDATE ON jobs BEGIN SELECT RAISE(ABORT,'mock job update failure'); END;").unwrap();
    let failure = review().unwrap_err();
    assert!(
        failure
            .diagnostic
            .as_deref()
            .is_some_and(|message| message.contains("mock job update failure"))
    );
    assert_eq!(f.persisted(&job.id, &draft.id), before);
    db.execute_batch("DROP TRIGGER fail_job_review").unwrap();
    let accepted = review().unwrap();
    let saved = f.store.publication_draft(&draft.id).unwrap();
    assert!(saved.cleanup.is_none());
    assert_eq!(saved.state, PublicationState::Ready);
    assert_eq!(saved.description_state, Some(DescriptionState::Manual));
    assert_eq!(saved.content.body, job.description);
    assert_eq!(saved.revision, draft.revision + 1);
    assert_eq!(
        accepted.publication.as_ref().unwrap().revision,
        saved.revision
    );
    assert!(crate::publisher::rules::publish::text_approval_valid(&accepted).unwrap());
    assert!(!accepted.reviewed);
    f.store
        .update(&job.id, |j| {
            j.reviewed = true;
            Ok(())
        })
        .unwrap();
    let finished = f.persisted(&job.id, &draft.id);
    assert!(
        f.store
            .review_cleanup(&job.id, &saved.id, saved.revision, &saved.fingerprint)
            .is_err()
    );
    assert_eq!(f.persisted(&job.id, &draft.id), finished);
}

#[test]
fn legacy_manual_review_rejects_unfinished_ai_locked_upload_and_stale_content_or_binding() {
    let f = Fixture::open();
    let (job, draft) = legacy_manual_draft(&f);
    let deny = || {
        let before = f.persisted(&job.id, &draft.id);
        assert!(
            f.store
                .review_cleanup(&job.id, &draft.id, draft.revision, &draft.fingerprint)
                .is_err()
        );
        assert_eq!(f.persisted(&job.id, &draft.id), before);
    };
    let mut request = crate::publisher::publication::PublicationRequest {
        key: new_id(),
        fingerprint: draft.fingerprint.clone(),
        payload: json!({}),
        prompt_version: 0,
        complete: false,
        cleanup_result: None,
        response: None,
        ..Default::default()
    };
    f.store
        .save_publication_request(&draft.id, &request)
        .unwrap();
    deny();
    request.complete = true;
    request.abandoned = true;
    f.store
        .save_publication_request(&draft.id, &request)
        .unwrap();
    let slot = format!("upload_{}", job.id);
    f.store
        .set_secret(&slot, Some(&json!({"session":"mock"})))
        .unwrap();
    deny();
    f.store.set_secret::<Value>(&slot, None).unwrap();
    f.store
        .update(&job.id, |j| {
            j.description = "另一个版本".into();
            Ok(())
        })
        .unwrap();
    deny();
    f.store
        .update(&job.id, |j| {
            j.description.clone_from(&job.description);
            j.publication.as_mut().unwrap().revision -= 1;
            Ok(())
        })
        .unwrap();
    deny();
}

#[test]
fn legacy_interrupted_review_repairs_only_the_matching_ready_successor() {
    let f = Fixture::open();
    let (job, draft) = legacy_manual_draft(&f);
    let half = f
        .store
        .mutate_publication(&draft.id, draft.revision, |d| {
            d.state = PublicationState::Ready;
            d.description_state = Some(DescriptionState::Manual);
            d.cleanup_reviewed = Some(crate::publisher::publication::cleanup::review_fingerprint(
                d,
            )?);
            d.message.clear();
            Ok(())
        })
        .unwrap();
    let repaired = f
        .store
        .review_cleanup(&job.id, &half.id, half.revision, &half.fingerprint)
        .unwrap();
    assert!(!repaired.reviewed);
    assert_eq!(repaired.description, job.description);
    assert!(crate::publisher::rules::publish::text_approval_valid(&repaired).unwrap());
    assert_eq!(
        repaired.publication.unwrap().revision,
        f.store.publication_draft(&half.id).unwrap().revision
    );
}

#[test]
fn abandoning_a_specific_unknown_request_allows_manual_copy_cover_and_confirmed_upload() {
    use crate::publisher::publication::{PaidTarget, PublicationCommand};
    let f = Fixture::open();
    f.adapters.complete_upload.store(true, Ordering::SeqCst);
    let job = f.job(Audience::Kids);
    let draft = f.attach_draft(&job, true);
    let original = job.cover_path.clone();
    let draft = f
        .store
        .mutate_publication(&draft.id, draft.revision, |d| {
            d.poster_reference = Some(original.clone());
            Ok(())
        })
        .unwrap();
    let key = new_id();
    f.store
        .update(&job.id, |j| {
            j.source_cover_path.clone_from(&original);
            j.publication = Some(draft.binding());
            // This is the pre-step-3 record shape found on reopening a workspace.
            j.ai_requests.insert(
                "text".into(),
                serde_json::from_value(json!({
                    "key":key,"fingerprint":"original-input","state":"pending"
                }))?,
            );
            Ok(())
        })
        .unwrap();
    let inspect = || {
        f.desktop
            .publication_command(PublicationCommand::PaidStatus {
                job: job.id.clone(),
            })
            .unwrap()
    };
    let resolve = || {
        f.desktop
            .publication_command(PublicationCommand::ResolvePaid {
                job: job.id.clone(),
                target: PaidTarget::TaskText,
                key: key.clone(),
                retry: false,
            })
    };
    let pending = inspect();
    assert_eq!(pending.paid_requests.len(), 1);
    assert_eq!(pending.paid_requests[0].key, key);
    assert!(matches!(
        f.desktop.preview_task_publish(&job.id,&f.scope).unwrap(),
        TaskPublishPreview::Blocked { blocker, .. } if blocker.code == "ai_request_pending"
    ));
    resolve().unwrap();
    assert!(resolve().is_err());
    assert!(inspect().paid_requests.is_empty());
    f.store
        .edit(
            &job.id,
            JobEdit {
                title: Some("人工选定的标题".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let edited = f.store.publication_draft(&draft.id).unwrap();
    let approved = f
        .store
        .review_cleanup(&job.id, &edited.id, edited.revision, &edited.fingerprint)
        .unwrap();
    let before = f.guard(&approved);
    let replacement = f.temp.path().join("replacement.jpg");
    std::fs::write(&replacement, b"synthetic replacement image").unwrap();
    let final_job = f
        .desktop
        .choose_image(&job.id, ImageKind::Cover, || Ok(Some(replacement)))
        .unwrap()
        .unwrap();
    assert_eq!(approved.cleanup_approval, final_job.cleanup_approval);
    assert!(crate::publisher::rules::publish::text_approval_valid(&final_job).unwrap());
    assert_eq!(final_job.source_cover_path, original);
    assert_eq!(std::fs::read(&original).unwrap(), b"synthetic cover");
    let d = f.store.publication_draft(&draft.id).unwrap();
    assert_eq!(d.cover_path.as_ref(), Some(&final_job.cover_path));
    assert_eq!(d.poster_reference.as_ref(), Some(&original));
    let guard = f.guard(&final_job);
    assert_ne!(before.cover_digest, guard.cover_digest);
    assert!(f.desktop.confirm_task_publish(&[before], &f.scope).is_err());
    assert_eq!(
        f.desktop.confirm_task_publish(&[guard], &f.scope).unwrap(),
        1
    );
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    assert_eq!(f.store.get(&job.id).unwrap().youtube_id, "MOCKVIDEO01");
}

#[test]
fn confirmation_rechecks_the_frozen_theater_and_preserves_remote_resume() {
    let f = Fixture::open();
    let job = f.job(Audience::General);
    let before = f.guard(&job);
    f.store
        .update_settings(|settings| {
            settings.channel_theater = Some(ChannelTheater {
                channel_id: CHANNEL.into(),
                theater: Theater::En,
            });
            Ok(())
        })
        .unwrap();
    assert!(
        matches!(f.desktop.preview_task_publish(&job.id,&f.scope).unwrap(),TaskPublishPreview::Blocked{blocker,..} if blocker.code=="channel_theater_required")
    );
    assert!(f.desktop.confirm_task_publish(&[before], &f.scope).is_err());
    f.store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.rights = true;
            j.reviewed = true;
            j.cover_uploaded = true;
            j.stage = Stage::Processing;
            j.state = JobState::Paused;
            Ok(())
        })
        .unwrap();
    assert!(matches!(
        f.desktop.preview_task_publish(&job.id, &f.scope).unwrap(),
        TaskPublishPreview::Ready { .. }
    ));
}

#[test]
fn youtube_confirm_and_resume_start_without_countdown_and_reconcile_saved_baseline() {
    use crate::publisher::automation::{
        AutomationBatch, AutomationCommand, AutomationConfig, AutomationControl, AutomationState,
    };
    let f = Fixture::open_with_membership(|members| Arc::new(CatalogMember(members)));
    let monitors = f.desktop.lock().unwrap().monitors.take();
    if let Some(monitors) = monitors {
        monitors.quiesce().unwrap();
    }
    f.store
        .update_settings(|settings| {
            settings.ai_base_url.clear();
            settings.ai_health = None;
            Ok(())
        })
        .unwrap();
    let mut batch: AutomationBatch = serde_json::from_str::<Value>(include_str!(
        "../../../../../../../contracts/fixtures/automation-pipeline-v3.json"
    ))
    .and_then(|value| serde_json::from_value(value["batch"].clone()))
    .unwrap();
    let target = &mut batch.members[0].target;
    target.account_id = f.google.clone();
    target.channel_id = CHANNEL.into();
    target.target = 10;
    f.desktop
        .automation_command(AutomationCommand::Save {
            config: AutomationConfig {
                channels: vec![target.clone()],
                selection_defaults: None,
            },
        })
        .unwrap();
    let config = f.store.automation_config().unwrap();
    batch.members[0].target = config.channels[0].clone();
    batch.selection_config = Some(config.clone());
    batch.scope = f.scope.clone();
    batch.pipeline.as_mut().unwrap().settings_fingerprint =
        crate::publisher::automation::pipeline_settings(&f.store).unwrap();
    f.store.set_resource_clock(batch.created_at).unwrap();
    f.store.reserve_automation(&batch).unwrap();
    let db = rusqlite::Connection::open(f.store.root().join("workspace.sqlite3")).unwrap();
    db.execute(
        "INSERT INTO automation_baselines VALUES(?1,?2,3)",
        rusqlite::params![CHANNEL, crate::publisher::automation::day(batch.created_at)],
    )
    .unwrap();
    db.execute(
        "INSERT INTO upload_ledger VALUES('test-remote','old-local',?1,NULL,NULL)",
        [CHANNEL],
    )
    .unwrap();
    db.execute(
        "INSERT INTO retained_uploads VALUES('unknown-local','account',?1,'',0,X'00',0)",
        [CHANNEL],
    )
    .unwrap();
    assert!(f.store.settings().unwrap().ai_base_url.is_empty());
    f.desktop.check_ai_channel(None).unwrap();
    assert_eq!(
        f.store.settings().unwrap().ai_base_url,
        "https://managed.example.test/v1"
    );
    f.adapters.hold_batch_channels.store(true, Ordering::SeqCst);
    let running = f
        .desktop
        .automation_command(AutomationCommand::Confirm {
            id: batch.id.clone(),
            revision: batch.revision,
            digest: batch.digest.clone(),
            rights: false,
            reviewed: false,
            baselines: vec![],
        })
        .unwrap()
        .automation
        .batch
        .unwrap();
    assert_eq!(running.state, AutomationState::Running);
    assert_eq!(running.revision, batch.revision + 1);
    assert_eq!(
        f.store.automation_daily(&config.channels).unwrap()[0].external,
        3
    );
    assert_eq!(
        db.query_row(
            "SELECT day FROM upload_ledger WHERE job_id='old-local'",
            [],
            |row| row.get::<_, String>(0)
        )
        .unwrap(),
        "legacy_baseline"
    );
    assert_eq!(
        db.query_row(
            "SELECT baseline_acknowledged FROM retained_uploads WHERE job_id='unknown-local'",
            [],
            |row| row.get::<_, i64>(0)
        )
        .unwrap(),
        1
    );
    f.desktop.pause().unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    f.adapters
        .hold_batch_channels
        .store(false, Ordering::SeqCst);
    let idle_attention = f
        .store
        .mutate_automation(&batch.id, |current| {
            current.state = AutomationState::Attention;
            Ok(())
        })
        .unwrap();
    let manual = f.job(Audience::Kids);
    f.desktop
        .publish_manual_tasks(vec![manual.id.clone()], &f.scope)
        .unwrap();
    wait(|| f.adapters.upload_started.load(Ordering::SeqCst));
    f.desktop.pause().unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    assert_eq!(f.store.get(&manual.id).unwrap().state, JobState::Paused);
    let still_attention = f.store.automation_batch().unwrap().unwrap();
    assert_eq!(still_attention.state, AutomationState::Attention);
    assert_eq!(still_attention.revision, idle_attention.revision);

    let paused = f
        .store
        .mutate_automation(&batch.id, |current| {
            current.state = AutomationState::Paused;
            Ok(())
        })
        .unwrap();
    f.adapters.hold_batch_channels.store(true, Ordering::SeqCst);
    let resumed = f
        .desktop
        .automation_command(AutomationCommand::Control {
            id: paused.id,
            revision: paused.revision,
            action: AutomationControl::Resume,
        })
        .unwrap()
        .automation;
    assert_eq!(resumed.seconds_left, 0);
    let resumed = resumed.batch.unwrap();
    assert_eq!(
        resumed.state,
        AutomationState::Running,
        "{}",
        resumed.message
    );
    f.desktop
        .automation_command(AutomationCommand::Control {
            id: resumed.id,
            revision: resumed.revision,
            action: AutomationControl::Pause,
        })
        .unwrap();
}

#[test]
fn deleting_unpublished_youtube_manual_claim_allows_explicit_restart_and_retains_old_record() {
    let f = Fixture::open();
    let make = || {
        let source: crate::publisher::automation::ResourceSnapshot = serde_json::from_value(json!({
            "id":"AAAAAAAAAAA","url":"https://www.youtube.com/watch?v=AAAAAAAAAAA",
            "title":"合成候选片源","description":"合成剧情","thumbnail":"https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg",
            "published_at":"2026-11-03T00:00:00Z","fetched_at":"2026-11-04T00:00:00Z"
        })).unwrap();
        f.store.add_youtube_resource(
            Job {
                source_url: source.url.clone(),
                source_title: source.title.clone(),
                name: source.title.clone(),
                resource: Some(source),
                material_mode: Some(MaterialMode::AiRegenerate),
                channel_id: CHANNEL.into(),
                google_account_id: f.google.clone(),
                ..Default::default()
            },
            crate::publisher::resource_library::ResourceGenre::LiveAction,
        )
    };
    let first = make().unwrap();
    let preview = f.desktop.deletion_preview(vec![first.id.clone()]).unwrap();
    f.desktop
        .delete_jobs(vec![first.id.clone()], preview.token, false)
        .unwrap();
    assert!(f.store.resource_usage().unwrap().is_empty());
    let historical = f.store.resource_usage_with_history(true).unwrap();
    assert_eq!(historical[0].state, "deleted");
    let second = make().unwrap();
    assert_ne!(second.id, first.id);
    assert_eq!(make().unwrap().id, second.id);
    assert_eq!(f.store.jobs().unwrap().len(), 1);
    f.desktop
        .archive_jobs(vec![second.id.clone()], true)
        .unwrap();
    assert!(f.store.resource_usage().unwrap().is_empty());
    let third = make().unwrap();
    assert_ne!(third.id, second.id);
    let usage = f.store.resource_usage().unwrap();
    assert_eq!(usage[0].job_id.as_deref(), Some(third.id.as_str()));
    assert!(!usage[0].duplicate_source);
    f.store
        .update(&third.id, |job| {
            job.youtube_id = "REMOTE00001".into();
            job.state = JobState::Done;
            Ok(())
        })
        .unwrap();
    let preview = f.desktop.deletion_preview(vec![third.id.clone()]).unwrap();
    f.desktop
        .delete_jobs(vec![third.id], preview.token, false)
        .unwrap();
    assert_eq!(
        f.desktop
            .archive_jobs(vec![second.id], false)
            .unwrap_err()
            .code,
        "archive_locked"
    );
    assert_eq!(make().unwrap_err().code, "source_deleted");
}

#[test]
fn automatic_resume_keeps_approved_text_and_download_and_checks_cover_size() {
    use crate::publisher::execution::youtube_stage_complete;
    let f = Fixture::open();
    let job = f.job(Audience::General);
    let draft = f.attach_draft(&job, false);
    let job = f
        .store
        .update(&job.id, |job| {
            job.state = JobState::Paused;
            job.stage = Stage::Cover;
            job.automation_member = Some(new_id());
            job.material_mode = Some(MaterialMode::AiRegenerate);
            job.cleanup_approval = Some(crate::publisher::publication::cleanup::job_fingerprint(
                job,
            )?);
            Ok(())
        })
        .unwrap();
    let remaining = |job: &Job| -> Vec<Action> {
        [
            Action::Download,
            Action::Text,
            Action::Cover,
            Action::Upload,
        ]
        .into_iter()
        .filter(|step| !youtube_stage_complete(&f.store, job, *step, true).unwrap())
        .collect()
    };
    assert_eq!(remaining(&job), [Action::Upload]);
    for size in [0, 2 * 1024 * 1024 + 1] {
        std::fs::File::create(&job.cover_path)
            .unwrap()
            .set_len(size)
            .unwrap();
        assert_eq!(remaining(&job), [Action::Cover, Action::Upload]);
        assert_eq!(f.store.get(&job.id).unwrap().stage, Stage::Cover);
    }
    f.store
        .mutate_publication(&draft.id, draft.revision, |draft| {
            draft.cleanup.as_mut().unwrap().needs_review = true;
            Ok(())
        })
        .unwrap();
    assert_eq!(
        remaining(&job),
        [Action::Text, Action::Cover, Action::Upload]
    );
    let mut changed = job;
    changed.source_download_mismatch = true;
    assert_eq!(
        remaining(&changed),
        [
            Action::Download,
            Action::Text,
            Action::Cover,
            Action::Upload
        ]
    );
}

#[test]
fn visual_text_downloads_the_source_poster_and_plain_image_receives_the_full_chinese_prompt() {
    use crate::publisher::ai::channels::{BoundAiKey, key_slot};
    use crate::publisher::{AiChannel, AiChannels, AiPreset, AiRole, ImageProtocol};
    const TARGET_CHANNEL: &str = "UC1234567890123456789012";
    for missing in [false, true] {
        let f =
            Fixture::open_for_channel(TARGET_CHANNEL, |members| Arc::new(CatalogMember(members)));
        f.adapters.mixed_materials.store(true, Ordering::SeqCst);
        f.adapters
            .mixed_poster_missing
            .store(missing, Ordering::SeqCst);
        f.adapters.finish_download.store(true, Ordering::SeqCst);
        f.store
            .update_settings(|settings| {
                settings.ai_channels = Some(AiChannels {
                    text: AiChannel {
                        preset: AiPreset::OpenaiCompatible,
                        base_url: "https://models.example.test/v1".into(),
                        model: "writer".into(),
                        vision: Some(true),
                        ..Default::default()
                    },
                    image: AiChannel {
                        preset: AiPreset::OpenaiCompatible,
                        base_url: "https://models.example.test/v1".into(),
                        model: "poster".into(),
                        image_protocol: Some(ImageProtocol::Generations),
                        image_reference: Some(false),
                        ..Default::default()
                    },
                });
                Ok(())
            })
            .unwrap();
        let channels = f.store.settings().unwrap().ai_channels.unwrap();
        for (role, channel) in [
            (AiRole::Text, &channels.text),
            (AiRole::Image, &channels.image),
        ] {
            let key = BoundAiKey::new(channel, "key-for-one".into());
            f.store.set_secret(key_slot(role), Some(&key)).unwrap();
        }
        let source: crate::publisher::automation::ResourceSnapshot = serde_json::from_value(json!({
            "id":"AAAAAAAAAAA","url":"https://www.youtube.com/watch?v=AAAAAAAAAAA",
            "title":"合成候選片源","description":"合成劇情","thumbnail":"https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg",
            "published_at":"2026-11-03T00:00:00Z","fetched_at":"2026-11-04T00:00:00Z"
        })).unwrap();
        let job = f
            .store
            .add_youtube_resource(
                Job {
                    source_url: source.url.clone(),
                    source_title: source.title.clone(),
                    facts: source.description.clone(),
                    resource: Some(source),
                    material_mode: Some(MaterialMode::AiRegenerate),
                    text_policy: Some(ResourceTextPolicy::MaterialModesV1),
                    publication_required: true,
                    channel_id: TARGET_CHANNEL.into(),
                    google_account_id: f.google.clone(),
                    ..Default::default()
                },
                crate::publisher::resource_library::ResourceGenre::LiveAction,
            )
            .unwrap();
        f.desktop.run_job(&job.id, Action::Prepare).unwrap();
        wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
        let job = f.store.get(&job.id).unwrap();
        assert_ne!(
            job.state,
            JobState::Error,
            "{}: {}",
            job.error_code,
            job.message
        );
        let text = f.adapters.mixed_text.lock().unwrap().clone().unwrap();
        let candidate = &text["messages"][1]["content"];
        if missing {
            assert!(candidate.is_string());
        } else {
            assert_eq!(
                candidate[1]["image_url"]["url"],
                "data:image/jpeg;base64,c3ludGhldGljIHNvdXJjZSBwb3N0ZXI="
            );
        }
        let image = f.adapters.mixed_image.lock().unwrap().clone().unwrap();
        let prompt = image["prompt"].as_str().unwrap();
        for text in ["DramaBox", "ReelShort", "TOP-LEFT SAFE ZONE", "舊信藏真相"] {
            assert!(prompt.contains(text), "{text}");
        }
        assert!(!prompt.contains("reference image"));
    }
}

#[test]
fn manual_catalog_admission_appends_to_the_active_queue_and_completes_in_order() {
    use crate::publisher::automation::AutomationCommand;
    let f = Fixture::open_with_membership(|members| Arc::new(CatalogMember(members)));
    f.adapters.complete_upload.store(true, Ordering::SeqCst);
    f.adapters.two_uploads.store(true, Ordering::SeqCst);
    let first = f.job(Audience::Kids);
    f.desktop
        .publish_manual_tasks(vec![first.id.clone()], &f.scope)
        .unwrap();
    wait(|| f.adapters.upload_number.load(Ordering::SeqCst) == 1);
    let create = |scope: &str| {
        f.desktop.automation_command(AutomationCommand::Manual {
            theater: Theater::Zh,
            material_mode: None,
            request: new_id(),
            scope: scope.into(),
            resource: "AAAAAAAAAAA".into(),
            account: f.google.clone(),
            channel: CHANNEL.into(),
            source_mode: None,
        })
    };
    assert!(create("stale-scope").is_err());
    let second = create(&f.scope).unwrap().job_id.unwrap();
    assert_eq!(f.store.get(&second).unwrap().state, JobState::Draft);
    // Use the normal ready-file publishing path to isolate queue scheduling from generation.
    let prepared = f
        .store
        .update(&second, |job| {
            job.title = "第二个合成故事".into();
            job.description = "第二个合成说明".into();
            job.visibility = Visibility::Private;
            job.video_path.clone_from(&first.video_path);
            job.cover_path.clone_from(&first.cover_path);
            Ok(())
        })
        .unwrap();
    f.attach_draft(&prepared, false);
    assert_eq!(
        f.desktop
            .publish_manual_tasks(vec![second.clone()], &f.scope)
            .unwrap(),
        1
    );
    assert_eq!(f.store.get(&first.id).unwrap().state, JobState::Running);
    assert_eq!(f.store.get(&second).unwrap().state, JobState::Queued);
    f.adapters
        .release_first_upload
        .store(true, Ordering::SeqCst);
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let first = f.store.get(&first.id).unwrap();
    let second = f.store.get(&second).unwrap();
    assert_eq!(first.state, JobState::Done, "{}", first.message);
    assert_eq!(second.state, JobState::Done, "{}", second.message);
    assert_eq!(first.youtube_id, "MOCKVIDEO01");
    assert_eq!(second.youtube_id, "MOCKVIDEO02");
}

#[test]
fn managed_runtime_writeback_and_reopen_preserve_frozen_roles_and_legacy_hash() {
    use crate::publisher::automation::{pipeline_settings, pipeline_settings_match};
    let f = Fixture::open();
    let cold = f.store.settings().unwrap();
    assert!(cold.ai_base_url.is_empty());
    let planned = pipeline_settings(&f.store).unwrap();
    let legacy = crate::publisher::compatibility::digest(
        &serde_json::to_vec(&(
            &cold.ai_base_url,
            &cold.text_model,
            &cold.image_model,
            &cold.ffmpeg_path,
            &cold.text_provider,
            &cold.output_dir,
        ))
        .unwrap(),
    );
    f.store
        .update_settings(|s| {
            s.ai_base_url = "https://first-managed.example/v1".into();
            Ok(())
        })
        .unwrap();
    assert!(pipeline_settings_match(&f.store, &legacy).unwrap());
    for _ in 0..2 {
        f.store
            .update_settings(|s| {
                s.ai_base_url.push_str("/refresh");
                s.text_model.push_str("-updated");
                s.image_model.push_str("-updated");
                Ok(())
            })
            .unwrap();
        assert!(pipeline_settings_match(&f.store, &planned).unwrap());
    }
    let reopened = Workspace::open(
        f.store.root(),
        &f.temp.path().join("output"),
        f.store.owner().cloned(),
        Arc::new(Secrets::default()),
        false,
    )
    .unwrap();
    assert!(pipeline_settings_match(&reopened, &planned).unwrap());
    reopened
        .update_settings(|s| {
            s.ai_base_url.clear();
            s.ai_channels = Some(AiChannels {
                text: AiChannel {
                    preset: AiPreset::Deepseek,
                    model: "deepseek-v4-pro".into(),
                    ..Default::default()
                },
                image: AiChannel::default(),
            });
            Ok(())
        })
        .unwrap();
    let mixed = pipeline_settings(&reopened).unwrap();
    assert_ne!(mixed, planned);
    reopened
        .update_settings(|s| {
            s.ai_base_url = "https://new-managed.example/v1".into();
            s.image_model = "new-image".into();
            Ok(())
        })
        .unwrap();
    assert!(pipeline_settings_match(&reopened, &mixed).unwrap());
    reopened
        .update_settings(|s| {
            s.ai_channels.as_mut().unwrap().text.model = "deepseek-v4-flash".into();
            Ok(())
        })
        .unwrap();
    assert!(!pipeline_settings_match(&reopened, &mixed).unwrap());
}

fn screening_fixture(count: usize, target: u16) -> Fixture {
    catalog_fixture(count, target, false)
}

fn catalog_fixture(count: usize, target: u16, reverse_views: bool) -> Fixture {
    use crate::publisher::automation::{AutomationChannel, AutomationCommand, AutomationConfig};
    struct TestSources(CatalogMember, usize, bool);
    impl YouTubeMembership for TestSources {
        fn verify(&self) -> Result<VerifiedYouTubeMember> {
            self.0.verify()
        }

        fn model_connection(&self, origin: &str, member: &str) -> Result<Option<AiConnection>> {
            self.0.model_connection(origin, member)
        }

        fn read_published_catalog(
            &self,
            origin: &str,
            member: &str,
            params: BTreeMap<String, String>,
        ) -> Result<Value> {
            if params["kind"] == "discovery" {
                return Err(Error::business(
                    "resource_discovery_unsupported",
                    "测试目录通过列表接口提供候选。",
                ));
            }
            let page = params
                .get("page")
                .map(|s| s.parse::<usize>().unwrap())
                .unwrap_or(1);
            let reverse = self.2 && params.get("sort").is_some_and(|s| s == "views");
            let video_id = params.get("videoId").cloned();
            let mut reply = self.0.read_published_catalog(origin, member, params)?;
            reply["data"]["items"][0]["publishedAt"] = json!("2026-10-30T04:00:00Z");
            let items = reply["data"]["items"].as_array_mut().unwrap();
            for c in 1..self.1 {
                let mut entry = items[0].clone();
                let id = format!("T{c:010}");
                entry["id"] = json!(id);
                entry["channelId"] = json!(format!("UC{id}{id}"));
                entry["title"] = json!(format!("階梯之上的合成故事{c}"));
                entry["curatedTitle"] = entry["title"].clone();
                entry["url"] = json!(format!("https://www.youtube.com/watch?v={id}"));
                entry["thumbnail"] = json!(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"));
                items.push(entry);
            }
            if let Some(id) = video_id {
                items.retain(|item| item["id"] == id);
            }
            if reverse {
                items.reverse();
            }
            let total = items.len();
            let entries = items
                .iter()
                .skip((page - 1) * 20)
                .take(20)
                .cloned()
                .collect::<Vec<_>>();
            reply["data"]["items"] = json!(entries);
            reply["data"]["page"] = json!(page);
            reply["data"]["total"] = json!(total);
            if total == 0 {
                // A filtered empty videos page has a zero-length visibility lease.
                reply["validUntil"] = reply["serverTime"].clone();
            }
            Ok(reply)
        }
    }

    const TARGET_CHANNEL: &str = "UC1234567890123456789012";
    let f = Fixture::open_for_channel(TARGET_CHANNEL, |members| {
        Arc::new(TestSources(CatalogMember(members), count, reverse_views))
    });
    *f.adapters.mock_upload_channel.lock().unwrap() = Some(TARGET_CHANNEL.into());
    let monitors = f.desktop.lock().unwrap().monitors.take();
    if let Some(monitors) = monitors {
        monitors.quiesce().unwrap();
    }
    f.store
        .update_settings(|settings| {
            settings.ai_base_url.clear();
            settings.ai_health = None;
            Ok(())
        })
        .unwrap();
    f.adapters.mixed_materials.store(true, Ordering::SeqCst);
    f.adapters
        .managed_content_rejected
        .store(true, Ordering::SeqCst);
    f.adapters.finish_download.store(true, Ordering::SeqCst);
    f.desktop
        .automation_command(AutomationCommand::Save {
            config: AutomationConfig {
                channels: vec![AutomationChannel {
                    account_id: f.google.clone(),
                    channel_id: TARGET_CHANNEL.into(),
                    channel_name: "合成频道".into(),
                    account_label: "合成发布账号".into(),
                    target,
                    theater: Theater::Zh,
                    selection_override: Some(crate::publisher::automation::SelectionPolicy {
                        hot_percent: 0,
                        ..Default::default()
                    }),
                    application_id: String::new(),
                    genre: None,
                    visibility: Visibility::Private,
                    audience: Audience::Kids,
                }],
                selection_defaults: None,
            },
        })
        .unwrap();
    f
}

mod screening;

#[test]
fn cold_batch_runs_two_members_and_resumes_after_managed_probe_and_reopen() {
    use crate::publisher::automation::{AutomationCommand, AutomationControl, AutomationState};
    let f = screening_fixture(2, 2);
    let preview = f
        .desktop
        .automation_command(AutomationCommand::Prepare {
            screen_sources: true,
            request: new_id(),
            scope: f.scope.clone(),
            pipeline_version: Some(3),
        })
        .unwrap()
        .automation
        .batch
        .unwrap();
    assert_eq!(preview.members.len(), 2, "{:?}", preview.warnings);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 2);
    assert!(f.store.settings().unwrap().ai_base_url.is_empty());
    assert_eq!(
        f.adapters.managed_generation_posts.load(Ordering::SeqCst),
        0
    );
    f.desktop.check_ai_channel(None).unwrap();
    assert_eq!(
        f.store.settings().unwrap().ai_base_url,
        "https://managed.example.test/v1"
    );
    f.desktop
        .automation_command(AutomationCommand::Confirm {
            id: preview.id.clone(),
            revision: preview.revision,
            digest: preview.digest,
            rights: false,
            reviewed: false,
            baselines: vec![],
        })
        .unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let check_jobs = |desktop: &PublisherDesktop, posts| {
        let snapshot = desktop.snapshot().unwrap();
        let batch = snapshot.automation.unwrap().batch.unwrap();
        assert_eq!(batch.state, AutomationState::Attention, "{}", batch.message);
        assert_eq!(snapshot.jobs.len(), 2);
        for job in snapshot.jobs {
            assert_eq!(
                job.job.error_code, "content_policy_violation",
                "{}",
                job.job.message
            );
        }
        assert_eq!(
            f.adapters.managed_generation_posts.load(Ordering::SeqCst),
            posts
        );
        batch
    };
    let first_pass = check_jobs(&f.desktop, 2);
    assert_eq!(f.adapters.metadata_probes.load(Ordering::SeqCst), 2);
    f.desktop.platform_logout().unwrap();
    f.desktop.youtube_workspace_login().unwrap();
    f.desktop
        .automation_command(AutomationCommand::Control {
            id: first_pass.id.clone(),
            revision: first_pass.revision,
            action: AutomationControl::Resume,
        })
        .unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
    let resumed = check_jobs(&f.desktop, 4);
    assert_eq!(resumed.id, first_pass.id);
    assert_eq!(
        resumed.pipeline.unwrap().settings_fingerprint,
        first_pass.pipeline.unwrap().settings_fingerprint,
    );
}

#[test]
fn english_movie_prefix_presets_round_trip_through_channel_strategy() {
    let f = Fixture::open_for_channel("UC1234567890123456789012", |members| Arc::new(members));
    let save = |revision: u32, prefix: &str| {
        let expected = f.store.automation_config().unwrap();
        let mut config = expected.clone();
        config.channels[0].theater = Theater::En;
        config.channels[0].audience = Audience::General;
        let request = json!({"kind":"save_strategy","scope":f.scope,"expected":expected,
            "config":config,"revision":revision,"profile":{"title_prefix":prefix}});
        f.desktop
            .automation_command(serde_json::from_value(request).unwrap())
    };
    for (revision, prefix) in ["»FULL MOVIE« 💤", "»FULL MOVIE« 🏍", "»FULL MOVIE« 💍"]
        .into_iter()
        .enumerate()
    {
        save(revision as u32, prefix).unwrap();
        let settings = f.store.publication_settings().unwrap();
        let saved = settings.profiles[1].profile.as_ref().unwrap();
        assert_eq!(saved.title_prefix.as_deref(), Some(prefix));
    }
    for invalid in [
        "»FULL MOVIE« 🔥",
        "Movie 💍",
        "中文",
        "1234",
        "abcdefghijklmnop",
    ] {
        assert!(save(3, invalid).is_err(), "{invalid}");
    }
    assert_eq!(
        f.store.publication_settings().unwrap().profiles[1].revision,
        3
    );
}

#[test]
fn recovery_strategy_commit_rolls_back_every_setting_and_rejects_stale_replay() {
    let channel = "UC1234567890123456789012";
    let f = Fixture::open_for_channel(channel, |members| Arc::new(members));
    let db = rusqlite::Connection::open(f.store.root().join("workspace.sqlite3")).unwrap();
    let original = f.store.automation_config().unwrap();
    let mut config = original.clone();
    config.channels[0].theater = Theater::En;
    config.channels[0].audience = Audience::Kids;
    config.channels[0].target = 23;
    let request = json!({"kind":"save_strategy","scope":f.scope,"expected":original,"config":config,
        "revision":0,"profile":{"title_prefix":"[FULL DRAMA]","cover_badge_policy":"FULL"}});
    let save = |value: Value| {
        f.desktop
            .automation_command(serde_json::from_value(value).unwrap())
    };
    let read = || {
        // The asynchronous sign-in health check owns ai_health independently.
        let settings = f.store.settings().unwrap();
        json!([
            {"channel_theater": settings.channel_theater, "channel_audience": settings.channel_audience,
             "selected_google_account": settings.selected_google_account, "google_accounts": settings.google_accounts},
            f.store.automation_config().unwrap(),
            f.store.publication_settings().unwrap()
        ])
    };
    let before = read();
    db.execute_batch("CREATE TRIGGER fail_strategy BEFORE INSERT ON automation_settings BEGIN SELECT RAISE(ABORT, 'failed final write'); END;").unwrap();
    assert!(save(request.clone()).is_err());
    assert_eq!(before, read());
    db.execute_batch("DROP TRIGGER fail_strategy").unwrap();
    let mut stale = request.clone();
    stale["scope"] = json!("expired");
    assert!(save(stale).is_err());
    assert_eq!(before, read());
    let saved = serde_json::to_value(save(request.clone()).unwrap()).unwrap();
    assert_eq!(
        saved["publication_settings"]["profiles"][1]["profile"]["title_prefix"],
        "[FULL DRAMA]"
    );
    let after = read();
    assert_eq!(after[0]["channel_theater"]["theater"], "en");
    assert_eq!(after[0]["channel_audience"]["audience"], "kids");
    assert_eq!(after[1]["channels"][0]["target"], 23);
    assert!(save(request.clone()).is_err());
    let mut stale = request.clone();
    stale["expected"] = after[1].clone();
    assert!(save(stale.clone()).is_err());
    stale["revision"] = json!(1);
    stale["expected"] = before[1].clone();
    assert!(save(stale).is_err());
    assert_eq!(read(), after);

    // A quota-only update must not replace old material settings or bump their revision.
    let mut quota = request;
    quota["revision"] = json!(1);
    quota["expected"] = after[1].clone();
    quota["config"]["channels"][0]["target"] = json!(24);
    db.execute_batch("CREATE TRIGGER preserve_profile BEFORE INSERT ON publication_profiles BEGIN SELECT RAISE(ABORT, 'unexpected profile rewrite'); END;").unwrap();
    save(quota).unwrap();
    let updated = read();
    assert_eq!(updated[1]["channels"][0]["target"], 24);
    assert_eq!(updated[2], after[2]);
}

#[test]
fn recovery_direct_publish_rollback_and_duplicate_cannot_leave_an_unqueued_claim() {
    let f = Fixture::open_with_membership(|members| Arc::new(CatalogMember(members)));
    let db = rusqlite::Connection::open(f.store.root().join("workspace.sqlite3")).unwrap();
    let request = json!({"kind":"direct_publish","theater":"zh","scope":f.scope,"request":new_id(),
        "resource":"AAAAAAAAAAA","account":f.google,"channel":CHANNEL});
    let submit = |input: Value| {
        f.desktop
            .automation_command(serde_json::from_value(input).unwrap())
    };
    let counts = || {
        db.query_row("SELECT (SELECT count(*) FROM jobs),(SELECT count(*) FROM resource_claims),(SELECT count(*) FROM publication_drafts)",[],|r|Ok((r.get::<_,u32>(0)?,r.get::<_,u32>(1)?,r.get::<_,u32>(2)?))).unwrap()
    };
    let mut stale = request.clone();
    stale["scope"] = json!("expired");
    assert!(submit(stale).is_err());
    db.execute_batch("CREATE TRIGGER fail_queue BEFORE UPDATE ON jobs WHEN json_extract(NEW.body,'$.state')='queued' BEGIN SELECT RAISE(ABORT, 'failed admission'); END;").unwrap();
    assert!(submit(request.clone()).is_err());
    assert_eq!(counts(), (0, 0, 0));
    db.execute_batch("DROP TRIGGER fail_queue").unwrap();
    let id = submit(request.clone()).unwrap().job_id.unwrap();
    let job = f.store.get(&id).unwrap();
    assert!(
        job.history
            .iter()
            .any(|entry| entry.state == JobState::Queued)
    );
    assert_eq!(job.action, Some(Action::ResourcePublish));
    assert!(job.publication.is_some());
    let nonce = job.publish_enqueue_nonce.unwrap();
    assert!(submit(request).is_err());
    assert_eq!(
        f.store.get(&id).unwrap().publish_enqueue_nonce.as_ref(),
        Some(&nonce)
    );
    assert_eq!(counts().0, 1);
    assert_eq!(counts().1, 1);
    f.desktop.pause().unwrap();
    wait(|| !f.desktop.snapshot().unwrap().background_work.tasks);
}
