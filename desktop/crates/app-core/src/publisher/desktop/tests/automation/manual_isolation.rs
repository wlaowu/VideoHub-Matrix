use super::*;
use crate::publisher::publication::PaidTarget;

fn readonly<T>(outcome: Result<T>) {
    assert_eq!(
        outcome.err().expect("manual mutation was accepted").code,
        "automation_job_readonly"
    );
}

fn guard(job: &Job) -> TaskPublishGuard {
    TaskPublishGuard {
        job_id: job.id.clone(),
        google_account_id: job.google_account_id.clone(),
        channel_id: job.channel_id.clone(),
        audience: Audience::General,
        visibility: Visibility::Private,
        draft_id: None,
        draft_revision: None,
        text_digest: String::new(),
        cover_digest: String::new(),
        state_digest: String::new(),
    }
}

#[test]
fn workbench_mutations_are_isolated_in_all_seven_batch_states() {
    let (_temp, desktop, media, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let manual = store.add(Job::default()).unwrap();
    let ids = vec![manual.id.clone(), job.id.clone()];
    let member = &plan.members[0].id;
    let job = store
        .update(&job.id, |j| {
            j.state = JobState::Error;
            Ok(())
        })
        .unwrap();
    let id = || job.id.clone();
    let calls_before = media.calls.lock().unwrap().len();
    for state in [
        AutomationState::Preview,
        AutomationState::Countdown,
        AutomationState::Running,
        AutomationState::Paused,
        AutomationState::Attention,
        AutomationState::Completed,
        AutomationState::Ended,
    ] {
        let terminal = matches!(state, AutomationState::Completed | AutomationState::Ended);
        let paid_stable = matches!(
            state,
            AutomationState::Paused | AutomationState::Attention | AutomationState::Ended
        );
        let current = store
            .mutate_automation(&plan.id, |b| {
                b.state = state;
                b.members[0].state = MemberState::Attention;
                Ok(())
            })
            .unwrap();
        readonly(desktop.save_job(&job.id, JobEdit::default()));
        readonly(desktop.run_job_scoped(&job.id, Action::ResourcePublish, Some(&scope)));
        for action in [
            BatchAction::Prepare,
            BatchAction::Upload,
            BatchAction::Resume,
        ] {
            readonly(desktop.run_batch(ids.clone(), action));
        }
        for kind in [ImageKind::Cover, ImageKind::Reference] {
            readonly(desktop.choose_image(&job.id, kind, || panic!("opened image picker")));
        }
        readonly(desktop.reselect_video(&job.id, || panic!("opened video picker")));
        assert!(
            matches!(desktop.preview_task_publish(&job.id, &scope).unwrap(),
            TaskPublishPreview::Blocked { blocker, .. } if blocker.code == "automation_job_readonly")
        );
        assert!(
            desktop
                .confirm_task_publish(&[guard(&job)], &scope)
                .is_err()
        );
        readonly(
            store.confirm_task_publish(&[guard(&job)], &scope, || panic!("authorized upload")),
        );
        use PublicationCommand::*;
        for command in [
            ResolvePaid {
                job: id(),
                target: PaidTarget::TaskCover,
                key: "irrelevant".into(),
                retry: true,
            },
            PublishCleaned {
                job: id(),
                fingerprint: String::new(),
                visibility: Visibility::Private,
                audience: Audience::General,
                rights: true,
            },
            UseOriginal { job: id() },
            UseVideoFrame { job: id() },
            UseCoverAsReference { job: id() },
            ReviewCleanup {
                job: id(),
                draft: String::new(),
                revision: 0,
                fingerprint: String::new(),
            },
            Convert {
                job: id(),
                fingerprint: String::new(),
            },
            Apply {
                job: id(),
                regenerate: true,
            },
            ApplyKeywords {
                job: id(),
                regenerate: true,
                fingerprint: String::new(),
            },
        ] {
            readonly(desktop.publication_command(command));
        }
        desktop
            .publication_command(PaidStatus { job: id() })
            .unwrap();
        assert_eq!(
            store
                .require_batch_paid_job(&plan.id, current.revision, member, &job.id)
                .is_ok(),
            paid_stable
        );
        assert!(
            store
                .require_batch_paid_job(&plan.id, current.revision - 1, member, &job.id)
                .is_err()
        );
        assert!(
            store
                .require_batch_paid_job(&plan.id, current.revision, "another-member", &job.id)
                .is_err()
        );
        if terminal {
            desktop.archive_jobs(vec![id()], true).unwrap();
            assert!(
                store
                    .require_batch_paid_job(&plan.id, current.revision, member, &job.id)
                    .is_err()
            );
            if current.state == AutomationState::Ended {
                assert!(
                    store
                        .retry_automation_members(
                            &plan.id,
                            current.revision,
                            std::slice::from_ref(member),
                            &scope
                        )
                        .is_err()
                );
            }
            desktop.archive_jobs(vec![id()], false).unwrap();
            desktop.deletion_preview(vec![id()]).unwrap();
        } else {
            assert!(desktop.archive_jobs(ids.clone(), true).is_err());
            assert!(desktop.deletion_preview(vec![id()]).is_err());
            assert!(
                desktop
                    .retained_upload_deletion_preview(vec![id()])
                    .is_err()
            );
            assert!(
                desktop
                    .delete_jobs(vec![id()], String::new(), false)
                    .is_err()
            );
            assert!(
                desktop
                    .delete_jobs_retaining_upload(vec![id()], String::new())
                    .is_err()
            );
        }
        assert!(!store.get(&manual.id).unwrap().archived);
        assert_eq!(store.get(&job.id).unwrap().state, JobState::Error);
        assert_eq!(media.calls.lock().unwrap().len(), calls_before);
    }
    let retrying = store
        .mutate_automation(&plan.id, |b| {
            b.manual_retry = Some(AutomationRetry {
                members: vec![member.clone()],
                return_state: AutomationState::Ended,
            });
            Ok(())
        })
        .unwrap();
    assert!(desktop.archive_jobs(vec![id()], true).is_err());
    assert!(desktop.deletion_preview(vec![id()]).is_err());
    assert!(
        store
            .require_batch_paid_job(&plan.id, retrying.revision, member, &job.id)
            .is_err()
    );
    store
        .mutate_automation(&plan.id, |b| {
            b.manual_retry = None;
            Ok(())
        })
        .unwrap();
    store
        .set_secret(
            &format!("upload_{}", job.id),
            Some(&UploadSession {
                creating: true,
                ..Default::default()
            }),
        )
        .unwrap();
    assert!(desktop.archive_jobs(vec![id()], true).is_err());
    assert!(desktop.deletion_preview(vec![id()]).is_err());
    desktop
        .retained_upload_deletion_preview(vec![id()])
        .unwrap();
    store
        .set_secret::<UploadSession>(&format!("upload_{}", job.id), None)
        .unwrap();
    let preview = desktop.deletion_preview(vec![id()]).unwrap();
    assert_eq!(
        desktop
            .delete_jobs(vec![id()], preview.token, false)
            .unwrap()
            .deleted,
        1
    );
    assert!(store.get(&manual.id).is_ok());
}

#[test]
fn legacy_and_replaced_jobs_stay_owned_but_only_current_members_can_resolve_paid() {
    let (_temp, desktop, _, scope) = fixture();
    let (store, plan, job) = audit_seed_paused_member(&desktop, &scope);
    let member = &plan.members[0].id;
    store
        .update(&job.id, |j| {
            j.automation_member = None;
            j.state = JobState::Error;
            Ok(())
        })
        .unwrap();
    let current = store
        .mutate_automation(&plan.id, |b| {
            b.state = AutomationState::Attention;
            b.members[0].state = MemberState::Attention;
            Ok(())
        })
        .unwrap();
    readonly(store.require_manual_job(&job.id));
    store
        .require_batch_paid_job(&plan.id, current.revision, member, &job.id)
        .unwrap();
    let replaced = store
        .mutate_automation(&plan.id, |b| {
            let slot = &mut b.members[0];
            let old_job = slot.job_id.take();
            b.pipeline = Some(AutomationPipeline {
                version: 3,
                settings_fingerprint: String::new(),
                replacements: vec![],
                attempts: vec![AutomationAttempt {
                    slot: slot.id.clone(),
                    resource: slot.resource.id.clone(),
                    job: old_job,
                    code: "source_unavailable".into(),
                    message: String::new(),
                }],
                retries: Default::default(),
                retry_not_before: Default::default(),
                check_seconds: Default::default(),
            });
            Ok(())
        })
        .unwrap();
    readonly(store.require_manual_job(&job.id));
    assert!(
        store
            .require_batch_paid_job(&plan.id, replaced.revision, member, &job.id)
            .is_err()
    );
    assert!(desktop.archive_jobs(vec![job.id.clone()], true).is_err());
    // A second connection has no TEMP triggers installed. Only its committed changes count.
    let mut foreign = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
    {
        let tx = foreign.transaction().unwrap();
        tx.execute("DELETE FROM automation_batches WHERE id=?1", [&plan.id])
            .unwrap();
        tx.rollback().unwrap();
    }
    readonly(store.require_manual_job(&job.id));
    foreign
        .execute("DELETE FROM automation_batches WHERE id=?1", [&plan.id])
        .unwrap();
    store.require_manual_job(&job.id).unwrap();
    let orphan = store
        .add(Job {
            automation_member: Some(new_id()),
            ..Default::default()
        })
        .unwrap();
    readonly(store.require_manual_job(&orphan.id));
    assert!(desktop.deletion_preview(vec![orphan.id]).is_err());
    let ordinary = store.add(Job::default()).unwrap();
    store.require_manual_job(&ordinary.id).unwrap();
}
