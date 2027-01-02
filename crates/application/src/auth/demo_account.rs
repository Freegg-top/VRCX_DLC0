//! 示例账号（演示账号）的会话准备与退出。
//!
//! 与真实登录的差异：不做任何网络登录 / 不产生 cookies / 不依赖 VRChat 服务器；
//! 只注册占位凭据、准备本地虚构数据，然后由宿主把认证作用域切到示例账号。

use vrcx_0_application_core::Result;
use vrcx_0_core::demo_account::{
    demo_current_user_json, DEMO_ACCOUNT_DISPLAY_NAME, DEMO_ACCOUNT_USERNAME, DEMO_ACCOUNT_USER_ID,
};
use vrcx_0_core::vrchat_endpoints::{
    default_vrchat_api_endpoint, default_vrchat_websocket_endpoint,
};

use super::auth_credentials::{
    clear_last_user_logged_in_if_matches, ensure_saved_credential_stub, set_last_user_logged_in,
};
use super::{
    AuthCredentialStore, AuthenticatedRuntimeSession, SavedAuthSnapshot, SavedCredentialUser,
};

/// 宿主注入的示例数据准备端口（具体实现由 outbound 适配器提供）。
pub trait DemoAccountSeedPort: Send + Sync {
    /// 幂等地准备示例账号的本地数据。
    fn ensure_demo_seed(&self) -> Result<()>;
}

/// 进入示例会话所需的结果：可直接交给宿主的 `start_authenticated_runtime_session`。
pub struct DemoAccountEntry {
    pub session: AuthenticatedRuntimeSession,
    pub snapshot: SavedAuthSnapshot,
}

/// 注册示例账号（若尚未存在）、准备示例数据并把 `lastUserLoggedIn` 指向示例账号。
pub fn enter_demo_account(
    config: &dyn AuthCredentialStore,
    seed: &dyn DemoAccountSeedPort,
) -> Result<DemoAccountEntry> {
    let user = SavedCredentialUser {
        id: DEMO_ACCOUNT_USER_ID.to_string(),
        display_name: Some(DEMO_ACCOUNT_DISPLAY_NAME.to_string()),
        username: Some(DEMO_ACCOUNT_USERNAME.to_string()),
        icon_url: None,
    };
    ensure_saved_credential_stub(config, user, DEMO_ACCOUNT_USERNAME.to_string())?;
    seed.ensure_demo_seed()?;
    let snapshot = set_last_user_logged_in(config, DEMO_ACCOUNT_USER_ID)?;
    let session = AuthenticatedRuntimeSession::from_user(
        demo_current_user_json(),
        default_vrchat_api_endpoint(),
        default_vrchat_websocket_endpoint(),
    );
    Ok(DemoAccountEntry { session, snapshot })
}

/// 退出示例会话：只清除 `lastUserLoggedIn` 中指向示例账号的记录，
/// 保留示例账号的账号列表条目与其他真实账号的凭据。
pub fn leave_demo_account(config: &dyn AuthCredentialStore) -> Result<SavedAuthSnapshot> {
    clear_last_user_logged_in_if_matches(config, DEMO_ACCOUNT_USER_ID)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use vrcx_0_application_core::{ConfigStore, MemoryConfigStore};

    use super::*;
    use crate::auth::saved_snapshot;

    struct RecordingSeed(AtomicUsize);

    impl RecordingSeed {
        fn new() -> Self {
            Self(AtomicUsize::new(0))
        }
    }

    impl DemoAccountSeedPort for RecordingSeed {
        fn ensure_demo_seed(&self) -> Result<()> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok(())
        }
    }

    #[test]
    fn entering_registers_demo_credential_and_switches_last_user() -> Result<()> {
        let config = MemoryConfigStore::default();
        let seed = RecordingSeed::new();

        let entry = enter_demo_account(&config, &seed)?;
        assert_eq!(entry.session.user_id, DEMO_ACCOUNT_USER_ID);
        assert_eq!(entry.session.display_name, DEMO_ACCOUNT_DISPLAY_NAME);
        assert_eq!(
            entry.snapshot.last_user_logged_in.as_deref(),
            Some(DEMO_ACCOUNT_USER_ID)
        );
        let credential = entry
            .snapshot
            .saved_credentials_list
            .iter()
            .find(|credential| credential.user.id == DEMO_ACCOUNT_USER_ID)
            .expect("demo credential is registered");
        assert_eq!(
            credential.user.display_name.as_deref(),
            Some(DEMO_ACCOUNT_DISPLAY_NAME)
        );
        assert_eq!(
            credential.user.username.as_deref(),
            Some(DEMO_ACCOUNT_USERNAME)
        );
        assert_eq!(credential.login_params.username, DEMO_ACCOUNT_USERNAME);
        assert!(!credential.has_login_credentials);
        assert!(!credential.has_cookies);
        assert_eq!(seed.0.load(Ordering::SeqCst), 1);

        // 重复进入保持单条记录且仍然幂等委托数据准备。
        let again = enter_demo_account(&config, &seed)?;
        assert_eq!(again.snapshot.saved_credentials_list.len(), 1);
        assert_eq!(seed.0.load(Ordering::SeqCst), 2);
        Ok(())
    }

    #[test]
    fn leaving_clears_only_the_demo_last_user_and_keeps_other_accounts() -> Result<()> {
        let config = MemoryConfigStore::default();
        config.set_string(
            "savedCredentials",
            &serde_json::json!({
                "usr_real_01": {
                    "user": { "id": "usr_real_01", "displayName": "Real User" },
                    "loginParams": { "username": "real_user" }
                }
            })
            .to_string(),
        )?;
        config.set_string("lastUserLoggedIn", "usr_real_01")?;

        let seed = RecordingSeed::new();
        enter_demo_account(&config, &seed)?;
        assert_eq!(
            saved_snapshot(&config)?.last_user_logged_in.as_deref(),
            Some(DEMO_ACCOUNT_USER_ID)
        );
        assert_eq!(saved_snapshot(&config)?.saved_credentials_list.len(), 2);

        let snapshot = leave_demo_account(&config)?;
        assert_eq!(snapshot.last_user_logged_in, None);
        assert!(snapshot
            .saved_credentials_list
            .iter()
            .any(|credential| credential.user.id == "usr_real_01"));
        assert!(snapshot
            .saved_credentials_list
            .iter()
            .any(|credential| credential.user.id == DEMO_ACCOUNT_USER_ID));
        assert_eq!(config.get_string("lastUserLoggedIn", "")?, "");
        Ok(())
    }

    #[test]
    fn leaving_does_not_touch_another_accounts_last_user() -> Result<()> {
        let config = MemoryConfigStore::default();
        config.set_string("lastUserLoggedIn", "usr_real_01")?;
        let snapshot = leave_demo_account(&config)?;
        assert_eq!(snapshot.last_user_logged_in.as_deref(), Some("usr_real_01"));
        Ok(())
    }
}
