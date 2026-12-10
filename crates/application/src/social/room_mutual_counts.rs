use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use moka::future::Cache;
use serde::{Deserialize, Serialize};
use vrcx_0_application_core::{
    RateLimitBackoff, RequestPacer, Result, RuntimeAuthScope, RuntimeAuthScopeSnapshot,
};

use crate::scope_gate::ScopeGate;

// ── 房内玩家共同好友/共同群组计数 ───────────────────────────
// 迁移自 VRCX_DLC fork 的 mutualCoordinator 语义：
// - 15 分钟 TTL 缓存
// - 限速 5 请求/秒（模块级共享 pacer，防止并发调用叠加超限）
// - 瞬态失败（429/5xx/网络层）不写零值缓存（原版铁律：失败不缓存，避免假 0）
// - 403/404 视为目标用户关闭了共同好友显示（optedOut），缓存为永久不可用

const GATE: ScopeGate = ScopeGate::new("Room mutual counts");

/// 缓存 TTL：15 分钟，与原版 MUTUAL_CACHE_TTL 对齐。
const ROOM_MUTUAL_COUNTS_CACHE_TTL: Duration = Duration::from_secs(15 * 60);
/// 缓存容量：房内玩家数量级 + 余量。
const ROOM_MUTUAL_COUNTS_CACHE_CAPACITY: u64 = 512;
/// 限速：5 请求/秒 → 相邻请求间隔 200ms，与原版 MUTUAL_RATE_PER_SECOND 对齐。
const ROOM_MUTUAL_REQUEST_INTERVAL: Duration = Duration::from_millis(200);
/// 瞬态失败退避：500ms 起，最多 4 次重试（与 mutual_graph_fetch 对齐）。
const ROOM_MUTUAL_BACKOFF: RateLimitBackoff = RateLimitBackoff::new(Duration::from_millis(500), 4);

#[derive(Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RoomMutualCountsInput {
    /// 当前房内需要查询的目标玩家（不含自己/好友由前端过滤）。
    pub user_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RoomMutualCountsEntry {
    pub user_id: String,
    /// 共同好友数；None 表示本次未取到（瞬态失败不缓存）。
    pub friends: Option<u32>,
    /// 共同群组数；None 表示本次未取到（瞬态失败不缓存）。
    pub groups: Option<u32>,
    /// 目标用户关闭了共同好友显示（403/404），该用户房内不再查询。
    pub opted_out: bool,
}

impl PartialEq for RoomMutualCountsEntry {
    fn eq(&self, other: &Self) -> bool {
        self.user_id == other.user_id
            && self.friends == other.friends
            && self.groups == other.groups
            && self.opted_out == other.opted_out
    }
}

/// 单个用户的 mutual 计数缓存值。瞬态失败根本不进缓存（铁律），
/// 因此缓存里的值只有两种：成功取到的计数，或 optedOut 标记。
#[derive(Clone, Debug)]
struct RoomMutualCountsValue {
    friends: u32,
    groups: u32,
    opted_out: bool,
}

#[derive(Hash, PartialEq, Eq, Clone)]
struct RoomMutualCountsCacheKey {
    auth_generation: u64,
    current_user_id: String,
    endpoint: String,
    target_user_id: String,
}

/// 远端源抽象：执行一次 `users/{id}/mutuals` 请求。
pub trait RoomMutualCountsSource: Send + Sync {
    /// 返回 (HTTP 状态, 响应体)。
    fn mutual_counts<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
    ) -> BoxFuture<'a, Result<(i32, String)>>;
}

/// 房内 mutual 计数运行时：跨命令共享的 pacer + TTL 缓存。
#[derive(Clone)]
pub struct RoomMutualCountsRuntime {
    /// 模块级共享限速器：所有房内批量查询共用 5/s 预算。
    pacer: Arc<RequestPacer>,
    cache: Cache<RoomMutualCountsCacheKey, RoomMutualCountsValue>,
}

impl Default for RoomMutualCountsRuntime {
    fn default() -> Self {
        Self::new()
    }
}

impl RoomMutualCountsRuntime {
    pub fn new() -> Self {
        Self {
            pacer: Arc::new(RequestPacer::new(ROOM_MUTUAL_REQUEST_INTERVAL)),
            cache: Cache::builder()
                .max_capacity(ROOM_MUTUAL_COUNTS_CACHE_CAPACITY)
                .time_to_live(ROOM_MUTUAL_COUNTS_CACHE_TTL)
                .build(),
        }
    }

    /// 批量查询房内玩家的 mutual 计数。
    /// - 缓存命中（含 optedOut）直接返回，不发请求
    /// - 瞬态失败：该用户 friends/groups 返回 None，且不写任何缓存条目
    pub async fn get_room_mutual_counts(
        &self,
        source: Arc<dyn RoomMutualCountsSource>,
        auth_scope: &RuntimeAuthScope,
        input: RoomMutualCountsInput,
    ) -> Result<Vec<RoomMutualCountsEntry>> {
        let scope = GATE.require_active(auth_scope)?;
        // 去重 + 去空白，保持输出顺序与输入首次出现顺序一致
        let mut seen = std::collections::HashSet::new();
        let mut target_ids = Vec::with_capacity(input.user_ids.len());
        for raw_id in input.user_ids {
            let user_id = raw_id.trim().to_string();
            if user_id.is_empty() || !seen.insert(user_id.clone()) {
                continue;
            }
            target_ids.push(user_id);
        }

        let mut entries = Vec::with_capacity(target_ids.len());
        for user_id in target_ids {
            // 逐用户检查认证范围：切换账号后中止剩余查询
            GATE.ensure_matches(auth_scope, &scope)?;
            let key = RoomMutualCountsCacheKey {
                auth_generation: scope.generation,
                current_user_id: scope.current_user_id.clone(),
                endpoint: scope.endpoint.clone(),
                target_user_id: user_id.clone(),
            };
            if let Some(cached) = self.cache.get(&key).await {
                // TTL 内缓存命中：直接回放缓存的计数（optedOut 时为 0），
                // 不触发远端请求
                entries.push(RoomMutualCountsEntry {
                    user_id,
                    friends: Some(cached.friends),
                    groups: Some(cached.groups),
                    opted_out: cached.opted_out,
                });
                continue;
            }
            match fetch_mutual_counts(&self.pacer, source.as_ref(), &scope, &user_id).await {
                FetchedMutualCounts::Counts { friends, groups } => {
                    self.cache
                        .insert(
                            key,
                            RoomMutualCountsValue {
                                friends,
                                groups,
                                opted_out: false,
                            },
                        )
                        .await;
                    entries.push(RoomMutualCountsEntry {
                        user_id,
                        friends: Some(friends),
                        groups: Some(groups),
                        opted_out: false,
                    });
                }
                FetchedMutualCounts::OptedOut => {
                    // 403/404：目标用户隐藏共同好友，按原版写入 optedOut 缓存
                    self.cache
                        .insert(
                            key,
                            RoomMutualCountsValue {
                                friends: 0,
                                groups: 0,
                                opted_out: true,
                            },
                        )
                        .await;
                    entries.push(RoomMutualCountsEntry {
                        user_id,
                        friends: Some(0),
                        groups: Some(0),
                        opted_out: true,
                    });
                }
                FetchedMutualCounts::TransientFailure => {
                    // 原版铁律：瞬态失败不写零值缓存。直接返回 None 计数，
                    // 下一轮（房内刷新）会自然重试。
                    entries.push(RoomMutualCountsEntry {
                        user_id,
                        friends: None,
                        groups: None,
                        opted_out: false,
                    });
                }
            }
        }
        Ok(entries)
    }
}

enum FetchedMutualCounts {
    Counts { friends: u32, groups: u32 },
    OptedOut,
    TransientFailure,
}

async fn fetch_mutual_counts(
    pacer: &RequestPacer,
    source: &dyn RoomMutualCountsSource,
    scope: &RuntimeAuthScopeSnapshot,
    user_id: &str,
) -> FetchedMutualCounts {
    let mut attempt = 0u32;
    loop {
        // 每次尝试都先过共享限速器（5/s）
        pacer.acquire_slot().await;
        let response = match source.mutual_counts(&scope.endpoint, user_id).await {
            Ok(response) => response,
            Err(error) => {
                // 传输层失败按瞬态处理，退避后重试
                if attempt < ROOM_MUTUAL_BACKOFF.max_retries() {
                    tokio::time::sleep(ROOM_MUTUAL_BACKOFF.delay(attempt)).await;
                    attempt += 1;
                    continue;
                }
                tracing::warn!(%error, user_id, "room mutual counts request failed");
                return FetchedMutualCounts::TransientFailure;
            }
        };
        let (status, data) = response;
        if status == 403 || status == 404 {
            return FetchedMutualCounts::OptedOut;
        }
        if (200..=399).contains(&status) {
            return match parse_mutual_counts(&data) {
                Some((friends, groups)) => FetchedMutualCounts::Counts { friends, groups },
                None => {
                    // 200 但负载非法：视作瞬态失败，不缓存
                    tracing::warn!(user_id, "room mutual counts payload invalid");
                    FetchedMutualCounts::TransientFailure
                }
            };
        }
        // 429/5xx 等可重试状态：退避重试，最终失败不缓存
        if is_retryable_status(status) && attempt < ROOM_MUTUAL_BACKOFF.max_retries() {
            tokio::time::sleep(ROOM_MUTUAL_BACKOFF.delay(attempt)).await;
            attempt += 1;
            continue;
        }
        tracing::warn!(status, user_id, "room mutual counts request failed");
        return FetchedMutualCounts::TransientFailure;
    }
}

fn is_retryable_status(status: i32) -> bool {
    matches!(status, 408 | 409 | 425 | 429 | 500..=599)
}

fn parse_mutual_counts(payload: &str) -> Option<(u32, u32)> {
    let value: serde_json::Value = serde_json::from_str(payload).ok()?;
    if value.get("error").is_some() {
        return None;
    }
    let friends = value.get("friends")?.as_u64()?;
    let groups = value.get("groups")?.as_u64()?;
    Some((u32::try_from(friends).ok()?, u32::try_from(groups).ok()?))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;

    use vrcx_0_application_core::Error;

    use super::*;

    /// 可编程远端源：按调用顺序弹出预设响应，并记录调用次数。
    struct ScriptedSource {
        responses: Mutex<std::collections::VecDeque<Result<(i32, String)>>>,
        calls: AtomicUsize,
    }

    impl ScriptedSource {
        fn new(responses: Vec<Result<(i32, String)>>) -> Self {
            Self {
                responses: Mutex::new(responses.into_iter().collect()),
                calls: AtomicUsize::new(0),
            }
        }

        fn call_count(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    impl RoomMutualCountsSource for ScriptedSource {
        fn mutual_counts<'a>(
            &'a self,
            _endpoint: &'a str,
            _user_id: &'a str,
        ) -> futures_util::future::BoxFuture<'a, Result<(i32, String)>> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let next = self.responses.lock().unwrap().pop_front();
            Box::pin(std::future::ready(next.unwrap_or_else(|| {
                Err(Error::Custom("script exhausted".into()))
            })))
        }
    }

    fn scope() -> RuntimeAuthScope {
        let scope = RuntimeAuthScope::new();
        scope.set("usr_self", "https://api.example.test/api/1/");
        scope
    }

    fn ok_payload(friends: u32, groups: u32) -> Result<(i32, String)> {
        Ok((200, format!(r#"{{"friends":{friends},"groups":{groups}}}"#)))
    }

    fn input(ids: &[&str]) -> RoomMutualCountsInput {
        RoomMutualCountsInput {
            user_ids: ids.iter().map(|id| id.to_string()).collect(),
        }
    }

    fn entry(
        user_id: &str,
        friends: Option<u32>,
        groups: Option<u32>,
        opted_out: bool,
    ) -> RoomMutualCountsEntry {
        RoomMutualCountsEntry {
            user_id: user_id.into(),
            friends,
            groups,
            opted_out,
        }
    }

    #[tokio::test]
    async fn caches_counts_until_ttl_and_dedupes_ids() {
        let source = Arc::new(ScriptedSource::new(vec![ok_payload(3, 2)]));
        let runtime = RoomMutualCountsRuntime::new();
        let auth_scope = scope();

        let first = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a", "usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, vec![entry("usr_a", Some(3), Some(2), false)]);

        // 第二轮：缓存命中，不再调用远端
        let second = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, second);
        assert_eq!(source.call_count(), 1);
    }

    #[tokio::test]
    async fn opted_out_is_cached_and_skips_remote() {
        let runtime = RoomMutualCountsRuntime::new();
        let auth_scope = scope();

        // 先用一次 403 建立 optedOut 缓存
        let first_source = Arc::new(ScriptedSource::new(vec![Ok((403, String::new()))]));
        let first = runtime
            .get_room_mutual_counts(first_source, &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, vec![entry("usr_a", Some(0), Some(0), true)]);

        // 第二轮：optedOut 缓存命中，不触发远端（脚本为空，一旦调用即报错）
        let second_source = Arc::new(ScriptedSource::new(vec![]));
        let second = runtime
            .get_room_mutual_counts(second_source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, second);
        assert_eq!(second_source.call_count(), 0);
    }

    #[tokio::test]
    async fn transient_failures_are_not_cached() {
        // 503 会触发退避重试，脚本提供 4 次失败（1 次 + 最多重试）
        let source = Arc::new(ScriptedSource::new(vec![
            Ok((503, String::new())),
            Ok((503, String::new())),
            Ok((503, String::new())),
            Ok((503, String::new())),
        ]));
        let runtime = RoomMutualCountsRuntime::new();
        let auth_scope = scope();

        let first = runtime
            .get_room_mutual_counts(source, &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, vec![entry("usr_a", None, None, false)]);

        // 第二轮：失败未缓存，重新请求并成功
        let second_source = Arc::new(ScriptedSource::new(vec![ok_payload(5, 1)]));
        let second = runtime
            .get_room_mutual_counts(second_source, &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(second, vec![entry("usr_a", Some(5), Some(1), false)]);
    }

    #[tokio::test]
    async fn empty_user_ids_return_no_entries() {
        let source = Arc::new(ScriptedSource::new(vec![]));
        let runtime = RoomMutualCountsRuntime::new();
        let entries = runtime
            .get_room_mutual_counts(source, &scope(), input(&[]))
            .await
            .unwrap();
        assert!(entries.is_empty());
    }

    #[test]
    fn parses_friends_and_groups_counts() {
        assert_eq!(
            parse_mutual_counts(r#"{"friends":7,"groups":2}"#),
            Some((7, 2))
        );
        assert_eq!(
            parse_mutual_counts(r#"{"friends":0,"groups":0}"#),
            Some((0, 0))
        );
        // 非法负载一律 None（瞬态失败路径）
        assert_eq!(parse_mutual_counts(r#"{"friends":"x"}"#), None);
        assert_eq!(parse_mutual_counts(r#"{"error":{"message":"x"}}"#), None);
        assert_eq!(parse_mutual_counts("not json"), None);
    }
}
