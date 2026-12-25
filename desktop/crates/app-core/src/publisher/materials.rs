use super::{Error, Job, JobState, Result, Workspace, source_url, video_id};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SourceItem {
    pub name: String,
    pub source_url: String,
    pub views: f64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InventoryVideo {
    pub id: String,
    pub source_ids: Vec<String>,
}

pub fn select_sources(
    info: &Value,
    minimum: u64,
    limit: usize,
    excluded: &HashSet<String>,
) -> Result<Vec<SourceItem>> {
    if minimum > 1_000_000_000 || !(1..=50).contains(&limit) {
        return Err(Error::business("scan_limit", "播放数或数量超出允许范围。"));
    }
    fn leaves<'a>(
        value: &'a Value,
        depth: usize,
        seen: &mut HashSet<String>,
        out: &mut Vec<&'a Value>,
    ) -> Result<()> {
        if out.len() >= 300 || !value.is_object() {
            return Ok(());
        }
        if let Some(children) = value.get("entries").filter(|v| !v.is_null()) {
            if depth >= 12 {
                return Err(Error::business(
                    "scan_depth",
                    "频道列表层级异常，无法可靠读取视频。",
                ));
            }
            let children = children
                .as_array()
                .ok_or_else(|| Error::business("scan_invalid", "频道列表格式无效。"))?;
            for child in children {
                if out.len() >= 300 {
                    break;
                }
                leaves(child, depth + 1, seen, out)?;
            }
            return Ok(());
        }
        if matches!(
            value.get("_type").and_then(Value::as_str),
            Some("playlist" | "multi_video")
        ) {
            return Ok(());
        }
        let identity = ["id", "webpage_url", "url"].iter().find_map(|key| {
            value
                .get(key)
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
        });
        if let Some(id) = identity
            && seen.insert(id.into())
        {
            out.push(value);
        }
        Ok(())
    }
    fn views(value: &Value) -> Option<f64> {
        value.get("view_count").and_then(|v| {
            v.as_f64()
                .or_else(|| v.as_bool().map(|b| if b { 1.0 } else { 0.0 }))
        })
    }
    let mut entries = Vec::new();
    leaves(info, 1, &mut HashSet::new(), &mut entries)?;
    if entries.is_empty() {
        return Err(Error::business(
            "scan_empty",
            "没有读取到频道的视频列表，请确认频道中有公开视频，并检查网络或代理后重试。",
        ));
    }
    let known = entries.iter().filter(|e| views(e).is_some()).count();
    if known == 0 {
        return Err(Error::business(
            "scan_views_unknown",
            "已读取视频列表，但未取得播放次数，暂时无法按播放量筛选；这不代表没有符合条件的视频。",
        ));
    }
    let mut selected: Vec<_> = entries
        .iter()
        .filter_map(|value| {
            let id = value.get("id").and_then(Value::as_str).unwrap_or("");
            let views = views(value)?;
            if excluded.contains(id)
                || views <= minimum as f64
                || matches!(
                    value.get("live_status").and_then(Value::as_str),
                    Some("is_live" | "is_upcoming")
                )
            {
                return None;
            }
            let text = |key| {
                value
                    .get(key)
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
            };
            let url = text("webpage_url")
                .map(str::to_string)
                .or_else(|| {
                    if text("ie_key").is_some_and(|k| k.to_lowercase().contains("youtube")) {
                        Some(format!("https://www.youtube.com/watch?v={id}"))
                    } else {
                        text("url").map(str::to_string)
                    }
                })
                .unwrap_or_default();
            Some(SourceItem {
                name: text("title").unwrap_or(id).into(),
                source_url: url,
                views,
            })
        })
        .collect();
    if selected.is_empty() && known < entries.len() {
        return Err(Error::business(
            "scan_views_partial",
            "部分视频的播放次数未能读取，暂时无法确认是否有符合条件的视频，请稍后重试。",
        ));
    }
    selected.sort_by(|a, b| b.views.total_cmp(&a.views));
    selected.truncate(limit);
    Ok(selected)
}

pub struct MaterialCatalog<'a> {
    store: &'a Workspace,
}
impl<'a> MaterialCatalog<'a> {
    pub fn new(store: &'a Workspace) -> Self {
        Self { store }
    }
    pub fn add_link(&self, url: &str) -> Result<Job> {
        let source_url = source_url(url)?;
        let settings = self.store.settings()?;
        let parsed = url::Url::parse(&source_url).map_err(|e| Error::internal("source URL", e))?;
        self.add_source_job(Job {
            name: format!(
                "待解析视频 · {}",
                parsed.path().rsplit('/').next().unwrap_or("")
            ),
            source_url,
            channel_id: settings.selected_channel,
            google_account_id: settings.selected_google_account,
            publication_required: true,
            ..Job::default()
        })
    }
    pub fn exclusions(&self, channel: &str, remote: &[InventoryVideo]) -> Result<HashSet<String>> {
        let inventory: HashSet<&str> = remote.iter().map(|v| v.id.as_str()).collect();
        let mut excluded: HashSet<String> = remote
            .iter()
            .flat_map(|v| v.source_ids.iter().cloned())
            .collect();
        for (source, video) in self.store.published_sources(channel)? {
            if inventory.contains(video.as_str()) {
                excluded.insert(source);
            }
        }
        for job in self.store.jobs()? {
            if job.channel_id == channel
                && (job.youtube_id.is_empty() || inventory.contains(job.youtube_id.as_str()))
                && let Ok(source) = video_id(&job.source_url)
            {
                excluded.insert(source);
            }
        }
        Ok(excluded)
    }
    pub fn add_scanned(
        &self,
        items: Vec<SourceItem>,
        channel: &str,
        account: &str,
    ) -> Result<Vec<Job>> {
        items
            .into_iter()
            .filter(|item| !item.source_url.is_empty())
            .map(|item| {
                self.add_source_job(Job {
                    name: item.name,
                    source_url: item.source_url,
                    views: Some(item.views),
                    channel_id: channel.into(),
                    google_account_id: account.into(),
                    publication_required: true,
                    ..Job::default()
                })
            })
            .collect()
    }
    fn add_source_job(&self, mut job: Job) -> Result<Job> {
        let profile = self.store.publication_profile(&job.channel_id)?.profile;
        if let Some(mode) = profile.and_then(|profile| profile.material_mode) {
            job.material_mode = Some(mode);
            job.text_policy = Some(super::ResourceTextPolicy::MaterialModesV1);
            job.source_mode = match mode {
                super::MaterialMode::ReuseSource => Some(super::SourceMode::SourceWithChannel),
                super::MaterialMode::AiRegenerate => None,
            };
        }
        let job = self.store.add(job)?;
        if job.material_mode.is_some()
            && job.publication.is_none()
            && self
                .store
                .settings()?
                .channels
                .iter()
                .any(|channel| channel.id == job.channel_id)
        {
            self.store
                .prepare_job_publication(&job, self.store.publication_input(&job)?)?;
        }
        self.store.get(&job.id)
    }
    /// Paths are supplied by the native file picker; IPC does not accept arbitrary import paths.
    pub fn import_videos(&self, paths: &[PathBuf]) -> Result<Vec<Job>> {
        let settings = self.store.settings()?;
        paths
            .iter()
            .map(|path| {
                self.store
                    .add_local_video(local_video_job(path, &settings)?, None)
            })
            .collect()
    }
    pub fn add_demo(&self) -> Result<Job> {
        self.store.add(Job{
        name:"演示 · 山野樵夫的修行路".into(),source_url:"demo:woodcutter".into(),demo:true,
        title:"六十岁樵夫开启修行路：一把旧斧，劈开属于自己的逆袭人生".into(),
        facts:"演示素材：一位六十岁的山野樵夫开始学习修行，在砍柴劳作中反复练习，面对年龄偏见仍坚持自己的选择。这是软件演示用的虚构内容。".into(),
        description:"【软件演示素材】年过六十，人生还能重新开始吗？山野樵夫握紧陪伴多年的旧斧，在日复一日的劳作中踏上修行之路。此条任务仅用于体验编辑界面，不会下载或上传。".into(),
        cover_prompt:"16:9 横版东方仙侠画面，一位白发老樵夫握着旧斧站在晨雾山林中。短标题「老樵夫的修行路」。".into(),
        state:JobState::Ready,message:"演示任务 · 不会调用下载、AI 或上传服务".into(),publication_required: true,
                    ..Job::default()
    })
    }
    pub fn export(&self, id: &str) -> Result<PathBuf> {
        let job = self.store.get(id)?;
        let folder = self.store.folder(id)?;
        let output = folder.join("发布文案.txt");
        let content = format!(
            "{}\n\n{}\n\n来源：{}",
            job.title,
            super::publication::render(&super::publication::job_content(&job)),
            job.source_url
        );
        atomic_write(&output, content.as_bytes())?;
        self.store.register_generated_file(
            id,
            &output,
            &std::sync::atomic::AtomicBool::new(false),
        )?;
        Ok(output)
    }
    pub fn folder(&self, id: Option<&str>) -> Result<PathBuf> {
        let path = if let Some(id) = id {
            let job = self.store.get(id)?;
            if job.video_path.is_empty() {
                self.store.folder(id)?
            } else {
                PathBuf::from(&job.video_path)
                    .parent()
                    .ok_or_else(|| Error::business("video_path_invalid", "任务视频路径无效。"))?
                    .to_path_buf()
            }
        } else {
            PathBuf::from(self.store.settings()?.output_dir)
        };
        fs::create_dir_all(&path)?;
        Ok(path)
    }
}
pub(super) fn atomic_write(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let parent = path
        .parent()
        .ok_or_else(|| Error::business("file_path_invalid", "文件路径无效。"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    temporary.write_all(bytes)?;
    temporary.as_file().sync_all()?;
    temporary
        .persist(path)
        .map_err(|e| Error::internal("material replace", e.error))?;
    Ok(())
}

pub(super) fn video_extension(path: &Path) -> bool {
    path.extension().and_then(|v| v.to_str()).is_some_and(|v| {
        matches!(
            v.to_ascii_lowercase().as_str(),
            "mp4" | "mkv" | "webm" | "mov" | "flv"
        )
    })
}

pub(super) fn local_video_job(path: &Path, settings: &super::ServiceSettings) -> Result<Job> {
    let video = path.canonicalize()?;
    if !video.is_file() || !video_extension(&video) {
        return Err(Error::business(
            "video_missing",
            "所选视频文件无法读取或格式不支持。",
        ));
    }
    let name = video
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let mut job = Job {
        title: name.chars().take(100).collect(),
        name,
        video_path: super::compatibility::stored_path(&video),
        message: "本地视频已导入，可编辑后检查发布".into(),
        channel_id: settings.selected_channel.clone(),
        google_account_id: settings.selected_google_account.clone(),
        publication_required: false,
        ..Job::default()
    };
    let parent = video
        .parent()
        .ok_or_else(|| Error::business("video_path_invalid", "所选视频路径无效。"))?;
    let named = video.with_extension("info.json");
    let metadata = if named.is_file() {
        named
    } else {
        let count = fs::read_dir(parent)?
            .collect::<std::io::Result<Vec<_>>>()?
            .iter()
            .filter(|entry| entry.path().is_file() && video_extension(&entry.path()))
            .count();
        if count != 1 {
            return Ok(job);
        }
        parent.join("source.info.json")
    };
    if super::store::local_videos::plain_file(&metadata).is_ok_and(|m| m.len() < 32 * 1024 * 1024)
        && let Ok(text) = fs::read_to_string(metadata)
        && let Ok(Value::Object(info)) =
            serde_json::from_str::<Value>(text.trim_start_matches('\u{feff}'))
    {
        if let Some(title) = info
            .get("title")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            job.name = title.into();
            job.source_title = title.into();
            job.title = title.chars().take(100).collect();
        }
        let description = info
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or("");
        job.facts = description.chars().take(18000).collect();
        job.description = description.chars().take(20000).collect();
        job.duration = info
            .get("duration")
            .and_then(Value::as_f64)
            .filter(|v| v.is_finite() && *v >= 0.0);
    }
    Ok(job)
}

#[cfg(test)]
mod tests;
