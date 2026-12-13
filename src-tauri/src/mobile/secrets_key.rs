//! 移动端静态密钥（secrets-at-rest 的根密钥）。
//!
//! 桌面用 machine id 派生（`vrcx-0-platform::machine_key`），但 `machine-uid` 没有安卓
//! 实现，所以移动宿主必须自己提供一个**跨重启稳定**的密钥，否则已保存的 cookie / 凭据
//! 每次启动都解不开（表现为每次都要重新登录 + 2FA）。
//!
//! 第 0/1 波用「应用私有目录里的随机密钥文件」：
//! - 文件落在应用沙箱（`/data/data/<pkg>/files`），其他应用读不到；
//! - 首次启动生成 32 字节随机密钥，之后一直复用；
//! - 权限 `0600`，写入后 `sync_all`，避免掉电写半截。
//!
//! TODO(mobile/wave-2): 换成 Android Keystore 包装的随机密钥（硬件绑定、卸载即失效），
//! 现在的方案只防「其他应用」，不防 root 或备份提取。

use std::io::Write;
use std::path::Path;

const KEY_FILE_NAME: &str = "secrets.key";
const KEY_LEN: usize = 32;

/// 读取或首次创建应用密钥。
///
/// 失败时不 panic：返回 `Err` 由调用方决定（通常记日志并继续，代价是登录态不落盘）。
pub(crate) fn load_or_create_app_secret(app_data_dir: &Path) -> Result<[u8; KEY_LEN], String> {
    let path = app_data_dir.join(KEY_FILE_NAME);

    match std::fs::read(&path) {
        Ok(bytes) if bytes.len() == KEY_LEN => {
            let mut key = [0u8; KEY_LEN];
            key.copy_from_slice(&bytes);
            return Ok(key);
        }
        Ok(bytes) => {
            tracing::warn!(
                path = %path.display(),
                len = bytes.len(),
                "secrets key file has an unexpected length; regenerating (saved logins will be lost)"
            );
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(format!("read {}: {error}", path.display()));
        }
    }

    let key = random_key()?;
    write_key(&path, &key)?;
    tracing::info!(path = %path.display(), "generated a new mobile secrets key");
    Ok(key)
}

fn random_key() -> Result<[u8; KEY_LEN], String> {
    #[cfg(unix)]
    {
        // 安卓是 unix，`/dev/urandom` 对应用可读；不引入新的第三方依赖。
        use std::io::Read;
        let mut file = std::fs::File::open("/dev/urandom")
            .map_err(|error| format!("open /dev/urandom: {error}"))?;
        let mut key = [0u8; KEY_LEN];
        file.read_exact(&mut key)
            .map_err(|error| format!("read /dev/urandom: {error}"))?;
        Ok(key)
    }
    #[cfg(not(unix))]
    {
        Err("no random source is wired for this platform yet".to_string())
    }
}

fn write_key(path: &Path, key: &[u8; KEY_LEN]) -> Result<(), String> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }

    let mut file = options
        .open(path)
        .map_err(|error| format!("create {}: {error}", path.display()))?;
    file.write_all(key)
        .map_err(|error| format!("write {}: {error}", path.display()))?;
    file.sync_all()
        .map_err(|error| format!("sync {}: {error}", path.display()))?;
    Ok(())
}

// 只在 unix（安卓）上测：这个模块的随机源是 `/dev/urandom`，Windows 宿主上没有，
// 而它本身也只被移动壳引用。
#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("vrcx-mobile-secrets-{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn creates_a_key_once_and_reuses_it() {
        let dir = temp_dir("reuse");
        let first = load_or_create_app_secret(&dir).expect("first key");
        let second = load_or_create_app_secret(&dir).expect("second key");
        assert_eq!(first, second, "the key must survive a restart");
        assert!(dir.join(KEY_FILE_NAME).is_file());
    }

    #[test]
    fn regenerates_when_the_file_is_damaged() {
        let dir = temp_dir("damaged");
        std::fs::write(dir.join(KEY_FILE_NAME), b"too-short").expect("write damaged key");
        let key = load_or_create_app_secret(&dir).expect("regenerated key");
        assert_eq!(key.len(), KEY_LEN);
        let stored = std::fs::read(dir.join(KEY_FILE_NAME)).expect("read regenerated key");
        assert_eq!(stored.len(), KEY_LEN);
    }
}
