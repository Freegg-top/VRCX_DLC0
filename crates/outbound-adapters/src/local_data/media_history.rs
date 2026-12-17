//! 解析历史（`media_parse_history`）的读侧适配：桌面壳只经由这里触达持久化查询。
//!
//! 与 `browse_history.rs` 同一个分层：`runtime-host-desktop` 不直接引用
//! `vrcx_0_persistence`（架构测试 `desktop_runtime_host_reaches_infrastructure_only_through_listed_modules`
//! 守着这条线），查询统一挂在出站适配器上。

use vrcx_0_contracts::media_history::{MediaParseHistoryInput, MediaParseHistoryRow};

use super::LocalDataStore;
use crate::Result;

impl LocalDataStore {
    /// 解析历史，最新在前；`limit <= 0` 用持久层默认值。
    pub fn media_history_list(&self, limit: i64) -> Result<Vec<MediaParseHistoryRow>> {
        Ok(vrcx_0_persistence::media_history::list(
            self.db.as_ref(),
            limit,
        )?)
    }

    /// 记录一次解析（同一内容 24 小时内只刷新不重复插入）。
    pub fn media_history_upsert(
        &self,
        input: MediaParseHistoryInput,
    ) -> Result<MediaParseHistoryRow> {
        Ok(vrcx_0_persistence::media_history::upsert(
            self.db.as_ref(),
            input,
        )?)
    }

    pub fn media_history_remove(&self, id: i64) -> Result<i64> {
        Ok(vrcx_0_persistence::media_history::remove(
            self.db.as_ref(),
            id,
        )?)
    }

    pub fn media_history_clear(&self) -> Result<i64> {
        Ok(vrcx_0_persistence::media_history::clear(self.db.as_ref())?)
    }
}
