use super::*;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct SelectionPolicy {
    pub hot_percent: u8,
    pub min_duration_seconds: Option<u32>,
    pub max_duration_seconds: Option<u32>,
}

impl Default for SelectionPolicy {
    fn default() -> Self {
        Self {
            hot_percent: 60,
            min_duration_seconds: None,
            max_duration_seconds: None,
        }
    }
}

impl SelectionPolicy {
    pub(in crate::publisher) fn validate(&self) -> Result<()> {
        let valid_boundary = |value: u32| (60..=86400).contains(&value) && value.is_multiple_of(60);
        if self.hot_percent > 100
            || self
                .min_duration_seconds
                .is_some_and(|value| !valid_boundary(value))
            || self
                .max_duration_seconds
                .is_some_and(|value| !valid_boundary(value))
            || matches!((self.min_duration_seconds, self.max_duration_seconds), (Some(min), Some(max)) if min > max)
        {
            return Err(invalid(
                "请核对选片比例和时长范围，时长按1至1440整分钟填写。",
            ));
        }
        Ok(())
    }

    pub(in crate::publisher) fn accepts_duration(&self, seconds: Option<u64>) -> bool {
        if self.min_duration_seconds.is_none() && self.max_duration_seconds.is_none() {
            return true;
        }
        let Some(seconds) = seconds.filter(|value| *value > 0) else {
            return false;
        };
        self.min_duration_seconds
            .is_none_or(|value| seconds >= u64::from(value))
            && self
                .max_duration_seconds
                .is_none_or(|value| seconds <= u64::from(value))
    }

    pub(in crate::publisher) fn hot_at(&self, position: u64) -> bool {
        let phase = position % 100;
        let percent = u64::from(self.hot_percent);
        ((phase + 1) * percent + 50) / 100 > (phase * percent + 50) / 100
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SelectionEvidence {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub catalog_published_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_ingested_at: Option<String>,
    pub version: u8,
    pub policy: SelectionPolicy,
    pub inherited: bool,
    pub phase: u8,
    pub duration_seconds: Option<u64>,
    pub source_lane: String,
}

impl SelectionEvidence {
    pub(in crate::publisher) fn validate(&self) -> Result<()> {
        self.policy.validate()?;
        for date in [&self.catalog_published_at, &self.first_ingested_at]
            .into_iter()
            .flatten()
        {
            timestamp(date)?;
        }
        if self.version != 1
            || self.phase >= 100
            || !matches!(self.source_lane.as_str(), "hot" | "fresh")
            || (self.policy.hot_percent == 0 && self.source_lane != "fresh")
            || (self.policy.hot_percent == 100 && self.source_lane != "hot")
            || !self.policy.accepts_duration(self.duration_seconds)
        {
            return Err(invalid(
                "选片规则或时长证据无效，请保留批次记录后核对版本。",
            ));
        }
        Ok(())
    }
}
