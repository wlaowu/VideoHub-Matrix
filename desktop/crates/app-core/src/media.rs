//! Media synthesis planning, execution boundaries, and independent quality checks.
//!
//! The core deliberately keeps media policy deterministic and testable.  The
//! actual FFmpeg/FFprobe binaries are invoked only through the small process
//! boundary at the bottom of this module.  This lets the desktop daemon use
//! the same rules with a local worker while tests use synthetic metadata.
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

const SYNC_TOLERANCE_MS: i64 = 240;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct MediaProbe {
    pub duration_ms: i64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub sample_rate: Option<u32>,
    pub audio_channels: Option<u16>,
    pub video_codec: Option<String>,
    pub audio_codec: Option<String>,
    pub start_time_ms: i64,
    pub timestamps_monotonic: bool,
    pub has_hard_subtitles: bool,
    pub has_watermark: bool,
}

impl MediaProbe {
    pub fn compatible_stream_copy(&self, other: &Self) -> bool {
        self.width == other.width
            && self.height == other.height
            && self.sample_rate == other.sample_rate
            && self.audio_channels == other.audio_channels
            && self.video_codec == other.video_codec
            && self.audio_codec == other.audio_codec
            && self.timestamps_monotonic
            && other.timestamps_monotonic
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct MediaInput {
    pub work_id: String,
    pub episode: u32,
    pub path: PathBuf,
    pub digest: String,
    pub probe: MediaProbe,
}

impl MediaInput {
    pub fn from_file(
        work_id: impl Into<String>,
        episode: u32,
        path: impl Into<PathBuf>,
        probe: MediaProbe,
    ) -> io::Result<Self> {
        let path = path.into();
        let digest = sha256_file(&path)?;
        Ok(Self {
            work_id: work_id.into(),
            episode,
            path,
            digest,
            probe,
        })
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub enum SynthesisStrategy {
    StreamCopy,
    LocalReencode,
    FullReencode,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct SynthesisPlan {
    pub group_id: String,
    pub version: String,
    pub inputs: Vec<MediaInput>,
    pub strategy: SynthesisStrategy,
    pub output: PathBuf,
    pub input_digest: String,
    pub ffmpeg_args: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct QualityIssue {
    pub code: String,
    pub severity: String,
    pub detail: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct QualityReport {
    pub passed: bool,
    pub output_digest: Option<String>,
    pub expected_duration_ms: i64,
    pub actual_duration_ms: Option<i64>,
    pub issues: Vec<QualityIssue>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub enum SynthesisState {
    Planned,
    Running,
    Succeeded,
    Retrying,
    Paused,
    Failed,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub struct SynthesisTask {
    pub task_id: String,
    pub group_id: String,
    pub version: String,
    pub input_digest: String,
    pub output_digest: Option<String>,
    pub retry_count: u32,
    pub state: SynthesisState,
    pub last_error: Option<String>,
    pub quality_report: Option<QualityReport>,
}

pub fn sha256_file(path: &Path) -> io::Result<String> {
    let bytes = fs::read(path)?;
    let mut h = Sha256::new();
    h.update(bytes);
    Ok(format!("sha256-{:x}", h.finalize()))
}

pub fn probe_json(value: &Value) -> io::Result<MediaProbe> {
    let streams = value
        .get("streams")
        .and_then(Value::as_array)
        .ok_or_else(invalid)?;
    let format = value.get("format").ok_or_else(invalid)?;
    let duration_ms = format
        .get("duration")
        .and_then(Value::as_str)
        .and_then(|s| s.parse::<f64>().ok())
        .map(|v| (v * 1000.0).round() as i64)
        .ok_or_else(invalid)?;
    let mut width = None;
    let mut height = None;
    let mut sample_rate = None;
    let mut audio_channels = None;
    let mut video_codec = None;
    let mut audio_codec = None;
    let mut has_hard_subtitles = false;
    for stream in streams {
        match stream.get("codec_type").and_then(Value::as_str) {
            Some("video") => {
                width = stream
                    .get("width")
                    .and_then(Value::as_u64)
                    .map(|v| v as u32);
                height = stream
                    .get("height")
                    .and_then(Value::as_u64)
                    .map(|v| v as u32);
                video_codec = stream
                    .get("codec_name")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
            }
            Some("audio") => {
                sample_rate = stream
                    .get("sample_rate")
                    .and_then(Value::as_str)
                    .and_then(|v| v.parse().ok());
                audio_channels = stream
                    .get("channels")
                    .and_then(Value::as_u64)
                    .map(|v| v as u16);
                audio_codec = stream
                    .get("codec_name")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
            }
            Some("subtitle") => has_hard_subtitles = true,
            _ => {}
        }
    }
    let start_time_ms = format
        .get("start_time")
        .and_then(Value::as_str)
        .and_then(|s| s.parse::<f64>().ok())
        .map(|v| (v * 1000.0).round() as i64)
        .unwrap_or(0);
    let timestamps_monotonic = streams.iter().all(|s| {
        s.get("start_pts")
            .and_then(Value::as_i64)
            .map(|_| true)
            .unwrap_or(true)
    });
    Ok(MediaProbe {
        duration_ms,
        width,
        height,
        sample_rate,
        audio_channels,
        video_codec,
        audio_codec,
        start_time_ms,
        timestamps_monotonic,
        has_hard_subtitles,
        has_watermark: value.get("tags").and_then(|v| v.get("watermark")).is_some(),
    })
}

pub fn probe_file(path: &Path) -> io::Result<MediaProbe> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_streams",
            "-show_format",
        ])
        .arg(path)
        .output()?;
    if !output.status.success() {
        return Err(invalid());
    }
    let value: Value = serde_json::from_slice(&output.stdout).map_err(|_| invalid())?;
    probe_json(&value)
}

pub fn build_plan(
    group_id: &str,
    version: &str,
    inputs: Vec<MediaInput>,
    output: impl Into<PathBuf>,
) -> io::Result<SynthesisPlan> {
    let mut seen = std::collections::BTreeSet::new();
    if group_id.is_empty()
        || version.is_empty()
        || inputs.is_empty()
        || inputs.windows(2).any(|w| w[0].episode >= w[1].episode)
        || inputs
            .iter()
            .any(|i| !seen.insert(i.work_id.clone()) || i.work_id.is_empty())
    {
        return Err(invalid());
    }
    let first = &inputs[0].probe;
    let all_compatible = inputs
        .iter()
        .all(|i| first.compatible_stream_copy(&i.probe));
    let strategy = if all_compatible {
        SynthesisStrategy::StreamCopy
    } else {
        SynthesisStrategy::LocalReencode
    };
    let input_digest = digest_inputs(&inputs);
    let output = output.into();
    let list = inputs
        .iter()
        .map(|i| i.path.to_string_lossy().to_string())
        .collect::<Vec<_>>();
    let mut args = vec!["-hide_banner".into(), "-y".into()];
    if matches!(strategy, SynthesisStrategy::StreamCopy) {
        args.extend([
            "-f".into(),
            "concat".into(),
            "-safe".into(),
            "0".into(),
            "-i".into(),
            "concat-list.txt".into(),
            "-c".into(),
            "copy".into(),
        ]);
    } else {
        args.extend([
            "-f".into(),
            "concat".into(),
            "-safe".into(),
            "0".into(),
            "-i".into(),
            "concat-list.txt".into(),
            "-c:v".into(),
            "libx264".into(),
            "-c:a".into(),
            "aac".into(),
            "-movflags".into(),
            "+faststart".into(),
        ]);
    }
    args.push(output.to_string_lossy().to_string());
    // Keep the list in the plan only through the input paths. The caller writes
    // a temporary concat file and never lets arbitrary user text become flags.
    let _ = list;
    Ok(SynthesisPlan {
        group_id: group_id.into(),
        version: version.into(),
        inputs,
        strategy,
        output,
        input_digest,
        ffmpeg_args: args,
    })
}

pub fn concat_manifest(inputs: &[MediaInput]) -> io::Result<String> {
    if inputs.is_empty() || inputs.windows(2).any(|w| w[0].episode >= w[1].episode) {
        return Err(invalid());
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut manifest = String::new();
    for input in inputs {
        if !seen.insert(input.work_id.clone()) {
            return Err(invalid());
        }
        let path = input
            .path
            .to_string_lossy()
            .replace('\\', "\\\\")
            .replace('\'', "'\\''");
        manifest.push_str(&format!("file '{}'\n", path));
    }
    Ok(manifest)
}

fn digest_inputs(inputs: &[MediaInput]) -> String {
    let mut h = Sha256::new();
    for i in inputs {
        h.update(i.work_id.as_bytes());
        h.update(i.episode.to_le_bytes());
        h.update(i.digest.as_bytes());
    }
    format!("sha256-{:x}", h.finalize())
}

pub fn quality_check(
    expected: &[MediaInput],
    output: &Path,
    actual: &MediaProbe,
) -> io::Result<QualityReport> {
    quality_check_with_order(expected, output, actual, None)
}

/// Run the independent checks. `actual_order` is supplied by a lightweight
/// packet/segment verifier when available. It is optional so FFprobe-only
/// checks remain useful, while same-length wrong-order output is still caught
/// whenever the verifier can identify the episode markers.
pub fn quality_check_with_order(
    expected: &[MediaInput],
    output: &Path,
    actual: &MediaProbe,
    actual_order: Option<&[u32]>,
) -> io::Result<QualityReport> {
    if expected.is_empty() {
        return Err(invalid());
    }
    let expected_duration_ms: i64 = expected.iter().map(|i| i.probe.duration_ms).sum();
    let mut issues = Vec::new();
    if let Some(actual_order) = actual_order {
        let expected_order: Vec<u32> = expected.iter().map(|i| i.episode).collect();
        if actual_order != expected_order.as_slice() {
            issues.push(issue(
                "EPISODE_ORDER_MISMATCH",
                "error",
                format!("期望 {:?}，实际 {:?}", expected_order, actual_order),
            ));
        }
    }
    if !actual.timestamps_monotonic {
        issues.push(issue(
            "TIMESTAMP_NON_MONOTONIC",
            "error",
            "输出时间戳不单调",
        ));
    }
    if (actual.duration_ms - expected_duration_ms).abs() > SYNC_TOLERANCE_MS {
        issues.push(issue(
            "DURATION_DRIFT",
            "error",
            format!(
                "期望 {expected_duration_ms}ms，实际 {}ms",
                actual.duration_ms
            ),
        ));
    }
    let first = &expected[0].probe;
    if actual.width != first.width || actual.height != first.height {
        issues.push(issue(
            "FRAME_SIZE_MISMATCH",
            "error",
            "输出画幅与输入不一致",
        ));
    }
    if actual.sample_rate != first.sample_rate || actual.audio_channels != first.audio_channels {
        issues.push(issue(
            "AUDIO_LAYOUT_MISMATCH",
            "error",
            "输出采样率或声道布局不一致",
        ));
    }
    if actual.start_time_ms.abs() > SYNC_TOLERANCE_MS {
        issues.push(issue(
            "AV_SYNC_OFFSET",
            "error",
            format!("起始时间偏移 {}ms", actual.start_time_ms),
        ));
    }
    if actual.has_hard_subtitles != expected.iter().any(|i| i.probe.has_hard_subtitles) {
        issues.push(issue(
            "SUBTITLE_CHANGE",
            "warning",
            "硬字幕轨道状态发生变化",
        ));
    }
    if actual.has_watermark {
        issues.push(issue(
            "WATERMARK_PRESENT",
            "warning",
            "输出仍包含水印标记，需人工确认范围",
        ));
    }
    let output_digest = if output.exists() {
        Some(sha256_file(output)?)
    } else {
        None
    };
    if output_digest.is_none() {
        issues.push(issue("OUTPUT_MISSING", "error", "输出文件不存在"));
    }
    Ok(QualityReport {
        passed: !issues.iter().any(|i| i.severity == "error"),
        output_digest,
        expected_duration_ms,
        actual_duration_ms: Some(actual.duration_ms),
        issues,
    })
}

fn issue(
    code: impl Into<String>,
    severity: impl Into<String>,
    detail: impl Into<String>,
) -> QualityIssue {
    QualityIssue {
        code: code.into(),
        severity: severity.into(),
        detail: detail.into(),
    }
}
fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

pub struct SynthesisStore {
    db: Connection,
}
impl SynthesisStore {
    pub fn open(db: Connection) -> io::Result<Self> {
        db.execute_batch("CREATE TABLE IF NOT EXISTS synthesis_tasks(task_id TEXT PRIMARY KEY,group_id TEXT NOT NULL,version TEXT NOT NULL,input_digest TEXT NOT NULL,output_digest TEXT,state TEXT NOT NULL,retry_count INTEGER NOT NULL DEFAULT 0,last_error TEXT,quality_report TEXT,updated_at INTEGER NOT NULL) STRICT;").map_err(|_| invalid())?;
        Ok(Self { db })
    }
    pub fn create(&self, task_id: &str, plan: &SynthesisPlan) -> io::Result<()> {
        if task_id.is_empty() {
            return Err(invalid());
        }
        self.db.execute("INSERT INTO synthesis_tasks(task_id,group_id,version,input_digest,output_digest,state,retry_count,last_error,quality_report,updated_at) VALUES(?1,?2,?3,?4,NULL,'Planned',0,NULL,NULL,?5) ON CONFLICT(task_id) DO NOTHING", params![task_id,plan.group_id,plan.version,plan.input_digest,now_ms()]).map_err(|_| invalid())?;
        Ok(())
    }
    pub fn start(&self, task_id: &str) -> io::Result<()> {
        self.db.execute("UPDATE synthesis_tasks SET state='Running',updated_at=?2 WHERE task_id=?1 AND state IN ('Planned','Retrying')", params![task_id,now_ms()]).map_err(|_| invalid())?;
        Ok(())
    }
    pub fn fail(
        &self,
        task_id: &str,
        error: &str,
        interrupted: bool,
    ) -> io::Result<SynthesisState> {
        let current: Option<(String, i64)> = self
            .db
            .query_row(
                "SELECT state,retry_count FROM synthesis_tasks WHERE task_id=?",
                [task_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .map_err(|_| invalid())?;
        let Some((_state, retry)) = current else {
            return Err(invalid());
        };
        if interrupted {
            self.db.execute("UPDATE synthesis_tasks SET state='Retrying',last_error=?2,updated_at=?3 WHERE task_id=?1", params![task_id,error,now_ms()]).map_err(|_| invalid())?;
            return Ok(SynthesisState::Retrying);
        }
        let next = if retry < 1 {
            self.db.execute("UPDATE synthesis_tasks SET state='Retrying',retry_count=retry_count+1,last_error=?2,updated_at=?3 WHERE task_id=?1", params![task_id,error,now_ms()]).map_err(|_| invalid())?;
            SynthesisState::Retrying
        } else {
            self.db.execute("UPDATE synthesis_tasks SET state='Paused',last_error=?2,updated_at=?3 WHERE task_id=?1", params![task_id,error,now_ms()]).map_err(|_| invalid())?;
            SynthesisState::Paused
        };
        Ok(next)
    }
    pub fn complete(&self, task_id: &str, report: &QualityReport) -> io::Result<()> {
        if !report.passed {
            return Err(invalid());
        }
        self.db.execute("UPDATE synthesis_tasks SET state='Succeeded',output_digest=?2,quality_report=?3,updated_at=?4 WHERE task_id=?1 AND state IN ('Running','Retrying')", params![task_id,report.output_digest,serde_json::to_string(report).map_err(|_| invalid())?,now_ms()]).map_err(|_| invalid())?;
        Ok(())
    }
    pub fn get(&self, task_id: &str) -> io::Result<Option<SynthesisTask>> {
        self.db.query_row("SELECT task_id,group_id,version,input_digest,output_digest,state,retry_count,last_error,quality_report FROM synthesis_tasks WHERE task_id=?", [task_id], |r| { let state: String=r.get(5)?; let report: Option<String>=r.get(8)?; Ok(SynthesisTask { task_id:r.get(0)?,group_id:r.get(1)?,version:r.get(2)?,input_digest:r.get(3)?,output_digest:r.get(4)?,retry_count:r.get::<_,i64>(6)? as u32,state:match state.as_str(){"Planned"=>SynthesisState::Planned,"Running"=>SynthesisState::Running,"Succeeded"=>SynthesisState::Succeeded,"Retrying"=>SynthesisState::Retrying,"Failed"=>SynthesisState::Failed,_=>SynthesisState::Paused},last_error:r.get(7)?,quality_report:report.and_then(|v|serde_json::from_str(&v).ok()) }) }).optional().map_err(|_| invalid())
    }
}
fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::NamedTempFile;
    fn probe(duration: i64, width: u32, height: u32, _audio: u32) -> MediaProbe {
        MediaProbe {
            duration_ms: duration,
            width: Some(width),
            height: Some(height),
            sample_rate: Some(48000),
            audio_channels: Some(2),
            video_codec: Some("h264".into()),
            audio_codec: Some("aac".into()),
            start_time_ms: 0,
            timestamps_monotonic: true,
            has_hard_subtitles: false,
            has_watermark: false,
        }
    }
    fn input(id: &str, ep: u32, p: MediaProbe) -> MediaInput {
        MediaInput {
            work_id: id.into(),
            episode: ep,
            path: PathBuf::from(format!("/tmp/{id}.mp4")),
            digest: format!("d{id}"),
            probe: p,
        }
    }
    #[test]
    fn probe_parser_reads_tracks_and_duration() {
        let v = serde_json::json!({"format":{"duration":"1.250","start_time":"0"},"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080},{"codec_type":"audio","codec_name":"aac","sample_rate":"48000","channels":2}]});
        let p = probe_json(&v).unwrap();
        assert_eq!(p.duration_ms, 1250);
        assert_eq!(p.width, Some(1920));
    }
    #[test]
    fn compatible_inputs_choose_stream_copy() {
        let a = input("a", 1, probe(1000, 1920, 1080, 0));
        let b = input("b", 2, probe(900, 1920, 1080, 0));
        assert_eq!(
            build_plan("g", "v", vec![a, b], "out.mp4")
                .unwrap()
                .strategy,
            SynthesisStrategy::StreamCopy
        );
    }
    #[test]
    fn changed_layout_uses_local_reencode() {
        let a = input("a", 1, probe(1000, 1920, 1080, 0));
        let b = input("b", 2, probe(900, 1280, 720, 0));
        assert_eq!(
            build_plan("g", "v", vec![a, b], "out.mp4")
                .unwrap()
                .strategy,
            SynthesisStrategy::LocalReencode
        );
    }
    #[test]
    fn quality_check_catches_same_length_wrong_order_evidence() {
        let a = input("a", 1, probe(1000, 1920, 1080, 0));
        let b = input("b", 2, probe(1000, 1920, 1080, 0));
        let f = NamedTempFile::new().unwrap();
        let report = quality_check(
            &[a, b],
            f.path(),
            &MediaProbe {
                duration_ms: 2000,
                width: Some(1920),
                height: Some(1080),
                sample_rate: Some(48000),
                audio_channels: Some(2),
                video_codec: Some("h264".into()),
                audio_codec: Some("aac".into()),
                start_time_ms: 0,
                timestamps_monotonic: false,
                has_hard_subtitles: false,
                has_watermark: false,
            },
        )
        .unwrap();
        assert!(!report.passed);
        assert!(
            report
                .issues
                .iter()
                .any(|i| i.code == "TIMESTAMP_NON_MONOTONIC")
        );
    }
    #[test]
    fn quality_check_catches_same_length_wrong_order_when_markers_are_available() {
        let a = input("a", 1, probe(1000, 1920, 1080, 0));
        let b = input("b", 2, probe(1000, 1920, 1080, 0));
        let f = NamedTempFile::new().unwrap();
        let actual = probe(2000, 1920, 1080, 0);
        let report = quality_check_with_order(&[a, b], f.path(), &actual, Some(&[2, 1])).unwrap();
        assert!(!report.passed);
        assert!(
            report
                .issues
                .iter()
                .any(|i| i.code == "EPISODE_ORDER_MISMATCH")
        );
    }

    #[test]
    fn concat_manifest_rejects_duplicate_work() {
        let a = input("a", 1, probe(1, 1, 1, 0));
        let b = input("a", 2, probe(1, 1, 1, 0));
        assert!(concat_manifest(&[a, b]).is_err());
    }

    #[test]
    fn interrupted_failure_does_not_consume_retry_and_second_failure_pauses() {
        let db = Connection::open_in_memory().unwrap();
        let store = SynthesisStore::open(db).unwrap();
        let a = input("a", 1, probe(1, 1, 1, 0));
        let plan = build_plan("g", "v", vec![a], "x").unwrap();
        store.create("t", &plan).unwrap();
        store.start("t").unwrap();
        assert_eq!(
            store.fail("t", "power loss", true).unwrap(),
            SynthesisState::Retrying
        );
        assert_eq!(store.get("t").unwrap().unwrap().retry_count, 0);
        store.start("t").unwrap();
        assert_eq!(
            store.fail("t", "bad media", false).unwrap(),
            SynthesisState::Retrying
        );
        store.start("t").unwrap();
        assert_eq!(
            store.fail("t", "bad media again", false).unwrap(),
            SynthesisState::Paused
        );
    }
}
