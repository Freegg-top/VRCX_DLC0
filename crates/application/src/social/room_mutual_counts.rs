use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::future::BoxFuture;
use moka::future::Cache;
use serde::{Deserialize, Serialize};
use vrcx_0_application_core::{
    RateLimitBackoff, RequestPacer, Result, RuntimeAuthScope, RuntimeAuthScopeObserver,
    RuntimeAuthScopeSnapshot,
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
    /// 当前房内需要查询的目标玩家（前端只排除自己；好友同样查询，对齐老版
    /// VRCX-DLC 的房内玩家共同好友角标）。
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
    /// 清空时整张替换为新缓存实例，不依赖 moka `invalidate_all()` 的惰性失效时序。
    cache: Arc<Mutex<Cache<RoomMutualCountsCacheKey, RoomMutualCountsValue>>>,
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
            cache: Arc::new(Mutex::new(Self::new_cache())),
        }
    }

    fn new_cache() -> Cache<RoomMutualCountsCacheKey, RoomMutualCountsValue> {
        Cache::builder()
            .max_capacity(ROOM_MUTUAL_COUNTS_CACHE_CAPACITY)
            .time_to_live(ROOM_MUTUAL_COUNTS_CACHE_TTL)
            .build()
    }

    fn cache_handle(&self) -> Cache<RoomMutualCountsCacheKey, RoomMutualCountsValue> {
        self.cache
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    /// 清空全部缓存（加/删好友、登出 / 切换账号时调用）。
    ///
    /// 直接换一张全新的缓存实例：旧缓存里尚未过期的条目立即不可见，清理语义
    /// 确定、不依赖 moka 的惰性失效细节；此前已开始的在途请求写入的也是旧实例
    /// （随引用归零销毁），不会把旧好友关系下的计数写进新缓存。
    /// 共享限速器保持原样：清缓存不会重置 5/s 限速预算。
    pub fn invalidate_all(&self) {
        let mut cache = self.cache.lock().unwrap_or_else(|error| error.into_inner());
        *cache = Self::new_cache();
    }

    #[cfg(test)]
    async fn cached_entry_count(&self) -> u64 {
        let cache = self.cache_handle();
        cache.run_pending_tasks().await;
        cache.entry_count()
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
        // 在本次调用的开头取一张缓存句柄：中途若发生清空（加/删好友），
        // 本次在途请求继续写旧实例（随引用归零销毁），下一次调用必然用新实例。
        let cache = self.cache_handle();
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
            if let Some(cached) = cache.get(&key).await {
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
                    cache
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
                    cache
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

/// 认证作用域变化（登出 / 切换账号）时清空房内共同好友计数缓存。
///
/// `RuntimeAuthScope::add_observer` 只保存弱引用，调用方（桌面宿主服务层）
/// 必须自己持有强引用，否则观察者会被提前回收。
pub struct RoomMutualCountsAuthScopeObserver {
    runtime: RoomMutualCountsRuntime,
}

impl RoomMutualCountsAuthScopeObserver {
    pub fn new(runtime: RoomMutualCountsRuntime) -> Self {
        Self { runtime }
    }
}

impl RuntimeAuthScopeObserver for RoomMutualCountsAuthScopeObserver {
    fn runtime_auth_scope_changed(&self, _snapshot: &RuntimeAuthScopeSnapshot) {
        self.runtime.invalidate_all();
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

    /// 卡住首次请求直到外部放行的远端源（验证在途请求与清空缓存的交互）。
    struct GatedSource {
        started: tokio::sync::Notify,
        release: tokio::sync::Notify,
        payload: String,
        calls: AtomicUsize,
    }

    impl RoomMutualCountsSource for GatedSource {
        fn mutual_counts<'a>(
            &'a self,
            _endpoint: &'a str,
            _user_id: &'a str,
        ) -> futures_util::future::BoxFuture<'a, Result<(i32, String)>> {
            Box::pin(async move {
                self.calls.fetch_add(1, Ordering::SeqCst);
                self.started.notify_one();
                self.release.notified().await;
                Ok((200, self.payload.clone()))
            })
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

    #[tokio::test(start_paused = true)]
    async fn invalidate_all_forces_a_remote_refetch_after_cache_hit() {
        let source = Arc::new(ScriptedSource::new(vec![
            ok_payload(3, 2),
            ok_payload(5, 1),
        ]));
        let runtime = RoomMutualCountsRuntime::new();
        let auth_scope = scope();

        let first = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, vec![entry("usr_a", Some(3), Some(2), false)]);
        // 缓存命中（不发远端）→ 清空 → 下一次查询必须重新请求远端并拿到新值
        let cached = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(cached, first);
        assert_eq!(source.call_count(), 1);
        assert_eq!(runtime.cached_entry_count().await, 1);

        runtime.invalidate_all();
        assert_eq!(runtime.cached_entry_count().await, 0);

        let refetched = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(refetched, vec![entry("usr_a", Some(5), Some(1), false)]);
        assert_eq!(source.call_count(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn invalidate_all_keeps_the_shared_pacer_budget() {
        let runtime = RoomMutualCountsRuntime::new();
        let start = tokio::time::Instant::now();

        runtime.pacer.acquire_slot().await;
        runtime.invalidate_all();
        runtime.pacer.acquire_slot().await;

        // 清缓存不重置限速器：第二个槽位仍要等满 200ms 间隔
        assert_eq!(start.elapsed(), ROOM_MUTUAL_REQUEST_INTERVAL);
    }

    #[tokio::test]
    async fn logout_through_auth_scope_observer_clears_cached_counts() {
        let auth_scope = RuntimeAuthScope::new();
        let runtime = RoomMutualCountsRuntime::new();
        let observer = Arc::new(RoomMutualCountsAuthScopeObserver::new(runtime.clone()));
        auth_scope.add_observer(observer.clone());
        auth_scope.set("usr_self", "https://api.example.test/api/1/");

        let source = Arc::new(ScriptedSource::new(vec![ok_payload(3, 2)]));
        let first = runtime
            .get_room_mutual_counts(source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(first, vec![entry("usr_a", Some(3), Some(2), false)]);
        assert_eq!(runtime.cached_entry_count().await, 1);

        // 登出（auth scope 清空）→ 观察者把整张缓存换掉，不留旧会话条目
        auth_scope.set("", "");
        assert!(!auth_scope.snapshot().active);
        assert_eq!(runtime.cached_entry_count().await, 0);
        assert_eq!(source.call_count(), 1);
        // 观察者强引用在测试结束前保持存活（RuntimeAuthScope 只持有弱引用）
        drop(observer);
    }

    #[tokio::test(flavor = "current_thread", start_paused = true)]
    async fn invalidating_during_an_in_flight_fetch_discards_its_cache_write() {
        let runtime = RoomMutualCountsRuntime::new();
        let auth_scope = scope();
        let source = Arc::new(GatedSource {
            started: tokio::sync::Notify::new(),
            release: tokio::sync::Notify::new(),
            payload: r#"{"friends":3,"groups":2}"#.into(),
            calls: AtomicUsize::new(0),
        });
        let task = {
            let runtime = runtime.clone();
            let source = Arc::clone(&source);
            let auth_scope = auth_scope.clone();
            tokio::spawn(async move {
                runtime
                    .get_room_mutual_counts(source, &auth_scope, input(&["usr_a"]))
                    .await
            })
        };
        // 等首个远端请求真正开始，再在在途期间清空缓存
        source.started.notified().await;
        runtime.invalidate_all();
        source.release.notify_waiters();

        let first = task.await.unwrap().unwrap();
        assert_eq!(first, vec![entry("usr_a", Some(3), Some(2), false)]);
        // 在途请求写进的是已被替换掉的旧缓存，不会回填到新缓存
        assert_eq!(runtime.cached_entry_count().await, 0);

        let next_source = Arc::new(ScriptedSource::new(vec![ok_payload(5, 1)]));
        let next = runtime
            .get_room_mutual_counts(next_source.clone(), &auth_scope, input(&["usr_a"]))
            .await
            .unwrap();
        assert_eq!(next, vec![entry("usr_a", Some(5), Some(1), false)]);
        assert_eq!(next_source.call_count(), 1);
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
