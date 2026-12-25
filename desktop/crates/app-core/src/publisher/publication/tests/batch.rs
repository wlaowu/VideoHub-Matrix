use super::*;
use crate::publisher::automation::{AutomationBatch, AutomationState, DailyBaseline, MemberState};
use serde_json::json;

fn preview(store: &crate::publisher::Workspace) -> AutomationBatch {
    let mut first = input();
    first.source_id = "AAAAAAAAAAA".into();
    let first = store.prepare_publication(first).unwrap();
    let mut second = input();
    second.source_id = "BBBBBBBBBBB".into();
    let second = store.prepare_publication(second).unwrap();
    let second = store
        .mutate_publication(&second.id, second.revision, |d| {
            d.state = PublicationState::Unknown;
            d.message = "合成未知结果".into();
            Ok(())
        })
        .unwrap();
    let members=[first,second].into_iter().enumerate().map(|(index,draft)|json!({
        "id":format!("member-{index}"),"target":{"account_id":"google-one","channel_id":input().channel_id,"application_id":"synthetic","account_label":"自己的账号","channel_name":input().channel_name,"target":2,"genre":null,"visibility":"private","audience":"general"},
        "resource":{"id":draft.input.source_id,"url":format!("https://www.youtube.com/watch?v={}",draft.input.source_id),"title":input().title,"description":"原始说明保持独立","thumbnail":"","published_at":"","fetched_at":""},
        "lane":"fresh","reason":"合成测试","job_id":null,"state":if index==0{"pending"}else{"attention"},"message":"","cursor_advanced":false,"job_fingerprint":null,"publication":draft
    })).collect::<Vec<_>>();
    let mut batch:AutomationBatch=serde_json::from_value(json!({"id":"publication-batch","request_id":"synthetic","revision":1,"digest":"","state":"preview","created_at":1793750400.0,"expires_at":1793752200.0,"algorithm":1,"publication_version":1,"seed":"synthetic","scope":"synthetic","members":members,"blocked_accounts":[],"message":"","requested":2,"warnings":[]})).unwrap();
    batch.digest = crate::publisher::automation::digest(&batch).unwrap();
    store.set_resource_clock(batch.created_at).unwrap();
    store.reserve_automation(&batch).unwrap();
    batch
}
fn confirm(store: &crate::publisher::Workspace, batch: &AutomationBatch) -> AutomationBatch {
    store
        .confirm_automation(
            &batch.id,
            batch.revision,
            &batch.digest,
            true,
            true,
            &[DailyBaseline {
                channel_id: input().channel_id,
                count: 0,
                acknowledge_unknown: true,
            }],
        )
        .unwrap()
}

#[test]
fn title_prefix_batch_edit_and_task_handoff_use_frozen_channel_choice() {
    let (_dir, _secrets, store) = storage::configured();
    store
        .save_publication_profile(
            "",
            1,
            Some(PublicationProfile {
                title_prefix: Some("🍂【全集漫劇】".into()),
                ..profile()
            }),
        )
        .unwrap();
    let batch = preview(&store);
    store
        .save_publication_profile(
            "",
            2,
            Some(PublicationProfile {
                title_prefix: Some("🔥【已完結】".into()),
                ..profile()
            }),
        )
        .unwrap();
    let mut content = batch.members[0]
        .publication
        .as_ref()
        .unwrap()
        .content
        .clone();
    content.title = "MULTISUB 🔥【已完結】《本批人工修改》".into();
    let edited = store
        .edit_publication_member(&batch.id, batch.revision, "member-0", content)
        .unwrap();
    assert_eq!(
        edited.members[0]
            .publication
            .as_ref()
            .unwrap()
            .content
            .title,
        "🍂【全集漫劇】 《本批人工修改》"
    );
    let confirmed = confirm(&store, &edited);
    store
        .mutate_automation(&batch.id, |value| {
            value.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let job = store.automation_job(&batch.id, "member-0").unwrap();
    assert_eq!(job.title, "🍂【全集漫劇】 《本批人工修改》");
    assert!(confirmed.members[0].publication_confirmed);
}
#[test]
fn failed_copy_requires_reconfirmation_and_keeps_already_confirmed_content() {
    let (_dir, _secrets, store) = storage::configured();
    let batch = preview(&store);
    let confirmed = confirm(&store, &batch);
    assert!(confirmed.members[0].publication_confirmed);
    assert!(!confirmed.members[1].publication_confirmed);
    assert_eq!(confirmed.members[1].state, MemberState::Attention);
    store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let first = store.automation_job(&batch.id, "member-0").unwrap();
    assert!(store.automation_job(&batch.id, "member-1").is_err());
    let paused = store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Attention;
            b.members[0].state = MemberState::Done;
            Ok(())
        })
        .unwrap();
    let review = store
        .review_publication_batch(&batch.id, paused.revision)
        .unwrap();
    let content = PublicationContent {
        keywords: Vec::new(),
        title: "用户补充的标题".into(),
        body: "自己的说明".into(),
        hashtags: vec!["剧情".into()],
    };
    assert!(
        store
            .edit_publication_member(&batch.id, review.revision, "member-0", content.clone())
            .is_err()
    );
    let edited = store
        .edit_publication_member(&batch.id, review.revision, "member-1", content)
        .unwrap();
    assert!(!edited.members[1].publication_confirmed);
    store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    assert!(store.automation_job(&batch.id, "member-1").is_err());
    let review = store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Preview;
            Ok(())
        })
        .unwrap();
    let confirmed = confirm(&store, &review);
    assert!(confirmed.members[1].publication_confirmed);
    assert_eq!(confirmed.members[0].state, MemberState::Done);
    store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Running;
            Ok(())
        })
        .unwrap();
    let second = store.automation_job(&batch.id, "member-1").unwrap();
    assert_eq!(second.title, "用户补充的标题");
    assert_eq!(store.get(&first.id).unwrap().description, first.description);
}
#[test]
fn expired_copy_review_preserves_drafts_and_does_not_renew_the_window() {
    let (_dir, _secrets, store) = storage::configured();
    let batch = preview(&store);
    confirm(&store, &batch);
    let paused = store
        .mutate_automation(&batch.id, |b| {
            b.state = AutomationState::Attention;
            Ok(())
        })
        .unwrap();
    store.set_resource_clock(batch.expires_at).unwrap();
    assert!(
        store
            .review_publication_batch(&batch.id, paused.revision)
            .is_err()
    );
    assert_eq!(
        store.automation_batch().unwrap().unwrap().expires_at,
        batch.expires_at
    );
    assert!(
        store
            .publication_draft(&batch.members[1].publication.as_ref().unwrap().id)
            .is_ok()
    );
}
#[test]
fn evidence_edits_keep_the_prepared_profile_and_reset_ready_copy() {
    let (_dir, _secrets, store) = storage::configured();
    let batch = preview(&store);
    let original = batch.members[1].publication.as_ref().unwrap();
    let mut next = profile();
    next.template = "只影响后续任务的说明".into();
    store.save_publication_profile("", 1, Some(next)).unwrap();
    let facts = "主人公面对家庭关系的变化，通过自己的行动逐步化解矛盾，重新建立了与家人的信任。"
        .to_string();
    let updated = store
        .edit_publication_evidence(&batch.id, batch.revision, "member-1", facts.clone())
        .unwrap();
    let draft = updated.members[1].publication.as_ref().unwrap();
    assert_eq!(draft.input.facts, facts);
    assert_eq!(draft.profile.template, original.profile.template);
    assert_eq!(draft.profile_revision, original.profile_revision);
    assert!(!draft.content.body.contains("只影响后续任务"));
    assert_ne!(draft.id, original.id);
}
