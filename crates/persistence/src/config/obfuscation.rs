use crate::common::row_string;
use crate::database::DatabaseService;
use crate::Error;
use sha2::{Digest, Sha256};

use super::local::config_set_values;
use super::repository::{ensure_config_table, remove};
use super::types::{resolve_config_key, ConfigWriteEntry};

const CONFIG_OBFUSCATION_PREFIX: &str = "cfgobf1:";
const CONFIG_OBFUSCATION_MASK: &[u8] = b"vrcx-0-config-values";
const CONFIG_OBFUSCATION_CHECKSUM_BYTES: usize = 8;

const OBFUSCATED_CONFIG_KEYS: &[&str] = &[
    "config:vrcx_assistant.apikey",
    // B 站账号登录态（SESSDATA 等 cookie）：等同登录凭据，只保存在用户本机。
    "config:vrcx_bilisessioncookie",
    "config:vrcx_feedlogger",
    // 网站（egg.freegg.top）登录会话 cookie：HttpOnly 的 `local_user`，等同登录凭据。
    "config:vrcx_freeggsessioncookie",
    "config:vrcx_heartrateconfig",
    "config:vrcx_integrationapitoken",
    "config:vrcx_llm.endpoints",
    "config:vrcx_mcpservertoken",
    // 网易云账号登录态（MUSIC_U cookie）：等同登录凭据，只保存在用户本机。
    "config:vrcx_neteasesessioncookie",
    // 云端卡密（DLCX 云端查询许可证）：`VRCX_oversee_licenseKey`，必须是白名单里
    // 唯一的 oversee_* 敏感键——其他 `VRCX_oversee_*` 是普通开关，不需要混淆。
    "config:vrcx_oversee_licensekey",
    "config:vrcx_screenshotsharetargets",
    "config:vrcx_shareownerkeys",
    "config:vrcx_shareownerkeys_dlcx",
    "config:vrcx_translationapikey",
    "config:vrcx_webhookurl",
    "config:vrcx_youtubeapikey",
];

pub fn migrate_sensitive_config_obfuscation(db: &DatabaseService) -> Result<bool, Error> {
    ensure_config_table(db)?;
    let entries = db
        .execute("SELECT key, value FROM configs", &Default::default())?
        .into_iter()
        .filter_map(|row| {
            let key = row_string(&row, 0);
            let value = row_string(&row, 1);
            (is_obfuscated_config_key(&key)
                && !value.is_empty()
                && decode_obfuscated_frame(&value).is_none())
            .then_some(ConfigWriteEntry { key, value })
        })
        .collect::<Vec<_>>();
    if entries.is_empty() {
        return Ok(false);
    }
    remove(db, crate::secrets::CLEANUP_COMPLETED_CONFIG_KEY)?;
    config_set_values(db, entries)?;
    Ok(true)
}

pub(super) fn encode_config_value(key: &str, value: &str) -> String {
    if value.is_empty() || !is_obfuscated_config_key(key) {
        return value.to_string();
    }
    let body = value
        .bytes()
        .enumerate()
        .map(|(index, byte)| {
            format!(
                "{:02x}",
                byte ^ CONFIG_OBFUSCATION_MASK[index % CONFIG_OBFUSCATION_MASK.len()]
            )
        })
        .collect::<String>();
    let checksum = obfuscation_checksum(value.as_bytes());
    format!(
        "{CONFIG_OBFUSCATION_PREFIX}{:x}:{checksum}:{body}",
        value.len()
    )
}

pub(super) fn decode_config_value(key: &str, stored: String) -> String {
    if !is_obfuscated_config_key(key) {
        return stored;
    }
    decode_obfuscated_frame(&stored).unwrap_or(stored)
}

fn decode_obfuscated_frame(stored: &str) -> Option<String> {
    let frame = stored.strip_prefix(CONFIG_OBFUSCATION_PREFIX)?;
    let mut fields = frame.splitn(3, ':');
    let expected_len = usize::from_str_radix(fields.next()?, 16).ok()?;
    let expected_checksum = fields.next()?;
    let body = fields.next()?;
    if expected_checksum.len() != CONFIG_OBFUSCATION_CHECKSUM_BYTES * 2
        || body.len() != expected_len.checked_mul(2)?
    {
        return None;
    }
    let bytes = (0..body.len())
        .step_by(2)
        .map(|index| {
            body.get(index..index + 2)
                .and_then(|pair| u8::from_str_radix(pair, 16).ok())
                .ok_or(())
        })
        .collect::<Result<Vec<_>, _>>()
        .ok()?;
    let plaintext = bytes
        .into_iter()
        .enumerate()
        .map(|(index, byte)| byte ^ CONFIG_OBFUSCATION_MASK[index % CONFIG_OBFUSCATION_MASK.len()])
        .collect::<Vec<_>>();
    if obfuscation_checksum(&plaintext) != expected_checksum {
        return None;
    }
    String::from_utf8(plaintext).ok()
}

fn obfuscation_checksum(value: &[u8]) -> String {
    Sha256::digest(value)[..CONFIG_OBFUSCATION_CHECKSUM_BYTES]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn is_obfuscated_config_key(key: &str) -> bool {
    let key = resolve_config_key(key);
    OBFUSCATED_CONFIG_KEYS.binary_search(&key.as_str()).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sensitive_key_registry_accepts_aliases_and_rejects_regular_config() {
        for key in [
            "assistant.apiKey",
            "feedLogger",
            "integrationApiToken",
            "llm.endpoints",
            "mcpServerToken",
            "screenshotShareTargets",
            "VRCX_ShareOwnerKeys",
            "VRCX_ShareOwnerKeys_DLCX",
            "translationAPIKey",
            "webhookUrl",
            "youtubeAPIKey",
        ] {
            assert!(is_obfuscated_config_key(key), "missing sensitive key {key}");
        }
        assert!(!is_obfuscated_config_key("ThemeMode"));
    }

    #[test]
    fn dlcx_cloud_license_key_is_obfuscated_and_its_neighbour_switches_are_not() {
        // 云端卡密：前端以 `VRCX_oversee_licenseKey` 原样读写，落盘必须是混淆帧。
        let key = "VRCX_oversee_licenseKey";
        let plaintext = "DLCX-LICENSE-0123456789abcdef";
        let stored = encode_config_value(key, plaintext);

        assert!(is_obfuscated_config_key(key));
        assert!(stored.starts_with(CONFIG_OBFUSCATION_PREFIX));
        assert!(!stored.contains(plaintext));
        assert_eq!(decode_config_value(key, stored.clone()), plaintext);
        // 归一化后的键（`config:vrcx_oversee_licensekey`）同样能解。
        assert_eq!(
            decode_config_value("config:vrcx_oversee_licensekey", stored),
            plaintext
        );

        // 同前缀的普通开关不在白名单里：保持明文（前端设置页直接展示布尔值）。
        assert!(!is_obfuscated_config_key("VRCX_oversee_enableTrace"));
        assert!(!is_obfuscated_config_key("oversee_ingestEnabled"));
    }

    #[test]
    fn dlcx_share_owner_token_store_is_obfuscated() {
        let key = "VRCX_ShareOwnerKeys_DLCX";
        let plaintext = r#"{"usr_current":"w1.example-token"}"#;
        let stored = encode_config_value(key, plaintext);

        assert!(is_obfuscated_config_key(key));
        assert!(stored.starts_with(CONFIG_OBFUSCATION_PREFIX));
        assert!(!stored.contains("w1.example-token"));
        assert_eq!(decode_config_value(key, stored.clone()), plaintext);
        assert_eq!(
            decode_config_value("config:vrcx_shareownerkeys_dlcx", stored),
            plaintext
        );
    }

    #[test]
    fn freegg_session_cookie_is_obfuscated_while_username_stays_plain() {
        let cookie_key = "VRCX_freeggSessionCookie";
        let cookie = "abc123-session-token";
        let stored = encode_config_value(cookie_key, cookie);

        assert!(is_obfuscated_config_key(cookie_key));
        assert!(stored.starts_with(CONFIG_OBFUSCATION_PREFIX));
        assert!(!stored.contains(cookie));
        assert_eq!(decode_config_value(cookie_key, stored), cookie);
        // 显示名不是秘密：保持明文以便排查与兼容普通配置读取。
        assert!(!is_obfuscated_config_key("VRCX_freeggSessionUsername"));
    }

    #[test]
    fn config_obfuscation_round_trips_unicode() {
        let plaintext = "sk-检查-🔑-123";
        let stored = encode_config_value("translationAPIKey", plaintext);

        assert!(stored.starts_with(CONFIG_OBFUSCATION_PREFIX));
        assert!(!stored.contains(plaintext));
        assert_eq!(decode_config_value("translationAPIKey", stored), plaintext);
    }

    #[test]
    fn regular_config_values_are_unchanged() {
        assert_eq!(encode_config_value("ThemeMode", "dark"), "dark");
        assert_eq!(decode_config_value("ThemeMode", "dark".into()), "dark");
    }

    #[test]
    fn legacy_plaintext_remains_readable_until_migration() {
        assert_eq!(
            decode_config_value("webhookUrl", "https://example.test/hook".into()),
            "https://example.test/hook"
        );
    }

    #[test]
    fn legacy_plaintext_with_reserved_prefix_is_not_misdecoded() {
        for plaintext in ["cfgobf1:not-hex", "cfgobf1:1:0000000000000000:00"] {
            assert_eq!(
                decode_config_value("mcpServerToken", plaintext.into()),
                plaintext
            );
        }
    }
}
