use vrcx_0_application_core::Result;
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_core::vrchat_endpoints::VRCHAT_API_DEFAULT_ENDPOINT;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::favorites::{favorite_groups_get_input, favorite_worlds_get_input};

use super::VrchatRemoteFacade;

impl VrchatRemoteFacade {
    /// 远程收藏世界列表；`acting_user_id` 为 Some(其他已保存账号) 时用该账号
    /// 的隔离客户端取数（缺省 / 与活跃账号相同 = 主会话，零回归）。
    pub async fn favorite_worlds(
        &self,
        n: i32,
        offset: i32,
        owner_id: String,
        user_id: String,
        tag: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        self.execute_as(
            "app__vrchat_favorite_worlds_get",
            format!("Getting favorite worlds offset {offset}."),
            favorite_worlds_get_input(
                VRCHAT_API_DEFAULT_ENDPOINT.into(),
                n,
                offset,
                owner_id,
                user_id,
                tag,
            ),
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 远程收藏分组列表；`acting_user_id` 语义同上。
    pub async fn favorite_groups(
        &self,
        n: i32,
        offset: i32,
        owner_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        self.execute_as(
            "app__vrchat_favorite_groups_get",
            format!("Getting favorite groups offset {offset}."),
            favorite_groups_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), n, offset, owner_id),
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }
}
