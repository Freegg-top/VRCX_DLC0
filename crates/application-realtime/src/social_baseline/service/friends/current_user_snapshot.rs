use std::collections::{HashMap, HashSet};

use serde_json::Value;
use vrcx_0_core::friends::StateBucket;

use super::super::{object_field, object_field_string, string_array_field, unique_push};

pub(super) struct CurrentUserSnapshotView {
    pub(super) user_id: String,
    pub(super) state_by_id: HashMap<String, StateBucket>,
    pub(super) state_order_ids: Vec<String>,
    /// 纯官方好友序：只有 `friends` 数组（不掺在线 / 离线分类数组）。
    /// 好友序号重编只认这份顺序。
    pub(super) friend_ids: Vec<String>,
    pub(super) has_friend_list: bool,
}

impl CurrentUserSnapshotView {
    pub(super) fn from_raw(snapshot: &Value) -> Self {
        let mut state_by_id = HashMap::new();
        let mut state_order_ids = Vec::new();
        let mut friend_ids = Vec::new();
        let mut seen = HashSet::new();
        // 好友序只认 `friends`：它是完整好友列表且按添加好友的先后排列
        // （老 VRCX 也只读这一个数组，见 VRCX-src friend.js）。其余三个
        // 数组只是它的子集 / 在线分类，拿来拼顺序会让好友序号随在线状态
        // 漂移；它们只用来补充 / 覆盖在场档。
        for user_id in string_array_field(snapshot, "friends") {
            if user_id.is_empty() {
                continue;
            }
            if !seen.contains(user_id.as_str()) {
                friend_ids.push(user_id.clone());
            }
            unique_push(&mut state_order_ids, &mut seen, user_id.clone());
            state_by_id.insert(user_id, StateBucket::Offline);
        }
        for (key, bucket) in [
            ("offlineFriends", StateBucket::Offline),
            ("activeFriends", StateBucket::Active),
            ("onlineFriends", StateBucket::Online),
        ] {
            for user_id in string_array_field(snapshot, key) {
                if user_id.is_empty() {
                    continue;
                }
                // 防御：分类数组里出现 `friends` 之外的 id（载荷不完整）时，
                // 追加在官方好友序之后，宁可多保留也不能丢好友。
                if !seen.contains(user_id.as_str()) {
                    unique_push(&mut state_order_ids, &mut seen, user_id.clone());
                }
                state_by_id.insert(user_id, bucket);
            }
        }
        Self {
            user_id: object_field_string(snapshot, &["id"]),
            state_by_id,
            state_order_ids,
            friend_ids,
            has_friend_list: object_field(snapshot, "friends").is_some_and(Value::is_array),
        }
    }
}
