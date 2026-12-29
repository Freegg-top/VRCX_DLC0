use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use vrcx_0_core::json::JsonExt;

pub const PROFILE_BIO_SCAN_INTERVAL: Duration = Duration::from_secs(3);
pub const PROFILE_BIO_SCAN_PAUSE: Duration = Duration::from_secs(5 * 60);
/// 每位好友两次简介检查之间的最短间隔：2 小时内不重复查
/// （2026-12-29 由 12 小时缩短，简介变更通常 2 小时内就能发现；扫描仍是 3 秒一位，
/// 好友很多时只是轮次接得更快，瞬时请求频率不变）。
pub const PROFILE_BIO_SCAN_MIN_AGE: Duration = Duration::from_secs(2 * 60 * 60);

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ProfileBioRecord {
    pub bio: String,
    pub bio_links: Vec<String>,
    pub checked_at: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProfileBioObservation {
    pub user_id: String,
    pub display_name: String,
    pub bio: String,
    pub bio_links: Vec<String>,
}

impl ProfileBioObservation {
    pub fn from_profile(profile: &Value) -> Option<Self> {
        let user_id = profile.trimmed_text("id");
        if !user_id.starts_with("usr_") {
            return None;
        }
        Some(Self {
            user_id,
            display_name: profile.trimmed_text("displayName"),
            bio: profile.get("bio")?.as_str()?.trim().to_string(),
            bio_links: profile
                .get("bioLinks")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::trim)
                .filter(|link| !link.is_empty())
                .map(str::to_string)
                .collect(),
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecordedProfileBio {
    pub observation: ProfileBioObservation,
    pub observed_at: String,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ProfileBioOutput {
    pub user_id: String,
    pub bio: String,
    pub bio_links: Vec<String>,
}
