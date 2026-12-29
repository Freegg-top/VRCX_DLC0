use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use vrcx_0_core::json::JsonExt;

pub const PROFILE_BIO_SCAN_INTERVAL: Duration = Duration::from_secs(3);
/// 被限流 / 登录失效 / 服务器错误后的等待。
pub const PROFILE_BIO_SCAN_PAUSE: Duration = Duration::from_secs(5 * 60);
/// 所有好友都还没到重查时间时隔多久再看一眼（和被限流后的等待是两回事）。
pub const PROFILE_BIO_SCAN_IDLE_RETRY: Duration = Duration::from_secs(15);
/// 好友资料在「加载好友详情」时多久之内不重复拉取。
pub const PROFILE_BIO_SCAN_MIN_AGE: Duration = Duration::from_secs(2 * 60 * 60);
/// 后台轮询时每位好友两次简介检查之间的目标间隔。请求仍然每 3 秒发一位，所以
/// 实际间隔 = max(这个值, 好友人数 × 3 秒)：50 位好友约 2.5 分钟轮到一次。
/// 请求频率的上限不会因为调小这个值而变高。
pub const PROFILE_BIO_RECHECK_INTERVAL: Duration = Duration::from_secs(60);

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
