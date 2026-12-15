use std::collections::{HashMap, HashSet};

use serde_json::Value;
use vrcx_0_core::friends::StateBucket;

use super::super::{object_field, object_field_string, string_array_field, unique_push};

pub(super) struct CurrentUserSnapshotView {
    pub(super) user_id: String,
    pub(super) state_by_id: HashMap<String, StateBucket>,
    pub(super) state_order_ids: Vec<String>,
    /// 官方好友集合的 `friends` 数组顺序（去重，不掺在线 / 离线分类数组）。
    /// 好友序号重编用它做好友集合校验，以及没有 `Friend` 事件记录时的
    /// 兜底顺序。
    pub(super) friend_ids: Vec<String>,
    pub(super) has_friend_list: bool,
}

impl CurrentUserSnapshotView {
    pub(super) fn from_raw(snapshot: &Value) -> Self {
        let mut state_by_id = HashMap::new();
        let mut state_order_ids = Vec::new();
        let mut friend_ids = Vec::new();
        let mut seen = HashSet::new();
        // `friends` 是完整的官方好友集合（其余三个数组只是它的子集 / 在线
        // 分类，拿来拼顺序会让名册顺序随在线状态漂移）；这里保留它的数组
        // 顺序，作为好友序号重编的兜底顺序。分类数组只补充 / 覆盖在场档。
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
