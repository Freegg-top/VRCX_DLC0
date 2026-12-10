use std::sync::Arc;

use futures_util::future::BoxFuture;
use vrcx_0_application::social::RoomMutualCountsSource;
use vrcx_0_application_core::{Result, WebClient};
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_vrchat_protocol::users::user_mutual_counts_get_input;

/// 本地房内玩家 mutual 计数源：通过 WebClient 直连 VRChat API。
pub struct LocalRoomMutualCountsSource {
    web: Arc<WebClient>,
}

impl LocalRoomMutualCountsSource {
    pub fn new(web: Arc<WebClient>) -> Self {
        Self { web }
    }
}

impl RoomMutualCountsSource for LocalRoomMutualCountsSource {
    fn mutual_counts<'a>(
        &'a self,
        endpoint: &'a str,
        user_id: &'a str,
    ) -> BoxFuture<'a, Result<(i32, String)>> {
        Box::pin(async move {
            // 复用 vrchat-protocol 已有的 users/{id}/mutuals 端点封装
            let request =
                user_mutual_counts_get_input(endpoint.to_string(), user_id.to_string())?.1;
            let response = self.web.execute_api(request, VrchatScope::Vrchat).await?;
            Ok((response.status, response.data))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_an_empty_user_id() {
        // 协议层在构建请求前校验 userId，空 id 不会发请求
        let error =
            user_mutual_counts_get_input("https://api.example.test/api/1".into(), String::new())
                .unwrap_err();
        assert!(error.to_string().contains("requires userId"));
    }
}
