use super::*;

#[test]
fn continue_after_busy_reuses_completed_assets_and_reports_the_actual_upload_rejection() {
    let (_temp, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let folder = store.folder(&job.id).unwrap();
    let video = folder.join("video.mp4");
    let cover = folder.join("cover.jpg");
    std::fs::write(&video, b"synthetic-video").unwrap();
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let request =
        crate::publisher::ai::generation_key(&store, &job.id, "cover", "synthetic-cover-input", 2)
            .unwrap();
    let failed = store
        .update(&job.id, |job| {
            job.video_path = video.to_string_lossy().into();
            job.cover_path = cover.to_string_lossy().into();
            job.state = JobState::Error;
            job.stage = Stage::Cover;
            job.action = Some(Action::ResourcePublish);
            // The cover was already received and installed; only the upload remains.
            job.ai_requests.get_mut("cover").unwrap().state =
                crate::publisher::RequestState::Complete;
            job.ai_requests.get_mut("cover").unwrap().state = RequestState::Complete;
            job.error_code = "AI_GATEWAY_BUSY".into();
            job.message = "AI服务繁忙，原请求保留。".into();
            Ok(())
        })
        .unwrap();
    let paused = store
        .mutate_automation(&plan.id, |batch| {
            batch.state = AutomationState::Paused;
            batch.members[0].state = MemberState::Attention;
            batch.members[0].job_fingerprint = Some(job_fingerprint(&failed)?);
            Ok(())
        })
        .unwrap();
    *pipeline.upload_failure.lock().unwrap() = Some("uploadLimitExceeded");
    assert_eq!(
        desktop
            .run_job(&job.id, Action::ResourcePublish)
            .unwrap_err()
            .code,
        "automation_job_readonly"
    );
    desktop
        .automation_command(AutomationCommand::Retry {
            id: paused.id,
            revision: paused.revision,
            members: vec![plan.members[0].id.clone()],
        })
        .unwrap();
    wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    let current = store.get(&job.id).unwrap();
    assert_eq!(current.error_code, "uploadLimitExceeded");
    assert_eq!(current.stage, Stage::Creating);
    assert_eq!(current.ai_requests["cover"].key, request);
    assert!(Path::new(&current.video_path).is_file());
    assert!(Path::new(&current.cover_path).is_file());
    assert!(current.youtube_id.is_empty());
    assert!(desktop.snapshot().unwrap().execution_error.is_none());
    let calls = pipeline.calls.lock().unwrap();
    assert!(!calls.contains(&"download") && !calls.contains(&"poster"));
}

#[test]
fn selected_retry_returns_to_original_paused_or_ended_state_without_new_task() {
    for ended in [false, true] {
        let (_temp, desktop, pipeline, scope) = fixture();
        let planned = prepare(&desktop, &scope);
        let store = desktop.lock().unwrap().workspace.clone().unwrap();
        store
            .confirm_automation(
                &planned.id,
                planned.revision,
                &planned.digest,
                true,
                true,
                &[DailyBaseline {
                    channel_id: "UC-one".into(),
                    count: 0,
                    acknowledge_unknown: true,
                }],
            )
            .unwrap();
        store
            .mutate_automation(&planned.id, |batch| {
                batch.state = AutomationState::Running;
                Ok(())
            })
            .unwrap();
        let job = store
            .automation_job(&planned.id, &planned.members[0].id)
            .unwrap();
        let folder = store.folder(&job.id).unwrap();
        let video = folder.join("video.mp4");
        std::fs::write(&video, b"synthetic-video").unwrap();
        let cover = folder.join("cover.jpg");
        std::fs::write(&cover, b"synthetic-cover").unwrap();
        let job = store
            .update(&job.id, |job| {
                job.state = JobState::Error;
                job.stage = Stage::Uploading;
                job.video_path = video.to_string_lossy().into();
                job.cover_path = cover.to_string_lossy().into();
                Ok(())
            })
            .unwrap();
        store
            .set_secret(
                &format!("upload_{}", job.id),
                Some(&UploadSession {
                    url: "https://www.googleapis.com/upload/original-session".into(),
                    google_account_id: Some(job.google_account_id.clone()),
                    channel_id: Some(job.channel_id.clone()),
                    ..Default::default()
                }),
            )
            .unwrap();
        let current = store
            .mutate_automation(&planned.id, |batch| {
                batch.state = AutomationState::Paused;
                batch.members[0].state = if ended {
                    MemberState::Pending
                } else {
                    MemberState::Attention
                };
                batch.members[0].job_fingerprint =
                    Some(crate::publisher::automation::job_fingerprint(&job)?);
                let mut waiting = batch.members[0].clone();
                waiting.id = new_id();
                waiting.job_id = None;
                waiting.state = MemberState::Pending;
                waiting.resource.id = "BBBBBBBBBBB".into();
                waiting.job_fingerprint = None;
                batch.members.push(waiting);
                Ok(())
            })
            .unwrap();
        let current = if ended {
            store.end_automation(&current.id).unwrap();
            store.automation_batch().unwrap().unwrap()
        } else {
            current
        };
        desktop
            .automation_command(AutomationCommand::Retry {
                id: current.id,
                revision: current.revision,
                members: vec![planned.members[0].id.clone()],
            })
            .unwrap();
        wait(|| !desktop.snapshot().unwrap().background_work.tasks);
        let result = desktop.snapshot().unwrap();
        assert_eq!(result.jobs.len(), 1);
        assert_eq!(result.jobs[0].job.id, job.id);
        assert_eq!(
            result.jobs[0].job.state,
            JobState::Done,
            "{}",
            result.jobs[0].job.message
        );
        let batch = result.automation.unwrap().batch.unwrap();
        assert_eq!(
            batch.state,
            if ended {
                AutomationState::Ended
            } else {
                AutomationState::Paused
            }
        );
        assert_eq!(batch.members[0].state, MemberState::Done);
        assert_eq!(
            batch.members[1].state,
            if ended {
                MemberState::Released
            } else {
                MemberState::Pending
            }
        );
        assert!(batch.members[1].job_id.is_none());
        assert!(batch.manual_retry.is_none());
        let calls = pipeline.calls.lock().unwrap();
        assert!(!calls.contains(&"download"));
        assert!(!calls.contains(&"poster"));
        assert!(!calls.contains(&"create"));
        assert_eq!(calls.iter().filter(|call| **call == "chunk").count(), 1);
    }
}

#[derive(Clone, Copy)]
enum StudioDecision {
    BindPrivate,
    CompletedSession,
    ExpiredSession,
    MissingVideo,
}

#[test]
fn studio_bound_video_finishes_via_original_batch_resume_or_ended_retry_without_new_upload() {
    finish_studio_decision(StudioDecision::BindPrivate, AutomationState::Paused);
    finish_studio_decision(StudioDecision::BindPrivate, AutomationState::Attention);
    finish_studio_decision(StudioDecision::BindPrivate, AutomationState::Ended);
    finish_studio_decision(StudioDecision::CompletedSession, AutomationState::Ended);
}

#[test]
fn studio_expired_session_finishes_only_after_explicit_original_batch_retry() {
    finish_studio_decision(StudioDecision::ExpiredSession, AutomationState::Attention);
}

#[test]
fn studio_missing_video_finishes_only_after_explicit_original_batch_retry() {
    finish_studio_decision(StudioDecision::MissingVideo, AutomationState::Paused);
    finish_studio_decision(StudioDecision::MissingVideo, AutomationState::Ended);
}

fn finish_studio_decision(decision: StudioDecision, state: AutomationState) {
    use crate::publisher::automation::UploadRecovery;
    let (_dir, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let folder = store.folder(&job.id).unwrap();
    let video = folder.join("video.mp4");
    let cover = folder.join("cover.jpg");
    std::fs::write(&video, b"synthetic-video").unwrap();
    std::fs::write(&cover, b"synthetic-cover").unwrap();
    let bound = matches!(
        decision,
        StudioDecision::BindPrivate | StudioDecision::CompletedSession
    );
    let missing = matches!(decision, StudioDecision::MissingVideo);
    let job = store
        .update(&job.id, |j| {
            j.video_path = video.to_string_lossy().into();
            j.cover_path = cover.to_string_lossy().into();
            j.state = JobState::Error;
            j.stage = if missing {
                Stage::Uploaded
            } else {
                Stage::Uploading
            };
            j.reviewed = true;
            if missing {
                j.youtube_id = "GONEVIDEO01".into();
            }
            Ok(())
        })
        .unwrap();
    if missing {
        // Yesterday's upload stays in the ledger; today's slot is available for the replacement.
        store.set_resource_clock(plan.created_at - 86400.0).unwrap();
        store.record_uploaded(&job).unwrap();
        store.set_resource_clock(plan.created_at).unwrap();
    } else {
        let endpoint = match decision {
            StudioDecision::CompletedSession => "original-session",
            StudioDecision::ExpiredSession => "expired-session",
            _ => "",
        };
        let checkpoint = UploadSession {
            creating: endpoint.is_empty(),
            url: if endpoint.is_empty() {
                String::new()
            } else {
                format!("https://www.googleapis.com/upload/{endpoint}")
            },
            google_account_id: Some(job.google_account_id.clone()),
            channel_id: Some(job.channel_id.clone()),
            ..Default::default()
        };
        store
            .set_secret(&format!("upload_{}", job.id), Some(&checkpoint))
            .unwrap();
    }
    let before = store
        .mutate_automation(&plan.id, |b| {
            b.state = state.clone();
            b.members[0].state = MemberState::Attention;
            b.members[0].job_fingerprint = Some(job_fingerprint(&job)?);
            Ok(())
        })
        .unwrap();
    if matches!(decision, StudioDecision::BindPrivate) {
        let result = desktop.inspect_recovery(&job.id, "REMOTE00001").unwrap();
        assert_eq!(
            desktop.bind_recovery(&job.id, &result.ticket).unwrap(),
            "REMOTE00001"
        );
    } else {
        pipeline.completed_session.store(
            matches!(decision, StudioDecision::CompletedSession),
            Ordering::SeqCst,
        );
        desktop.reset_upload(&job.id, &job.title, true).unwrap();
    }
    let mut current = store.automation_batch().unwrap().unwrap();
    let recovered = store.get(&job.id).unwrap();
    assert_eq!(current.id, before.id);
    assert_eq!(current.revision, before.revision + 1);
    assert_eq!(
        current.members[0].job_fingerprint,
        Some(job_fingerprint(&recovered).unwrap())
    );
    assert_eq!(
        current.members[0].upload_recovery,
        Some(if bound {
            UploadRecovery::BoundVideo
        } else {
            UploadRecovery::RequiresApproval
        })
    );
    assert_eq!(recovered.reviewed, bound);
    if bound {
        std::fs::remove_file(&video).unwrap();
    } else {
        assert!(!store.upload_locked(&recovered).unwrap());
        assert!(recovered.youtube_id.is_empty());
    }
    if state != AutomationState::Ended {
        audit_resume_and_wait(&desktop, &current);
        current = store.automation_batch().unwrap().unwrap();
        if !bound {
            assert_eq!(current.members[0].state, MemberState::Attention);
            assert_eq!(
                current.members[0].upload_recovery,
                Some(UploadRecovery::RequiresApproval)
            );
            assert!(!store.get(&job.id).unwrap().reviewed);
            assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
        }
    }
    if !bound {
        // A rejected multi-selection must roll back the first member's reapproval too.
        assert!(
            desktop
                .automation_command(AutomationCommand::Retry {
                    id: current.id.clone(),
                    revision: current.revision,
                    members: vec![current.members[0].id.clone(), "foreign-member".into()],
                })
                .is_err()
        );
        assert!(!store.get(&job.id).unwrap().reviewed);
        let unchanged = store.automation_batch().unwrap().unwrap();
        assert_eq!(unchanged.revision, current.revision);
        assert_eq!(
            unchanged.members[0].upload_recovery,
            Some(UploadRecovery::RequiresApproval)
        );
    }
    if !bound || state == AutomationState::Ended {
        desktop
            .automation_command(AutomationCommand::Retry {
                id: current.id.clone(),
                revision: current.revision,
                members: vec![current.members[0].id.clone()],
            })
            .unwrap();
        wait(|| !desktop.snapshot().unwrap().background_work.tasks);
    }
    let completed = store.get(&job.id).unwrap();
    assert_eq!(completed.state, JobState::Done, "{}", completed.message);
    assert_eq!(completed.youtube_id, "REMOTE00001");
    let batch = store.automation_batch().unwrap().unwrap();
    assert_eq!(batch.members[0].state, MemberState::Done);
    if state == AutomationState::Ended {
        assert_eq!(batch.state, AutomationState::Ended);
    }
    assert_eq!(completed.actual_visibility, Some(job.visibility));
    assert!(batch.members[0].upload_recovery.is_none());
    assert_eq!(batch.members[0].job_id.as_deref(), Some(job.id.as_str()));
    assert_eq!(store.jobs().unwrap().len(), 1);
    let calls = pipeline.calls.lock().unwrap();
    let recovery_op = match decision {
        StudioDecision::BindPrivate => "inspect_private",
        StudioDecision::CompletedSession => "status",
        StudioDecision::ExpiredSession => "expired_session",
        StudioDecision::MissingVideo => "missing_video",
    };
    assert_eq!(
        calls.iter().filter(|&&name| name == recovery_op).count(),
        if matches!(decision, StudioDecision::BindPrivate) {
            2
        } else {
            1
        }
    );
    assert_eq!(
        calls.iter().filter(|&&name| name == "create").count(),
        usize::from(!bound)
    );
    assert_eq!(
        calls.iter().filter(|&&name| name == "chunk").count(),
        usize::from(!bound)
    );
    for step in ["thumbnail", "publish", "visibility"] {
        assert!(calls.contains(&step), "{calls:?}");
    }
    assert!(!calls.contains(&"download") && !calls.contains(&"poster"));
}

#[test]
fn whole_batch_resume_retains_unknown_creation_for_studio_without_dispatching_it() {
    let (_dir, desktop, pipeline, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&UploadSession {
                creating: true,
                ..Default::default()
            }),
        )
        .unwrap();
    let paused = store
        .mutate_automation(&plan.id, |b| {
            b.state = AutomationState::Paused;
            // Even a stale pending marker in an old workspace cannot enqueue this job.
            b.members[0].state = MemberState::Pending;
            Ok(())
        })
        .unwrap();
    audit_resume_and_wait(&desktop, &paused);
    let current = store.automation_batch().unwrap().unwrap();
    assert_eq!(current.members[0].state, MemberState::Attention);
    assert!(current.members[0].message.contains("Studio"));
    assert!(
        store
            .secret::<UploadSession>(&format!("upload_{}", job.id))
            .unwrap()
            .unwrap()
            .creating
    );
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
}

#[test]
fn resume_rechecks_publication_work_after_clock_io_and_end_observes_the_same_exclusion() {
    let (_dir, desktop, pipeline, scope) = fixture();
    let (store, plan, _) = audit_seed_paused_member(&desktop, &scope);
    let paused = store
        .mutate_automation(&plan.id, |b| {
            b.state = AutomationState::Paused;
            b.members[0].state = MemberState::Attention;
            Ok(())
        })
        .unwrap();
    let execution = desktop.execution(&desktop.lock().unwrap()).unwrap().clone();
    let control = |action| AutomationCommand::Control {
        id: paused.id.clone(),
        revision: paused.revision,
        action,
    };
    let (started, waiting) = std::sync::mpsc::channel();
    let (release, resume) = std::sync::mpsc::channel();
    *pipeline.hold_next_catalog.lock().unwrap() = Some(CatalogPause {
        started,
        release: resume,
    });
    std::thread::scope(|threads| {
        let pending =
            threads.spawn(|| desktop.automation_command(control(AutomationControl::Resume)));
        waiting.recv_timeout(Duration::from_secs(10)).unwrap();
        execution
            .with_publication_work(|| {
                release.send(()).unwrap();
                assert!(pending.join().unwrap().is_err());
                assert!(
                    desktop
                        .automation_command(control(AutomationControl::End))
                        .is_err()
                );
                let current = store.automation_batch()?.unwrap();
                assert_eq!(current.state, AutomationState::Paused);
                assert_eq!(current.revision, paused.revision);
                Ok(())
            })
            .unwrap();
    });
    desktop
        .automation_command(control(AutomationControl::End))
        .unwrap();
    assert_eq!(
        store.automation_batch().unwrap().unwrap().state,
        AutomationState::Ended
    );
    assert!(!pipeline.calls.lock().unwrap().contains(&"create"));
}
