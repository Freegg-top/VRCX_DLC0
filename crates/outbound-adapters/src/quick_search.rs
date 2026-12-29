use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application::social::QuickSearchDetailStore;
use vrcx_0_application_core::Result;
use vrcx_0_contracts::friend_log::FriendLogCurrentOutput;
use vrcx_0_core::friends::FriendRecord;
use vrcx_0_core::OwnerId;
use vrcx_0_persistence::{
    memos::{memo_list_user_notes, memo_list_users, memo_noted_user_names},
    DatabaseService,
};

pub struct LocalQuickSearchDetailStore {
    db: Arc<DatabaseService>,
}

impl LocalQuickSearchDetailStore {
    pub fn new(db: Arc<DatabaseService>) -> Self {
        Self { db }
    }
}

impl QuickSearchDetailStore for LocalQuickSearchDetailStore {
    fn user_memos(&self) -> Result<Vec<(String, String)>> {
        memo_list_users(&self.db)
            .map(|rows| {
                rows.into_iter()
                    .map(|row| (row.user_id, row.memo))
                    .collect()
            })
            .map_err(crate::Error::from)
    }

    fn user_notes(&self, owner: OwnerId) -> Result<Vec<(String, String)>> {
        memo_list_user_notes(&self.db, owner)
            .map(|rows| {
                rows.into_iter()
                    .map(|row| (row.user_id, row.note))
                    .collect()
            })
            .map_err(crate::Error::from)
    }

    fn friend_roster(&self, owner: OwnerId) -> Result<Vec<FriendRecord>> {
        vrcx_0_persistence::friends::friend_log_current_list(&self.db, owner.as_str().to_string())
            .map(|rows| {
                rows.into_iter()
                    .map(friend_record_from_roster_row)
                    .collect()
            })
            .map_err(crate::Error::from)
    }

    fn noted_user_names(&self, owner: &OwnerId) -> Result<HashMap<String, String>> {
        memo_noted_user_names(&self.db, owner).map_err(crate::Error::from)
    }
}

/// 本地名册行 → 快速搜索的好友记录。
///
/// 名册只落盘了渲染需要的档案子集（`profile_json`）；解出来后平铺进
/// `extra`，这样重启后非活跃账号的好友也能显示状态描述与颜色等字段。
fn friend_record_from_roster_row(row: FriendLogCurrentOutput) -> FriendRecord {
    let mut record = FriendRecord {
        id: row.user_id,
        display_name: row.display_name.into(),
        icon_url: row.avatar_url,
        ..FriendRecord::default()
    };
    let Some(profile_json) = row.profile_json.as_deref() else {
        return record;
    };
    let Ok(Value::Object(profile)) = serde_json::from_str::<Value>(profile_json) else {
        return record;
    };
    if let Some(status) = profile.get("status").and_then(Value::as_str) {
        record.status = status.into();
    }
    if let Some(status_description) = profile.get("statusDescription").and_then(Value::as_str) {
        record.status_description = status_description.into();
    }
    record.extra = profile;
    record
}
