use futures_util::future::BoxFuture;
use serde_json::Value;
use vrcx_0_application_core::Result;
use vrcx_0_contracts::vrchat_api::VrchatResponse;
use vrcx_0_contracts::{
    AvatarTagOutput, AvatarTimeSpentOutput, FriendAvatarDeletedStatus, FriendAvatarUsageRow,
};

pub trait AvatarFeedCleanupStore: Send + Sync {
    fn purge_avatar_feed(&self, user_id: String, cutoff_date: Option<String>) -> Result<i64>;
    fn vacuum_if_fragmented(&self) -> Result<bool>;
}

/// 好友的模型页：本地聚合与删除探测结论的存取端口。
pub trait FriendAvatarUsageStore: Send + Sync {
    /// 按好友聚合 feed_avatar 换模动态（`friend_user_id` 为空则返回全部好友）。
    fn friend_avatar_usage(
        &self,
        current_user_id: String,
        friend_user_id: String,
    ) -> Result<Vec<FriendAvatarUsageRow>>;
    /// 读取已缓存的删除探测结论。
    fn friend_avatar_deleted(
        &self,
        probe_keys: &[String],
    ) -> Result<Vec<FriendAvatarDeletedStatus>>;
    /// 写入/清除一条删除探测结论（`deleted = false` 清除条目以便重试）。
    fn store_friend_avatar_deleted(&self, status: FriendAvatarDeletedStatus) -> Result<()>;
}

pub trait MyAvatarsStore: Send + Sync {
    fn avatar_tags(&self) -> Result<Vec<AvatarTagOutput>>;
    fn avatar_time_spent(&self, owner_user_id: String) -> Result<Vec<AvatarTimeSpentOutput>>;
}

pub trait AvatarCacheStore: Send + Sync {
    fn remove_cached_avatar(&self, avatar_id: String) -> Result<()>;
}

#[derive(Clone, Debug)]
pub enum AvatarRemoteMutation {
    Select {
        avatar_id: String,
        fallback: bool,
    },
    Save {
        avatar_id: String,
        params: crate::remote::AvatarUpdateRequest,
    },
    Delete {
        avatar_id: String,
    },
    CreateImpostor {
        avatar_id: String,
    },
    DeleteImpostor {
        avatar_id: String,
    },
    SendModeration {
        avatar_id: String,
    },
    DeleteModeration {
        avatar_id: String,
    },
}

pub type AvatarRemoteFuture<'a, T> = BoxFuture<'a, Result<T>>;

pub trait AvatarRemote: Send + Sync {
    fn moderations<'a>(
        &'a self,
        endpoint: &'a str,
        command: &'a str,
        detail: &'a str,
    ) -> AvatarRemoteFuture<'a, VrchatResponse>;
    fn my_avatar_page<'a>(
        &'a self,
        endpoint: &'a str,
        page_size: i32,
        offset: i32,
    ) -> AvatarRemoteFuture<'a, Vec<Value>>;
    fn mutate<'a>(
        &'a self,
        endpoint: &'a str,
        command: &'a str,
        detail: &'a str,
        mutation: AvatarRemoteMutation,
    ) -> AvatarRemoteFuture<'a, VrchatResponse>;
}
