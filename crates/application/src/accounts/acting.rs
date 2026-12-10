//! 多账号：动作身份（以指定已保存账号执行社交动作）。
//!
//! 架构边界：
//! - 命令层只在 input 里带 `actingUserId: Option<OwnerId>`；
//! - 应用服务通过本端口决定「主会话执行」还是「副账号隔离客户端执行」；
//! - outbound 实现负责读 saved credentials、恢复隔离客户端（独立 cookie jar）
//!   并按 owner 缓存复用，cookie 失效时淘汰缓存并返回
//!   [`ACTING_ACCOUNT_CREDENTIALS_EXPIRED`]。
//!
//! 缺省（`None`）永远走主会话，行为与加这个端口之前完全一致。

use futures_util::future::BoxFuture;
use vrcx_0_application_core::{Error, Result};
use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
use vrcx_0_core::OwnerId;

/// 副账号 saved cookies 失效时的统一错误文案。
pub const ACTING_ACCOUNT_CREDENTIALS_EXPIRED: &str = "该账号凭据已过期，请重新登录";

pub type ActingAccountFuture<'a> = BoxFuture<'a, Result<VrchatResponse>>;

/// 以指定已保存账号身份执行 VRChat API 请求的端口。
pub trait ActingAccountClient: Send + Sync {
    /// 用该账号的隔离客户端执行请求。
    ///
    /// 实现约定：
    /// - 请求端点会被重写为该账号 saved credentials 里的 endpoint；
    /// - 同一账号连续操作复用同一个隔离客户端（缓存键 = owner + cookie 指纹）；
    /// - VRChat 返回 401 / 403 时淘汰缓存并返回
    ///   [`ACTING_ACCOUNT_CREDENTIALS_EXPIRED`]。
    fn send<'a>(
        &'a self,
        acting_user_id: &'a OwnerId,
        request: VrchatRequest,
        scope: VrchatScope,
    ) -> ActingAccountFuture<'a>;

    /// 该账号 saved credentials 里的 API 端点（已归一化）。
    fn endpoint(&self, acting_user_id: &OwnerId) -> Result<String>;
}

/// 解析动作身份：`Some(其他账号)` 才代表切身份；空值 / 与活跃账号相同
/// 都按「主会话执行」处理（零回归）。
pub fn acting_target<'a>(
    acting_user_id: Option<&'a OwnerId>,
    active_user_id: &str,
) -> Option<&'a OwnerId> {
    acting_user_id.filter(|owner| !owner.is_empty() && owner.as_str() != active_user_id.trim())
}

/// 主机没有装配动作身份端口时的统一错误。
pub fn acting_client_unavailable() -> Error {
    Error::Custom("acting account client is unavailable on this host.".into())
}

/// 一次「以指定账号执行」的请求上下文（端口 + 目标账号）。
#[derive(Clone, Copy)]
pub struct ActingRequest<'a> {
    pub client: &'a dyn ActingAccountClient,
    pub owner: &'a OwnerId,
}

impl ActingRequest<'_> {
    /// 该账号 saved credentials 的 API 端点（请求构造用；适配器会再次重写）。
    pub fn endpoint(&self) -> Result<String> {
        self.client.endpoint(self.owner)
    }

    /// 用该账号的隔离客户端执行请求。
    pub async fn send(&self, request: VrchatRequest, scope: VrchatScope) -> Result<VrchatResponse> {
        self.client.send(self.owner, request, scope).await
    }
}

/// 解析动作身份端口 + 目标，供各命令族统一分发：
///
/// - 缺省 / 空值 / 与活跃账号相同 → `Ok(None)`，调用方继续走主会话（零回归）；
/// - 其他已保存账号 → `Ok(Some(_))`，用隔离客户端执行；
/// - 其他账号但宿主没有装配端口 → 明确错误（绝不静默写活跃账号）。
pub fn resolve_acting<'a>(
    acting: Option<&'a dyn ActingAccountClient>,
    acting_user_id: Option<&'a OwnerId>,
    active_user_id: &str,
) -> Result<Option<ActingRequest<'a>>> {
    let Some(owner) = acting_target(acting_user_id, active_user_id) else {
        return Ok(None);
    };
    let client = acting.ok_or_else(acting_client_unavailable)?;
    Ok(Some(ActingRequest { client, owner }))
}

#[cfg(test)]
mod tests {
    use vrcx_0_core::OwnerId;

    use super::acting_target;

    #[test]
    fn missing_or_active_identity_falls_back_to_the_main_session() {
        assert!(acting_target(None, "usr_active").is_none());
        assert!(acting_target(Some(&OwnerId::default()), "usr_active").is_none());
        assert!(acting_target(Some(&OwnerId::new("usr_active")), "usr_active").is_none());
    }

    #[test]
    fn another_saved_account_becomes_the_acting_identity() {
        let owner = OwnerId::new("usr_other");
        assert_eq!(
            acting_target(Some(&owner), "usr_active").map(OwnerId::as_str),
            Some("usr_other")
        );
    }
}
