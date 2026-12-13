use std::sync::{PoisonError, RwLock};

#[cfg(not(target_os = "android"))]
use sha2::{Digest, Sha256};

#[cfg(not(target_os = "android"))]
const SECRETS_KEY_CONTEXT: &[u8] = b"vrcx-0-secrets-v1";

/// 宿主注入的密钥。安卓由壳提供（Android Keystore 包装的随机密钥，兜底是应用私有
/// 目录里的随机密钥文件，必须跨重启稳定），桌面从不设置。
static SECRETS_KEY_OVERRIDE: RwLock<Option<[u8; 32]>> = RwLock::new(None);

/// 覆盖 [`derive_secrets_key`] 的返回值。
///
/// 传 `Some(key)` 后 `derive_secrets_key()` 直接返回该密钥，不再读取 machine id；
/// 传 `None` 恢复默认的 machine-id 派生逻辑。宿主（安卓壳）应在启动早期、读取任何
/// cookie / 保存的凭据之前调用一次，且密钥必须跨重启稳定，否则已存密文无法解开。
pub fn set_secrets_key_override(key: Option<[u8; 32]>) {
    let mut guard = SECRETS_KEY_OVERRIDE
        .write()
        .unwrap_or_else(PoisonError::into_inner);
    *guard = key;
}

fn secrets_key_override() -> Option<[u8; 32]> {
    *SECRETS_KEY_OVERRIDE
        .read()
        .unwrap_or_else(PoisonError::into_inner)
}

#[cfg(not(target_os = "android"))]
fn derive_key(machine_id: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(SECRETS_KEY_CONTEXT);
    hasher.update(machine_id.as_bytes());
    hasher.finalize().into()
}

pub fn derive_secrets_key() -> Option<[u8; 32]> {
    if let Some(key) = secrets_key_override() {
        return Some(key);
    }
    derive_platform_secrets_key()
}

#[cfg(not(target_os = "android"))]
fn derive_platform_secrets_key() -> Option<[u8; 32]> {
    let machine_id = match machine_uid::get() {
        Ok(machine_id) => machine_id,
        Err(error) => {
            tracing::warn!(error = %error, "failed to read machine id for secrets-at-rest encryption");
            return None;
        }
    };
    let machine_id = machine_id.trim();
    if machine_id.is_empty() {
        tracing::warn!("machine id is empty; secrets-at-rest encryption will be unavailable");
        return None;
    }
    Some(derive_key(machine_id))
}

/// 安卓没有可读的 machine id（`machine-uid` 也未实现 Android），密钥必须由壳注入。
#[cfg(target_os = "android")]
fn derive_platform_secrets_key() -> Option<[u8; 32]> {
    tracing::warn!(
        "no host-provided secrets key; secrets-at-rest encryption is unavailable on Android"
    );
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(not(target_os = "android"))]
    #[test]
    fn key_derivation_is_deterministic_and_context_bound() {
        assert_eq!(
            derive_key("machine-a"),
            [
                0xea, 0x1e, 0x62, 0x1b, 0x6c, 0x28, 0x4d, 0xe6, 0xa1, 0x0c, 0x5b, 0xfe, 0xe4, 0x31,
                0x77, 0x63, 0x1b, 0x7c, 0xb5, 0x6e, 0x57, 0x37, 0x9f, 0xd8, 0x7b, 0x46, 0xae, 0x99,
                0xe1, 0x6c, 0x4f, 0xc1,
            ]
        );
        assert_ne!(derive_key("machine-a"), derive_key("machine-b"));
    }

    #[test]
    fn host_provided_key_override_takes_priority_and_can_be_cleared() {
        let host_key = [0xa5; 32];

        set_secrets_key_override(Some(host_key));
        assert_eq!(derive_secrets_key(), Some(host_key));
        // 覆盖值原样返回，不再经过 machine id 派生。
        #[cfg(not(target_os = "android"))]
        assert_ne!(derive_secrets_key(), Some(derive_key("machine-a")));

        // 后设置的覆盖值替换先前的。
        let replacement = [0x5a; 32];
        set_secrets_key_override(Some(replacement));
        assert_eq!(derive_secrets_key(), Some(replacement));

        // 清掉覆盖后回退到平台默认逻辑。
        set_secrets_key_override(None);
        assert_eq!(secrets_key_override(), None);

        #[cfg(not(target_os = "android"))]
        {
            let machine_id = machine_uid::get()
                .ok()
                .map(|machine_id| machine_id.trim().to_string())
                .filter(|machine_id| !machine_id.is_empty());
            match (derive_secrets_key(), machine_id) {
                (Some(key), Some(machine_id)) => assert_eq!(key, derive_key(&machine_id)),
                (None, None) => {}
                (key, machine_id) => {
                    panic!("unexpected fallback state: key={key:?} machine_id={machine_id:?}")
                }
            }
        }

        // 安卓没有 machine id：壳未注入密钥时无法派生。
        #[cfg(target_os = "android")]
        assert_eq!(derive_secrets_key(), None);
    }
}
