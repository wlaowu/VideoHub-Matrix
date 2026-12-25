use super::*;
use crate::publisher::channel_profile::*;

pub(super) const TABLES: &str = "CREATE TABLE IF NOT EXISTS channel_profile_drafts(scope TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL);";
fn read(db: &Connection, scope: &str) -> Result<ChannelProfileRecord> {
    let body: Option<String> = db
        .query_row(
            "SELECT body FROM channel_profile_drafts WHERE scope=?1",
            [scope],
            |r| r.get(0),
        )
        .optional()?;
    body.map(|b| serde_json::from_str(&b).map_err(Error::from))
        .unwrap_or_else(|| {
            Ok(ChannelProfileRecord {
                draft: ChannelProfileDraft {
                    scope: scope.into(),
                    ..Default::default()
                },
                request: None,
                history: vec![],
            })
        })
}
impl Workspace {
    pub(in crate::publisher) fn channel_profile(
        &self,
        scope: &str,
    ) -> Result<ChannelProfileRecord> {
        crate::publisher::channel_profile::scope(scope)?;
        read(&self.lock()?.connection, scope)
    }
    pub(in crate::publisher) fn update_channel_profile(
        &self,
        scope: &str,
        revision: u64,
        change: impl FnOnce(&mut ChannelProfileRecord) -> Result<()>,
    ) -> Result<ChannelProfileRecord> {
        crate::publisher::channel_profile::scope(scope)?;
        let mut data = self.lock()?;
        let tx = data.connection.transaction()?;
        let mut record = read(&tx, scope)?;
        if record.draft.revision != revision {
            return Err(Error::business(
                "channel_profile_conflict",
                "频道草稿已改变，请重新读取后核对；当前输入仍保留。",
            ));
        }
        change(&mut record)?;
        record.draft.revision = revision
            .checked_add(1)
            .ok_or_else(|| invalid("草稿版本已超出范围。"))?;
        tx.execute("INSERT INTO channel_profile_drafts VALUES(?1,?2) ON CONFLICT(scope) DO UPDATE SET body=excluded.body",params![scope,serde_json::to_string(&record)?])?;
        tx.commit()?;
        Ok(record)
    }
}
