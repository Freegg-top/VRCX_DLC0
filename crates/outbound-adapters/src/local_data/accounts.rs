use vrcx_0_contracts::account::AccountOverview;
use vrcx_0_core::OwnerId;

use super::LocalDataStore;
use crate::Result;

impl LocalDataStore {
    /// 每个已保存账号的本地数据量摘要（显式跨 owner 聚合，只做计数）。
    pub fn account_overview_list(
        &self,
        owner_user_ids: Vec<OwnerId>,
    ) -> Result<Vec<AccountOverview>> {
        Ok(vrcx_0_persistence::account_overview::account_overview_list(
            self.db.as_ref(),
            &owner_user_ids,
        )?)
    }
}

impl LocalDataStore {
    /// 各账号的好友名册 id 快照（多账号好友归属，Rust-D）。
    /// 显式跨 owner 聚合：按调用方给出的账号读各自 `{prefix}_friend_log_current`。
    pub fn account_friend_rosters(
        &self,
        owner_user_ids: Vec<OwnerId>,
    ) -> Result<Vec<vrcx_0_contracts::account::AccountFriendRoster>> {
        Ok(owner_user_ids
            .iter()
            .filter_map(|owner| {
                let owner = owner.as_str();
                vrcx_0_persistence::account_overview::account_friend_roster_rows(
                    self.db.as_ref(),
                    owner,
                )
                .ok()
                .map(|friends| {
                    let friend_user_ids =
                        friends.iter().map(|entry| entry.user_id.clone()).collect();
                    vrcx_0_contracts::account::AccountFriendRoster {
                        owner_user_id: OwnerId::new(owner),
                        friend_user_ids,
                        friends,
                    }
                })
            })
            .collect())
    }
}
