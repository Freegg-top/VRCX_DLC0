//! 收藏批量写：动作身份（acting）运行辅助。
//!
//! 三条批量写命令（bulk remove / transfer / favorite import）共用同一套
//! 「按账号执行」语义：
//!
//! - 缺省 / 空值 / 与会话账号相同 → 主会话路径，行为与加这个端口之前完全一致；
//! - 其他已保存账号 → 该账号的隔离客户端（[`ActingAccountClient`]，独立 cookie
//!   jar）执行远端请求，本地写入落该账号的 owner 分表；
//! - 主会话的 mutation 门限 / auth scope generation 不作用于动作账号：动作账号
//!   与会话切换无关，凭据失效由隔离客户端统一返回
//!   [`ACTING_ACCOUNT_CREDENTIALS_EXPIRED`]。
//!
//! 端点只在解析身份时读一次 saved credentials：整轮运行（尤其是后台导入状态机）
//! 使用同一个端点，避免途中会话轮换改变请求目标。

use std::sync::Arc;

use vrcx_0_application_core::{Error, Result};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_core::OwnerId;

use crate::accounts::{
    acting_client_unavailable, acting_target, ActingAccountClient,
    ACTING_ACCOUNT_CREDENTIALS_EXPIRED,
};

/// 命令生命周期内有效的动作身份（端点已解析一次）。
pub(super) struct FavoriteActing<'a> {
    client: &'a dyn ActingAccountClient,
    owner: OwnerId,
    endpoint: String,
}

impl<'a> FavoriteActing<'a> {
    fn new(client: &'a dyn ActingAccountClient, owner: &OwnerId) -> Result<Self> {
        let endpoint = client.endpoint(owner)?;
        Ok(Self {
            client,
            owner: owner.clone(),
            endpoint,
        })
    }

    pub(super) fn owner(&self) -> &OwnerId {
        &self.owner
    }

    pub(super) fn endpoint(&self) -> &str {
        &self.endpoint
    }

    pub(super) async fn send(&self, request: VrchatRequest) -> Result<VrchatResponse> {
        self.client
            .send(&self.owner, request, VrchatScope::Vrchat)
            .await
    }
}

/// 后台状态机（导入）跨 await / 跨线程持有的动作身份（`Arc` 版）。
#[derive(Clone)]
pub(super) struct OwnedFavoriteActing {
    client: Arc<dyn ActingAccountClient>,
    owner: OwnerId,
    endpoint: String,
}

impl OwnedFavoriteActing {
    fn new(client: Arc<dyn ActingAccountClient>, owner: &OwnerId) -> Result<Self> {
        let endpoint = client.endpoint(owner)?;
        Ok(Self {
            client,
            owner: owner.clone(),
            endpoint,
        })
    }

    pub(super) fn owner(&self) -> &OwnerId {
        &self.owner
    }

    pub(super) fn endpoint(&self) -> &str {
        &self.endpoint
    }

    pub(super) async fn send(&self, request: VrchatRequest) -> Result<VrchatResponse> {
        self.client
            .send(&self.owner, request, VrchatScope::Vrchat)
            .await
    }
}

/// 解析动作身份；`None` / 空值 / 与活跃账号相同 → `Ok(None)`（主会话零回归）。
///
/// 其他账号但宿主没有装配动作身份端口时返回明确错误，绝不静默写活跃账号。
pub(super) fn resolve_favorite_acting<'a>(
    acting: Option<&'a dyn ActingAccountClient>,
    acting_user_id: Option<&OwnerId>,
    active_user_id: &str,
) -> Result<Option<FavoriteActing<'a>>> {
    let Some(owner) = acting_target(acting_user_id, active_user_id) else {
        return Ok(None);
    };
    let client = acting.ok_or_else(acting_client_unavailable)?;
    FavoriteActing::new(client, owner).map(Some)
}

/// 后台状态机版本的解析，语义同 [`resolve_favorite_acting`]。
pub(super) fn resolve_owned_favorite_acting(
    acting: Option<Arc<dyn ActingAccountClient>>,
    acting_user_id: Option<&OwnerId>,
    active_user_id: &str,
) -> Result<Option<OwnedFavoriteActing>> {
    let Some(owner) = acting_target(acting_user_id, active_user_id) else {
        return Ok(None);
    };
    let client = acting.ok_or_else(acting_client_unavailable)?;
    OwnedFavoriteActing::new(client, owner).map(Some)
}

/// 隔离客户端在 401 / 403 时返回的统一错误（凭据过期）。
pub(super) fn is_credentials_expired(error: &Error) -> bool {
    error.to_string().trim() == ACTING_ACCOUNT_CREDENTIALS_EXPIRED
}

#[cfg(test)]
mod tests {
    use super::*;
    use vrcx_0_contracts::vrchat_api::VrchatRequest;

    struct FakeActing {
        endpoint: String,
    }

    impl ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            _acting_user_id: &'a OwnerId,
            _request: VrchatRequest,
            _scope: VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: "{}".into(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok(self.endpoint.clone())
        }
    }

    #[test]
    fn missing_empty_or_active_identity_stays_on_the_main_session() {
        let acting = FakeActing {
            endpoint: "https://api.vrchat.cloud/api/1".into(),
        };
        for acting_user_id in [
            None,
            Some(OwnerId::default()),
            Some(OwnerId::new("usr_active")),
        ] {
            assert!(
                resolve_favorite_acting(Some(&acting), acting_user_id.as_ref(), "usr_active")
                    .unwrap()
                    .is_none()
            );
        }
    }

    #[test]
    fn another_account_resolves_the_isolated_client_and_its_endpoint() {
        let acting = FakeActing {
            endpoint: "https://example.test/api/1".into(),
        };
        let owner = OwnerId::new("usr_other");
        let resolved = resolve_favorite_acting(Some(&acting), Some(&owner), "usr_active")
            .unwrap()
            .expect("acting identity");
        assert_eq!(resolved.owner().as_str(), "usr_other");
        assert_eq!(resolved.endpoint(), "https://example.test/api/1");
    }

    #[test]
    fn another_account_without_the_port_is_a_clear_error() {
        let owner = OwnerId::new("usr_other");
        assert!(resolve_favorite_acting(None, Some(&owner), "usr_active").is_err());
        assert!(resolve_owned_favorite_acting(None, Some(&owner), "usr_active").is_err());
    }
}
