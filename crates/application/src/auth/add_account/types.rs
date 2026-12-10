use serde::{Deserialize, Serialize};

use crate::auth::{LoginFailureKind, SavedAuthSnapshot, SavedCredentialUser, TwoFactorMethod};

fn default_save_credentials() -> bool {
    true
}

/// 添加账号的登录方式。与主登录链 `LoginSessionStartInput` 独立，
/// 因为它跑在隔离客户端上，绝不触碰当前活跃会话。
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(tag = "method", rename_all = "camelCase")]
pub enum AddAccountStartInput {
    #[serde(rename_all = "camelCase")]
    Password {
        #[serde(default)]
        username: String,
        #[serde(default)]
        password: String,
        /// 是否同时保存密码（默认保存）；未保存密码时 cookies 也不会持久化。
        #[serde(default = "default_save_credentials")]
        save_credentials: bool,
    },
    DeviceCode,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AddAccountVerifyInput {
    #[serde(default)]
    pub attempt_id: String,
    #[serde(default)]
    #[specta(type = String)]
    pub method: TwoFactorMethod,
    #[serde(default)]
    pub code: String,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AddAccountDevicePollInput {
    #[serde(default)]
    pub attempt_id: String,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AddAccountCancelInput {
    /// 留空时取消当前所有添加账号尝试。
    #[serde(default)]
    pub attempt_id: String,
}

/// 新加账号的概要，字段与 saved credentials 列表条目保持一致，便于前端直接并入账号列表。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AddedAccount {
    pub user: SavedCredentialUser,
    pub has_login_credentials: bool,
    pub has_cookies: bool,
    pub endpoint: String,
}

/// 添加账号通道的状态。所有成功/失败都通过状态返回，避免把“登录失败”混同成命令错误。
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum AddAccountState {
    #[serde(rename_all = "camelCase")]
    TwoFactorRequired {
        attempt_id: String,
        #[specta(type = Vec<String>)]
        methods: Vec<TwoFactorMethod>,
        #[specta(type = String)]
        mode: TwoFactorMethod,
        error: Option<String>,
    },
    #[serde(rename_all = "camelCase")]
    DeviceCode {
        attempt_id: String,
        verification_url: String,
        expires_at: i64,
    },
    #[serde(rename_all = "camelCase")]
    Success {
        // Box 只为控制状态枚举体积（clippy::result_large_err），序列化形状不变。
        account: Box<AddedAccount>,
        snapshot: Box<SavedAuthSnapshot>,
    },
    #[serde(rename_all = "camelCase")]
    Failed {
        reason: String,
        kind: LoginFailureKind,
    },
    Cancelled,
}

impl AddAccountState {
    pub fn failed(reason: impl Into<String>, kind: LoginFailureKind) -> Self {
        Self::Failed {
            reason: reason.into(),
            kind,
        }
    }

    pub fn unavailable() -> Self {
        Self::failed(
            "The add-account login channel is unavailable in this runtime.",
            LoginFailureKind::Other,
        )
    }
}
