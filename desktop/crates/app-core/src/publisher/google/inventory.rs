use super::*;
use std::collections::HashSet;

impl Google {
    pub fn inventory(
        &self,
        channel: &str,
        account: &str,
        stop: &AtomicBool,
    ) -> Result<Vec<InventoryVideo>> {
        let account = GooglePool::new(&self.store).resolve(channel, account)?;
        self.assert_channel(channel, &account, stop)?;
        let body = self
            .request(
                &account,
                GoogleOperation::ChannelUploads {
                    channel: channel.into(),
                },
                stop,
            )?
            .checked()?
            .body;
        let rows = items(&body)?;
        if rows.len() != 1 || rows[0]["id"] != channel {
            return Err(Error::business(
                "inventory_identity",
                "无法确认目标频道，已停止查重。",
            ));
        }
        let playlist = rows[0]["contentDetails"]["relatedPlaylists"]["uploads"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                Error::business(
                    "inventory_missing",
                    "没有读取到目标频道的上传列表，不能判断是否重复。",
                )
            })?;
        let mut ids = Vec::new();
        let mut seen = HashSet::new();
        let mut tokens = HashSet::new();
        let mut page = None;
        let mut complete = false;
        for _ in 0..200 {
            let body = self
                .request(
                    &account,
                    GoogleOperation::Playlist {
                        playlist: playlist.into(),
                        page: page.clone(),
                    },
                    stop,
                )?
                .checked()?
                .body;
            for item in items(&body)? {
                if let Some(id) = item["contentDetails"]["videoId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    && seen.insert(id.to_string())
                {
                    ids.push(id.to_string());
                }
            }
            page = body["nextPageToken"]
                .as_str()
                .filter(|p| !p.is_empty())
                .map(str::to_owned);
            let Some(next) = &page else {
                complete = true;
                break;
            };
            if !tokens.insert(next.clone()) {
                return Err(Error::business(
                    "inventory_pagination",
                    "目标频道分页异常，无法完成查重。",
                ));
            }
        }
        if !complete {
            return Err(Error::business(
                "inventory_limit",
                "目标频道超过本版完整查重范围，已停止筛选。",
            ));
        }
        let mut videos = Vec::new();
        for ids in ids.chunks(50) {
            let body = self
                .request(
                    &account,
                    GoogleOperation::Videos {
                        ids: ids.to_vec(),
                        details: VideoDetails::Inventory,
                    },
                    stop,
                )?
                .checked()?
                .body;
            for item in items(&body)? {
                let snippet = &item["snippet"];
                if snippet["channelId"] != channel {
                    return Err(Error::business(
                        "inventory_identity",
                        "频道内容归属校验失败，已停止查重。",
                    ));
                }
                let mut sources = std::collections::BTreeSet::new();
                for tag in snippet["tags"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    if let Some(source) = tag.strip_prefix("videobuddy-source-")
                        && super::super::rules::valid_video_id(source)
                    {
                        sources.insert(source.into());
                    }
                }
                let description = snippet["description"].as_str().unwrap_or("");
                for (start, _) in description.match_indices("https://") {
                    let candidate = description[start..]
                        .split(|c: char| c.is_whitespace() || "<>\"".contains(c))
                        .next()
                        .unwrap_or("");
                    if [
                        "https://youtube.com/",
                        "https://www.youtube.com/",
                        "https://m.youtube.com/",
                        "https://youtu.be/",
                        "https://www.youtu.be/",
                        "https://m.youtu.be/",
                    ]
                    .iter()
                    .any(|prefix| candidate.starts_with(prefix))
                        && let Ok(source) = video_id(candidate)
                    {
                        sources.insert(source);
                    }
                }
                videos.push(InventoryVideo {
                    id: field(item, "id")?.into(),
                    source_ids: sources.into_iter().collect(),
                });
            }
        }
        Ok(videos)
    }
}
