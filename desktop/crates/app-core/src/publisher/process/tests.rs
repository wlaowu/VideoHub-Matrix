use super::*;
use std::time::Duration;

#[test]
fn both_byte_counters_reset_stall_clock_only_when_they_grow() {
    let mut watch = TransferWatch::new(0, 0);
    assert_eq!(watch.idle_for(Duration::from_secs(59), 0, 0).as_secs(), 59);
    assert_eq!(watch.idle_for(Duration::from_secs(60), 0, 0).as_secs(), 60);
    assert_eq!(
        watch.idle_for(Duration::from_secs(179), 100, 0).as_secs(),
        0
    );
    assert_eq!(
        watch.idle_for(Duration::from_secs(358), 100, 0).as_secs(),
        179
    );
    assert_eq!(
        watch.idle_for(Duration::from_secs(359), 100, 0).as_secs(),
        180
    );
    assert_eq!(
        watch.idle_for(Duration::from_secs(360), 100, 50).as_secs(),
        0
    );
}

#[test]
fn pause_and_resume_preserve_attempt_and_completion_evidence_without_idle_timer_updates() {
    let mut details = ProcessDetails::default();
    let mut job = Job {
        state: JobState::Running,
        stage: Stage::Download,
        ..Default::default()
    };
    details.observe(&Job::default(), &job, 1.0);
    let before = job.clone();
    job.state = JobState::Paused;
    job.message = "已暂停".into();
    details.observe(&before, &job, 5.0);
    assert_eq!(details.steps[0].state, StepState::Paused);
    let before = job.clone();
    job.state = JobState::Running;
    details.observe(&before, &job, 7.0);
    assert_eq!(details.steps.len(), 2);
    assert_eq!(details.steps[0].ended_at, Some(5.0));
    let before = job.clone();
    job.state = JobState::Ready;
    details.observe(&before, &job, 10.0);
    assert_eq!(details.steps[1].state, StepState::Complete);
    let before = job.clone();
    job.message = "保存了文案".into();
    details.observe(&before, &job, 500.0);
    assert_eq!(details.steps[1].ended_at, Some(10.0));
}
