use super::*;
use crate::publisher::automation::{AutomationBatch, AutomationState, MemberState, UploadRecovery};

fn batch_fixture(store: &Workspace, job: &Job, state: AutomationState) -> AutomationBatch {
    let batch:AutomationBatch=serde_json::from_value(json!({
        "id":new_id(),"revision":1,"digest":"original","state":state,"created_at":0.0,
        "expires_at":10.0,"algorithm":1,"seed":"seed","scope":"scope","blocked_accounts":[],
        "message":"","requested":1,"members":[{"id":"member","target":{"account_id":job.google_account_id,
        "channel_id":job.channel_id,"target":10,"visibility":job.visibility,"audience":job.audience},
        "resource":{"id":"ZYXWVUTSRQP","title":"source","url":"https://youtu.be/ZYXWVUTSRQP",
        "thumbnail":"","description":"","published_at":"","fetched_at":""},"lane":"hot","reason":"",
        "job_id":job.id,"state":"attention","message":"","cursor_advanced":true,
        "job_fingerprint":crate::publisher::automation::job_fingerprint(job).unwrap()}]
    })).unwrap();
    store.reserve_automation(&batch).unwrap();
    batch
}

#[test]
fn bind_and_completed_probe_resume_only_the_remaining_remote_steps_in_original_batch() {
    for (index, state) in [
        AutomationState::Paused,
        AutomationState::Attention,
        AutomationState::Ended,
    ]
    .into_iter()
    .enumerate()
    {
        let (_dir, store, gateway, google, job, _) = fixture();
        store
            .update_settings(|settings| {
                settings.selected_channel.clone_from(&job.channel_id);
                settings
                    .selected_google_account
                    .clone_from(&job.google_account_id);
                Ok(())
            })
            .unwrap();
        let batch = batch_fixture(&store, &job, state.clone());
        saved(
            &store,
            &job,
            UploadSession {
                url: "https://www.googleapis.com/upload/fixture".into(),
                ..Default::default()
            },
        );
        if index == 0 {
            gateway.channels();
            gateway.push("status", reply(201, json!({"id":"ABCDEFGHIJK"})));
            google.reset_upload(&job.id, &job.title, true).unwrap();
        } else {
            gateway.channels();
            gateway.push("recovery", recovery(&job.title, "private"));
            let ticket = google.inspect_recovery(&job.id, "ABCDEFGHIJK").unwrap();
            gateway.channels();
            gateway.push("recovery", recovery(&job.title, "private"));
            google.bind_recovery(&job.id, &ticket.ticket).unwrap();
        }
        let updated = store.automation_batch().unwrap().unwrap();
        assert_eq!(updated.revision, batch.revision + 1);
        assert_eq!(updated.state, state);
        assert_eq!(
            updated.members[0].upload_recovery,
            Some(UploadRecovery::BoundVideo)
        );
        assert_eq!(updated.members[0].state, MemberState::Attention);
        std::fs::remove_file(&job.video_path).unwrap();
        let original = store.get(&job.id).unwrap();
        std::fs::remove_file(&original.cover_path).unwrap();
        let replacement = store
            .folder(&job.id)
            .unwrap()
            .join("cover-for-original-video.jpg");
        std::fs::write(&replacement, b"replacement for original remote video").unwrap();
        store.replace_remote_cover(&original, &replacement).unwrap();
        let updated = store.automation_batch().unwrap().unwrap();
        let selection = vec![updated.members[0].id.clone()];
        store
            .retry_automation_members(&batch.id, updated.revision, &selection, "scope")
            .unwrap();
        let resumed = store.automation_job(&batch.id, &selection[0]).unwrap();
        assert_eq!(resumed.action, Some(Action::Upload));
        crate::publisher::validate_publish(&resumed).unwrap();
        gateway.channels();
        gateway.push("processing", processing("succeeded"));
        gateway.push("thumbnail", reply(200, json!({})));
        gateway.channels();
        gateway.push("publish", reply(200, json!({})));
        gateway.push(
            "visibility",
            reply(
                200,
                json!({"items":[{"status":{"privacyStatus":"public"}}]}),
            ),
        );
        google.upload(&resumed.id, &AtomicBool::new(false)).unwrap();
        assert_eq!(
            store.get(&job.id).unwrap().actual_visibility,
            Some(Visibility::Public)
        );
        assert!(
            !gateway
                .calls
                .lock()
                .unwrap()
                .iter()
                .any(|(name, _)| matches!(*name, "create" | "chunk"))
        );
        gateway.done();
    }
}

#[test]
fn original_batch_reset_and_missing_release_require_explicit_approval_and_refresh_fingerprint() {
    for (state, known) in [
        (AutomationState::Paused, false),
        (AutomationState::Attention, true),
        (AutomationState::Ended, true),
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        let batch = batch_fixture(&store, &job, state.clone());
        saved(
            &store,
            &job,
            UploadSession {
                creating: true,
                ..Default::default()
            },
        );
        if known {
            store
                .update(&job.id, |j| {
                    j.youtube_id = "ABCDEFGHIJK".into();
                    Ok(())
                })
                .unwrap();
            gateway.channels();
            gateway.push("processing", reply(200, json!({"items":[]})));
        } else {
            gateway.channels();
        }
        google.reset_upload(&job.id, &job.title, true).unwrap();
        let updated = store.automation_batch().unwrap().unwrap();
        let member = &updated.members[0];
        let reset = store.get(&job.id).unwrap();
        assert!(!store.upload_locked(&reset).unwrap());
        assert!(!reset.reviewed);
        assert!(reset.youtube_id.is_empty());
        assert_eq!(updated.state, state);
        assert_eq!(
            member.upload_recovery,
            Some(UploadRecovery::RequiresApproval)
        );
        assert_eq!(
            member.job_fingerprint,
            Some(crate::publisher::automation::job_fingerprint(&reset).unwrap())
        );
        assert!(
            store
                .automation_member_blocker(member, &reset, false)
                .unwrap()
                .is_some()
        );
        store
            .retry_automation_members(
                &batch.id,
                updated.revision,
                std::slice::from_ref(&member.id),
                "scope",
            )
            .unwrap();
        let approved = store.get(&job.id).unwrap();
        assert!(approved.reviewed);
        let updated = store.automation_batch().unwrap().unwrap();
        assert!(updated.members[0].upload_recovery.is_none());
        assert_eq!(
            updated.members[0].job_fingerprint,
            Some(crate::publisher::automation::job_fingerprint(&approved).unwrap())
        );
        gateway.done();
    }
}

#[test]
fn lookup_does_not_commit_if_batch_job_or_checkpoint_changes_during_google_io() {
    for operation in ["inspect", "bind", "probe", "reset", "release"] {
        let (_dir, store, gateway, google, job, _) = fixture();
        let batch = batch_fixture(&store, &job, AutomationState::Paused);
        saved(
            &store,
            &job,
            UploadSession {
                url: "https://www.googleapis.com/upload/test".into(),
                ..Default::default()
            },
        );
        let ticket = if operation == "bind" {
            gateway.channels();
            gateway.push("recovery", recovery(&job.title, "private"));
            Some(
                google
                    .inspect_recovery(&job.id, "ABCDEFGHIJK")
                    .unwrap()
                    .ticket,
            )
        } else {
            None
        };
        if operation == "release" {
            store
                .update(&job.id, |j| {
                    j.youtube_id = "ABCDEFGHIJK".into();
                    Ok(())
                })
                .unwrap();
        }
        let original = store.get(&job.id).unwrap();
        let other = store.clone();
        let id = job.id.clone();
        let name = match operation {
            "inspect" | "bind" => "recovery",
            "release" => "processing",
            _ => "status",
        };
        *gateway.reply_hook.lock().unwrap() = Some(ReplyHook {
            name,
            change: Box::new(move || match operation {
                "bind" => other
                    .set_secret(
                        &format!("upload_{id}"),
                        Some(&UploadSession {
                            creating: true,
                            ..Default::default()
                        }),
                    )
                    .unwrap(),
                "release" => {
                    other
                        .update(&id, |j| {
                            j.title.push('X');
                            Ok(())
                        })
                        .unwrap();
                }
                _ => {
                    other
                        .mutate_automation(&batch.id, |b| {
                            if operation == "inspect" {
                                b.state = AutomationState::Countdown;
                            }
                            Ok(())
                        })
                        .unwrap();
                }
            }),
        });
        gateway.channels();
        gateway.push(
            name,
            match operation {
                "inspect" | "bind" => recovery(&job.title, "private"),
                "release" => reply(200, json!({"items":[]})),
                "probe" => reply(200, json!({"id":"ABCDEFGHIJK"})),
                _ => reply(410, Value::Null),
            },
        );
        let failed = match operation {
            "inspect" => google.inspect_recovery(&job.id, "ABCDEFGHIJK").is_err(),
            "bind" => google.bind_recovery(&job.id, &ticket.unwrap()).is_err(),
            _ => google.reset_upload(&job.id, &job.title, true).is_err(),
        };
        assert!(failed, "{operation}");
        let after = store.get(&job.id).unwrap();
        assert_eq!(after.youtube_id, original.youtube_id);
        assert_eq!(after.reviewed, original.reviewed);
        assert!(
            store
                .secret::<UploadSession>(&format!("upload_{}", job.id))
                .unwrap()
                .is_some()
        );
        assert!(
            store.automation_batch().unwrap().unwrap().members[0]
                .upload_recovery
                .is_none()
        );
        gateway.done();
    }
}

#[test]
fn batch_write_failure_rolls_back_each_recovery_decision_including_the_ledger() {
    for operation in ["bind", "reset", "release"] {
        let (_dir, store, _gateway, _google, job, _) = fixture();
        let batch = batch_fixture(&store, &job, AutomationState::Paused);
        saved(
            &store,
            &job,
            UploadSession {
                creating: true,
                ..Default::default()
            },
        );
        if operation == "release" {
            store
                .update(&job.id, |j| {
                    j.youtube_id = "ABCDEFGHIJK".into();
                    Ok(())
                })
                .unwrap();
        }
        let guard = store.recovery_guard(&job.id).unwrap();
        let before = serde_json::to_value(store.get(&job.id).unwrap()).unwrap();
        let db = rusqlite::Connection::open(store.root().join("workspace.sqlite3")).unwrap();
        db.execute_batch("CREATE TRIGGER reject_decision BEFORE UPDATE ON automation_batches BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;").unwrap();
        let result = match operation {
            "bind" => store.bind_uploaded_video(&guard, "ABCDEFGHIJK"),
            "reset" => store.reset_empty_upload(&guard),
            _ => store.release_missing_upload(&guard),
        };
        assert!(result.is_err());
        assert_eq!(
            before,
            serde_json::to_value(store.get(&job.id).unwrap()).unwrap()
        );
        assert!(
            store
                .secret::<UploadSession>(&format!("upload_{}", job.id))
                .unwrap()
                .unwrap()
                .creating
        );
        assert_eq!(
            store.automation_batch().unwrap().unwrap().revision,
            batch.revision
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM upload_ledger", [], |r| r
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }
}

#[test]
fn ticket_rejects_changed_batch_revision_before_recontacting_google() {
    let (_dir, store, gateway, google, job, _) = fixture();
    let batch = batch_fixture(&store, &job, AutomationState::Attention);
    saved(
        &store,
        &job,
        UploadSession {
            creating: true,
            ..Default::default()
        },
    );
    gateway.channels();
    gateway.push("recovery", recovery(&job.title, "private"));
    let inspected = google.inspect_recovery(&job.id, "ABCDEFGHIJK").unwrap();
    let calls = gateway.calls.lock().unwrap().len();
    store.mutate_automation(&batch.id, |_| Ok(())).unwrap();
    assert!(google.bind_recovery(&job.id, &inspected.ticket).is_err());
    assert_eq!(calls, gateway.calls.lock().unwrap().len());
    assert!(store.get(&job.id).unwrap().youtube_id.is_empty());
    gateway.done();
}

#[test]
fn unstable_batch_or_inflight_retry_refuses_lookup_without_google_io() {
    for state in [
        AutomationState::Preview,
        AutomationState::Countdown,
        AutomationState::Running,
        AutomationState::Completed,
        AutomationState::Paused,
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        let batch = batch_fixture(&store, &job, state.clone());
        if state == AutomationState::Paused {
            store
                .mutate_automation(&batch.id, |b| {
                    b.manual_retry = Some(crate::publisher::automation::AutomationRetry {
                        members: vec![b.members[0].id.clone()],
                        return_state: state,
                    });
                    Ok(())
                })
                .unwrap();
        }
        saved(
            &store,
            &job,
            UploadSession {
                creating: true,
                ..Default::default()
            },
        );
        assert!(google.inspect_recovery(&job.id, "ABCDEFGHIJK").is_err());
        assert!(google.reset_upload(&job.id, &job.title, true).is_err());
        assert!(gateway.calls.lock().unwrap().is_empty());
    }
}

#[test]
fn paused_batch_with_a_still_running_sibling_cannot_reconcile_uploads() {
    let (_dir, store, gateway, google, job, _) = fixture();
    let batch = batch_fixture(&store, &job, AutomationState::Paused);
    let sibling = store
        .add(Job {
            title: "sibling".into(),
            ..Job::default()
        })
        .unwrap();
    store
        .update(&sibling.id, |j| {
            j.state = JobState::Running;
            Ok(())
        })
        .unwrap();
    store
        .mutate_automation(&batch.id, |b| {
            let mut m = b.members[0].clone();
            m.id = new_id();
            m.job_id = Some(sibling.id.clone());
            b.members.push(m);
            Ok(())
        })
        .unwrap();
    saved(
        &store,
        &job,
        UploadSession {
            creating: true,
            ..Default::default()
        },
    );
    assert_eq!(
        google
            .reset_upload(&job.id, &job.title, true)
            .unwrap_err()
            .code,
        "recovery_batch_active"
    );
    assert!(gateway.calls.lock().unwrap().is_empty());
}

#[test]
fn upload_repair_publish_lost_response_never_rewrites_remote_metadata() {
    for conflict in [false, true] {
        let (_dir, store, gateway, google, job, _) = fixture();
        let job = store
            .update(&job.id, |j| {
                j.youtube_id = "ABCDEFGHIJK".into();
                j.cover_uploaded = true;
                j.stage = Stage::Uploaded;
                j.state = JobState::Running;
                j.source_tags = vec!["tag".into()];
                Ok(())
            })
            .unwrap();
        saved(
            &store,
            &job,
            UploadSession {
                url: "https://www.googleapis.com/upload/fixture".into(),
                ..Default::default()
            },
        );
        gateway.channels();
        gateway.push("processing", processing("succeeded"));
        gateway.channels();
        if conflict {
            gateway.steps.lock().unwrap().push_back(Step {
                name: "publish",
                reply: Err(Error::business("network_error", "lost PUT response")),
            });
        } else {
            gateway.push("publish", reply(200, json!({})));
            gateway.steps.lock().unwrap().push_back(Step {
                name: "visibility",
                reply: Err(Error::business("network_error", "lost readback")),
            });
        }
        let stop = AtomicBool::new(false);
        assert!(google.upload(&job.id, &stop).is_err());
        assert_eq!(store.get(&job.id).unwrap().stage, Stage::Publishing);
        let mut snippet = super::super::upload::snippet(&job);
        snippet["channelId"] = json!(job.channel_id);
        if conflict {
            snippet["title"] = json!("Studio edit");
        }
        gateway.channels();
        gateway.push(
            "processing",
            reply(
                200,
                json!({"items":[{"id":job.youtube_id,"snippet":snippet,
            "status":{"privacyStatus":"public","selfDeclaredMadeForKids":false}}]}),
            ),
        );
        let result = google.upload(&job.id, &stop);
        let current = store.get(&job.id).unwrap();
        if conflict {
            assert!(result.is_err());
            assert_eq!(current.stage, Stage::Publishing);
            assert!(current.actual_visibility.is_none());
        } else {
            assert!(result.unwrap());
            assert_eq!(current.stage, Stage::Complete);
            assert_eq!(current.state, JobState::Done);
        }
        assert_eq!(
            store
                .secret::<UploadSession>(&format!("upload_{}", job.id))
                .unwrap()
                .is_some(),
            conflict
        );
        assert_eq!(
            gateway
                .calls
                .lock()
                .unwrap()
                .iter()
                .filter(|(name, _)| *name == "publish")
                .count(),
            1
        );
        gateway.done();
    }
}

#[test]
fn upload_repair_probe_uses_frozen_length_after_file_loss_or_replacement() {
    for legacy in [true, false] {
        let (_dir, store, gateway, google, job, _) = fixture();
        if legacy {
            let (_, fingerprint) =
                super::super::upload::transfer_file_identity(std::path::Path::new(&job.video_path))
                    .unwrap();
            saved(
                &store,
                &job,
                UploadSession {
                    url: "https://www.googleapis.com/upload/fixture".into(),
                    fingerprint: Some(fingerprint),
                    ..Default::default()
                },
            );
            std::fs::remove_file(&job.video_path).unwrap();
        } else {
            gateway.channels();
            let mut created = reply(200, Value::Null);
            created.location = "https://www.googleapis.com/upload/fixture".into();
            gateway.push("create", created);
            gateway.push("status", reply(500, Value::Null));
            assert!(google.upload(&job.id, &AtomicBool::new(false)).is_err());
            let raw = store
                .secret::<Value>(&format!("upload_{}", job.id))
                .unwrap()
                .unwrap();
            assert_eq!(raw["size"], 10);
            std::fs::write(&job.video_path, b"replacement").unwrap();
        }
        gateway.channels();
        gateway.push(
            "status",
            reply(if legacy { 201 } else { 410 }, json!({"id":"ABCDEFGHIJK"})),
        );
        google.reset_upload(&job.id, &job.title, true).unwrap();
        let updated = store.get(&job.id).unwrap();
        assert_eq!(updated.youtube_id, if legacy { "ABCDEFGHIJK" } else { "" });
        assert_eq!(updated.reviewed, legacy);
        gateway.done();
    }
}

#[test]
fn publish_checkpoint_matches_frozen_content_not_history_clock_rounding() {
    let (_dir, store, _gateway, _google, job, _) = fixture();
    let mut attempt = store
        .update(&job.id, |j| {
            j.youtube_id = "ABCDEFGHIJK".into();
            j.cover_uploaded = true;
            j.stage = Stage::Publishing;
            j.state = JobState::Running;
            Ok(())
        })
        .unwrap();
    saved(&store, &attempt, UploadSession::default());
    let event = attempt.history.last_mut().unwrap();
    event.at = f64::from_bits(event.at.to_bits() + 1);
    store
        .change_publish_rejection(&attempt, None, Some("baseline".into()))
        .unwrap();
    let mut edited = attempt.clone();
    edited.title.push('!');
    assert!(
        store
            .change_publish_rejection(&edited, Some("baseline"), None)
            .is_err()
    );
    store
        .change_publish_rejection(&attempt, Some("baseline"), None)
        .unwrap();
}

#[test]
fn publish_rejection_only_retries_the_same_unchanged_video_once() {
    for (status, reason, outcome) in [
        (401, "authError", "retry"),
        (400, "invalidTitle", "retry"),
        (403, "forbidden", "retry"),
        (403, "forbidden", "edited"),
        (403, "forbidden", "readback"),
        (403, "forbidden", "lost_retry"),
        (403, "unknown", "blocked"),
        (500, "forbidden", "blocked"),
    ] {
        let (_dir, store, gateway, google, job, _) = fixture();
        let job = store
            .update(&job.id, |j| {
                j.youtube_id = "ABCDEFGHIJK".into();
                j.cover_uploaded = true;
                j.stage = Stage::Uploaded;
                j.state = JobState::Running;
                Ok(())
            })
            .unwrap();
        saved(&store, &job, UploadSession::default());
        let mut snippet = super::super::upload::snippet(&job);
        snippet["channelId"] = json!(job.channel_id);
        let mut baseline = json!({"items":[{"id":job.youtube_id,"snippet":snippet,
            "status":{"privacyStatus":"private","selfDeclaredMadeForKids":false}}]});
        let refusal = reply(
            status,
            json!({"error":{"code":status,"errors":[{"reason":reason}]}}),
        );
        gateway.channels();
        gateway.push("processing", reply(200, baseline.clone()));
        gateway.channels();
        if outcome == "readback" {
            gateway.push("publish", reply(200, json!({})));
            gateway.push("visibility", refusal);
        } else {
            gateway.push("publish", refusal);
        }
        let stop = AtomicBool::new(false);
        assert!(google.upload(&job.id, &stop).is_err());
        assert_eq!(store.get(&job.id).unwrap().stage, Stage::Publishing);
        if status == 401 {
            gateway.push("token", reply(200, json!({"access_token":"renewed"})));
        }
        if outcome == "edited" {
            baseline["items"][0]["snippet"]["title"] = json!("Studio edit");
        }
        gateway.channels();
        gateway.push("processing", reply(200, baseline.clone()));
        if matches!(outcome, "retry" | "lost_retry") {
            gateway.channels();
            if outcome == "retry" {
                gateway.push("publish", reply(200, json!({})));
                gateway.push(
                    "visibility",
                    reply(
                        200,
                        json!({"items":[{"status":{"privacyStatus":"public"}}]}),
                    ),
                );
            } else {
                gateway.steps.lock().unwrap().push_back(Step {
                    name: "publish",
                    reply: Err(Error::business("network_error", "lost retry")),
                });
                assert!(google.upload(&job.id, &stop).is_err());
                gateway.channels();
                gateway.push("processing", reply(200, baseline));
            }
        }
        let result = google.upload(&job.id, &stop);
        if outcome == "retry" {
            assert!(result.unwrap());
            assert_eq!(store.get(&job.id).unwrap().state, JobState::Done);
        } else {
            assert!(result.is_err());
            assert_eq!(store.get(&job.id).unwrap().stage, Stage::Publishing);
        }
        gateway.done();
    }
}
