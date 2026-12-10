use futures_util::future::BoxFuture;
use std::time::Duration;

use vrcx_0_application_core::{Result, RuntimeAuthScope};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_contracts::FriendAvatarDeletedStatus;
use vrcx_0_core::vrchat_endpoints::normalize_vrchat_api_endpoint;
use vrcx_0_vrchat_protocol::avatars::{avatar_file_get_input, avatar_get_input};

use super::FriendAvatarUsageStore;

/// 单次 404 探测的超时：探测由页面懒触发，不能拖住批量请求。
const FRIEND_AVATAR_PROBE_TIMEOUT: Duration = Duration::from_secs(5);

/// 好友的模型页：懒探测需要的远程端口（VRChat API）。
///
/// 独立于 `AvatarRemote`：探测只需要「发一个请求、拿状态码」，与既有
/// 管理类远程操作（穿模/改名/删除等）语义不同，端口保持窄接口。
pub trait FriendAvatarProbeRemote: Send + Sync {
    fn send(
        &self,
        input: VrchatRequest,
        scope: VrchatScope,
    ) -> BoxFuture<'_, Result<VrchatResponse>>;
}

/// 好友的模型页：删除探测结论。
///
/// 主信号：封面 fileId 反查出的 avatarId 上 `GET /avatars/{id}` 返回 404；
/// 兜底信号：无 avatarId 时 `GET /file/{fileId}` 返回 404。
/// 两条路径都只认明确的 404；网络错误、403、429 等一律保持未判定。
/// 确认删除的结论持久化到本地 configs 表（跨会话保留）；
/// 存活结论不落库，由前端在本会话内自行标记。
pub async fn probe_friend_avatar_deletion(
    remote: &dyn FriendAvatarProbeRemote,
    store: &dyn FriendAvatarUsageStore,
    auth_scope: &RuntimeAuthScope,
    probe_key: String,
    probe_kind: String,
) -> Result<FriendAvatarDeletedStatus> {
    let probe_key = probe_key.trim().to_string();
    if probe_key.is_empty() {
        return Err(vrcx_0_application_core::Error::Custom(
            "Friend avatar deletion probe requires a probe key.".into(),
        ));
    }
    let endpoint = normalize_vrchat_api_endpoint(Some(auth_scope.snapshot().endpoint.as_str()));
    let request = match probe_kind.as_str() {
        "file" => avatar_file_get_input(endpoint, probe_key.clone()),
        _ => avatar_get_input(endpoint, probe_key.clone()),
    }
    .map(|(_, request)| request)?;
    let response = send_probe(remote, request).await?;
    let deleted = response
        .as_ref()
        .map(|response| response.status == 404)
        .unwrap_or(false);
    let status = FriendAvatarDeletedStatus {
        probe_key,
        probe_kind,
        deleted,
        probed_at: now_iso(),
    };
    // 只在明确 404 时落缓存（deleted = true）；其余情况不写，
    // 保持未判定，下次可重试。与原版行为一致：删除结论跨会话保留，
    // 存活结论仅在本会话内生效（前端内存标记，不进 DB）。
    if status.deleted {
        store.store_friend_avatar_deleted(status.clone())?;
    }
    Ok(status)
}

/// 发送一次探测请求：只关心状态码，成功响应与任何 HTTP 状态都算「有结论」，
/// 超时或传输失败返回 None（未判定）。
async fn send_probe(
    remote: &dyn FriendAvatarProbeRemote,
    request: VrchatRequest,
) -> Result<Option<VrchatResponse>> {
    match tokio::time::timeout(
        FRIEND_AVATAR_PROBE_TIMEOUT,
        remote.send(request, VrchatScope::Vrchat),
    )
    .await
    {
        Ok(Ok(response)) => Ok(Some(response)),
        Ok(Err(_)) => Ok(None),
        Err(_) => Ok(None),
    }
}

fn now_iso() -> String {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default();
    chrono::DateTime::from_timestamp_millis(now.as_millis() as i64)
        .map(|value| value.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use vrcx_0_application_core::Error;
    use vrcx_0_contracts::FriendAvatarUsageRow;

    /// 可编程的探测端口替身：按顺序返回预设状态码（None 表示传输失败）。
    struct FakeRemote {
        responses: Mutex<Vec<Option<i32>>>,
        seen_paths: Mutex<Vec<String>>,
    }

    impl FakeRemote {
        fn new(responses: Vec<Option<i32>>) -> Self {
            Self {
                responses: Mutex::new(responses),
                seen_paths: Mutex::new(Vec::new()),
            }
        }

        fn last_path(&self) -> String {
            self.seen_requests().last().cloned().unwrap_or_default()
        }

        fn seen_requests(&self) -> Vec<String> {
            self.seen_paths.lock().unwrap().clone()
        }
    }

    impl FriendAvatarProbeRemote for FakeRemote {
        fn send(
            &self,
            input: VrchatRequest,
            _scope: VrchatScope,
        ) -> BoxFuture<'_, Result<VrchatResponse>> {
            let path = input.path.unwrap_or_default();
            let next = self.responses.lock().unwrap().remove(0);
            self.seen_paths.lock().unwrap().push(path);
            Box::pin(async move {
                match next {
                    Some(status) => Ok(VrchatResponse {
                        status,
                        data: "{}".into(),
                    }),
                    None => Err(Error::Custom("network down".into())),
                }
            })
        }
    }

    /// 记录型存储替身：收集落盘的探测结论。
    #[derive(Default)]
    struct FakeStore {
        stored: Mutex<Vec<FriendAvatarDeletedStatus>>,
    }

    impl FriendAvatarUsageStore for FakeStore {
        fn friend_avatar_usage(
            &self,
            _current_user_id: String,
            _friend_user_id: String,
        ) -> Result<Vec<FriendAvatarUsageRow>> {
            Ok(Vec::new())
        }

        fn friend_avatar_deleted(
            &self,
            probe_keys: &[String],
        ) -> Result<Vec<FriendAvatarDeletedStatus>> {
            let keys: Vec<String> = probe_keys.to_vec();
            Ok(self
                .stored
                .lock()
                .unwrap()
                .iter()
                .filter(|status| keys.contains(&status.probe_key))
                .cloned()
                .collect())
        }

        fn store_friend_avatar_deleted(&self, status: FriendAvatarDeletedStatus) -> Result<()> {
            self.stored.lock().unwrap().push(status);
            Ok(())
        }
    }

    #[tokio::test]
    async fn avatar_probe_marks_deleted_only_on_explicit_404() {
        let remote = FakeRemote::new(vec![Some(404)]);
        let store = FakeStore::default();
        let scope = RuntimeAuthScope::new();

        let status = probe_friend_avatar_deletion(
            &remote,
            &store,
            &scope,
            "avtr_gone".into(),
            "avatar".into(),
        )
        .await
        .unwrap();

        assert!(status.deleted);
        assert_eq!(status.probe_kind, "avatar");
        // encode_path_segment 会把下划线编码成 %5F。
        assert_eq!(remote.last_path(), "avatars/avtr%5Fgone");
        let stored = store.stored.lock().unwrap();
        assert_eq!(stored.len(), 1);
        assert!(stored[0].deleted);
    }

    #[tokio::test]
    async fn avatar_probe_keeps_existing_avatars_undecided_and_unstored() {
        let remote = FakeRemote::new(vec![Some(200)]);
        let store = FakeStore::default();
        let scope = RuntimeAuthScope::new();

        let status = probe_friend_avatar_deletion(
            &remote,
            &store,
            &scope,
            "avtr_alive".into(),
            "avatar".into(),
        )
        .await
        .unwrap();

        assert!(!status.deleted);
        assert!(store.stored.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn network_failures_leave_the_avatar_undecided_and_unstored() {
        let remote = FakeRemote::new(vec![None]);
        let store = FakeStore::default();
        let scope = RuntimeAuthScope::new();

        let status = probe_friend_avatar_deletion(
            &remote,
            &store,
            &scope,
            "avtr_flaky".into(),
            "avatar".into(),
        )
        .await
        .unwrap();

        assert!(!status.deleted);
        assert!(store.stored.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn file_probe_uses_the_file_endpoint_instead() {
        let remote = FakeRemote::new(vec![Some(404)]);
        let store = FakeStore::default();
        let scope = RuntimeAuthScope::new();

        let status = probe_friend_avatar_deletion(
            &remote,
            &store,
            &scope,
            "file_gone".into(),
            "file".into(),
        )
        .await
        .unwrap();

        assert!(status.deleted);
        assert_eq!(status.probe_kind, "file");
        // encode_path_segment 会把下划线编码成 %5F。
        assert!(remote.seen_requests()[0].contains("file%5Fgone"));
    }
}
