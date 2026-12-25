use super::*;
use crate::publisher::{ResourceTextPolicy, Stage};

fn ready(root: &Path) -> Job {
    let video = root.join("video.mp4");
    let cover = root.join("cover.jpg");
    std::fs::write(&video, b"synthetic video").unwrap();
    std::fs::write(&cover, b"synthetic cover").unwrap();
    Job {
        id: "a".repeat(32),
        title: "合成故事".into(),
        rights: true,
        reviewed: true,
        channel_id: "UC-synthetic".into(),
        audience: Audience::General,
        video_path: video.to_string_lossy().into(),
        cover_path: cover.to_string_lossy().into(),
        ..Default::default()
    }
}
#[test]
fn preflight_matches_the_upload_validator_without_mutating_the_job() {
    let temp = tempfile::tempdir().unwrap();
    let original = ready(temp.path());
    for condition in 0..9 {
        let mut job = original.clone();
        match condition {
            1 => job.reviewed = false,
            2 => job.channel_id.clear(),
            3 => job.title.clear(),
            4 => job.audience = Audience::Unknown,
            5 => job.video_path.clear(),
            6 => job.cover_path.clear(),
            7 => job.text_policy = Some(ResourceTextPolicy::AiSourceCleanupV1),
            8 => {
                job.youtube_id = "ABCDEFGHIJK".into();
                job.stage = Stage::Processing;
            }
            _ => {}
        }
        let before = serde_json::to_vec(&job).unwrap();
        let check = preflight(&job).unwrap();
        let actual = validate_publish(&job);
        assert_eq!(check.ready, actual.is_ok());
        if let Some(blocker) = check.blocker {
            let error = actual.unwrap_err();
            assert_eq!((blocker.code, blocker.message), (error.code, error.message));
        }
        assert_eq!(serde_json::to_vec(&job).unwrap(), before);
    }
}
#[test]
fn approval_validity_tracks_content_target_and_original_source() {
    let temp = tempfile::tempdir().unwrap();
    let mut job = ready(temp.path());
    job.text_policy = Some(ResourceTextPolicy::AiSourceCleanupV1);
    assert!(!text_approval_valid(&job).unwrap());
    job.cleanup_approval =
        Some(crate::publisher::publication::cleanup::job_fingerprint(&job).unwrap());
    assert!(text_approval_valid(&job).unwrap());
    for field in [
        "title",
        "description",
        "channel",
        "account",
        "source",
        "hashtags",
        "keywords",
    ] {
        let mut edited = job.clone();
        match field {
            "title" => edited.title.push('新'),
            "description" => edited.description.push('新'),
            "channel" => edited.channel_id.push('x'),
            "account" => edited.google_account_id.push('x'),
            "source" => edited.source_url.push('x'),
            "hashtags" => edited.hashtags.push("故事".into()),
            _ => edited.source_tags.push("故事".into()),
        }
        assert!(!text_approval_valid(&edited).unwrap(), "{field}");
        assert!(!preflight(&edited).unwrap().ready);
    }
}
#[test]
fn file_changes_are_checked_again_after_a_successful_preflight() {
    let temp = tempfile::tempdir().unwrap();
    let job = ready(temp.path());
    assert!(preflight(&job).unwrap().ready);
    std::fs::write(&job.cover_path, []).unwrap();
    assert!(!preflight(&job).unwrap().ready);
    assert!(validate_publish(&job).is_err());
}

#[test]
fn final_publish_confirmation_waits_for_each_unresolved_job_generation_request() {
    use crate::publisher::{GenerationRequest, RequestState};
    let temp = tempfile::tempdir().unwrap();
    let mut job = ready(temp.path());
    job.rights = false;
    job.reviewed = false;
    for state in [RequestState::Pending, RequestState::Received] {
        job.ai_requests.insert(
            "cover".into(),
            GenerationRequest {
                state,
                ..Default::default()
            },
        );
        assert_eq!(
            project_confirmation(&mut job, None, false, false)
                .unwrap_err()
                .code,
            "ai_request_pending"
        );
        assert!(!job.reviewed && !job.rights);
    }
    job.ai_requests.clear();
    assert_eq!(
        project_confirmation(&mut job, None, true, false)
            .unwrap_err()
            .code,
        "ai_request_pending"
    );
    assert!(project_confirmation(&mut job, None, false, false).is_ok());
}
