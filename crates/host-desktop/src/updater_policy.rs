use crate::host_capabilities::{
    current_host_architecture, current_host_capabilities, current_host_platform, HostArchitecture,
    HostPlatform, LinuxPackageKind,
};
use vrcx_0_platform::Error;

pub fn expected_updater_target() -> Result<String, Error> {
    updater_target(
        current_host_platform(),
        current_host_architecture(),
        current_host_capabilities().linux_package_kind,
    )
}

fn updater_target(
    platform: HostPlatform,
    arch: HostArchitecture,
    linux_package_kind: LinuxPackageKind,
) -> Result<String, Error> {
    let target = match (platform, arch) {
        (HostPlatform::Windows, HostArchitecture::X86_64) => "windows-x86_64-stable".to_string(),
        (HostPlatform::Macos, HostArchitecture::Aarch64) => "macos-aarch64-stable".to_string(),
        (HostPlatform::Macos, HostArchitecture::X86_64) => "macos-x86_64-stable".to_string(),
        (HostPlatform::Linux, HostArchitecture::X86_64) => {
            let kind = match linux_package_kind {
                LinuxPackageKind::Deb => "deb",
                LinuxPackageKind::Rpm => "rpm",
                LinuxPackageKind::Appimage => "appimage",
                LinuxPackageKind::Unknown => {
                    return Err(Error::Custom(
                        "Updates are not installable for an unknown Linux package type.".into(),
                    ))
                }
            };
            format!("linux-x86_64-{kind}-stable")
        }
        (platform, arch) => {
            return Err(Error::Custom(format!(
                "Updates are not installable on {platform}/{arch}."
            )))
        }
    };
    Ok(target)
}

pub fn validate_update_request(manifest_url: &str, target: &str) -> Result<url::Url, Error> {
    let expected_target = expected_updater_target()?;
    validate_update_request_with_expected_target(manifest_url, target, &expected_target)
}

/// 我们自己的更新镜像（`s3.freegg.top/vrcx/`）：Windows 清单只放在
/// `/vrcx/latest_windows.json` 与 `/vrcx/manifests/<version>/latest_windows.json`
/// 这两条精确路径上。
const MIRROR_MANIFEST_HOST: &str = "s3.freegg.top";
const MIRROR_LATEST_MANIFEST_PATH: &str = "/vrcx/latest_windows.json";
const MIRROR_VERSIONED_MANIFEST_PREFIX: &str = "/vrcx/manifests/";
const MIRROR_MANIFEST_FILE_NAME: &str = "latest_windows.json";

/// 清单地址必须是干净的 https URL：不带用户名/密码、不带显式端口、不带 query/fragment。
///
/// 注意：`url` 会把 https 的默认端口 `:443` 规范化掉，所以 `port().is_none()` 只能拦
/// 非默认端口（那正是要拒绝的东西）。
fn is_clean_https_url(endpoint: &url::Url) -> bool {
    endpoint.scheme() == "https"
        && endpoint.username().is_empty()
        && endpoint.password().is_none()
        && endpoint.port().is_none()
        && endpoint.query().is_none()
        && endpoint.fragment().is_none()
}

/// 严格的单段版本号：`\d+\.\d+\.\d+`。
///
/// 不含斜杠、`..`、百分号编码分隔符、空段，也不接受多段/少段。
fn is_strict_release_version(segment: &str) -> bool {
    let mut parts = segment.split('.');
    let (Some(major), Some(minor), Some(patch), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    [major, minor, patch]
        .iter()
        .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn is_github_release_manifest(endpoint: &url::Url) -> bool {
    is_clean_https_url(endpoint)
        && endpoint.host_str() == Some("github.com")
        && matches!(
            endpoint.path(),
            path if path.contains("/releases/download/")
                || path.contains("/releases/latest/download/")
        )
        && matches!(
            endpoint.path().rsplit('/').next(),
            Some("latest_windows.json" | "latest_linux_and_macos.json")
        )
}

fn is_mirror_release_manifest(endpoint: &url::Url) -> bool {
    if !is_clean_https_url(endpoint) || endpoint.host_str() != Some(MIRROR_MANIFEST_HOST) {
        return false;
    }
    let path = endpoint.path();
    if path == MIRROR_LATEST_MANIFEST_PATH {
        return true;
    }
    let Some(version) = path
        .strip_prefix(MIRROR_VERSIONED_MANIFEST_PREFIX)
        .and_then(|rest| rest.strip_suffix(&format!("/{MIRROR_MANIFEST_FILE_NAME}")))
    else {
        return false;
    };
    is_strict_release_version(version)
}

fn validate_update_request_with_expected_target(
    manifest_url: &str,
    target: &str,
    expected_target: &str,
) -> Result<url::Url, Error> {
    if target != expected_target {
        return Err(Error::Custom(format!(
            "Updater target mismatch: expected {expected_target}, got {target}."
        )));
    }

    let endpoint = manifest_url
        .parse::<url::Url>()
        .map_err(|error| Error::Custom(format!("Invalid update manifest URL: {error}")))?;
    if !is_github_release_manifest(&endpoint) && !is_mirror_release_manifest(&endpoint) {
        return Err(Error::Custom(
            "Update manifest must be a GitHub release asset URL or our mirror manifest URL.".into(),
        ));
    }
    Ok(endpoint)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEST_TARGET: &str = "windows-x86_64-stable";

    #[test]
    fn linux_unknown_packages_use_the_manual_update_path() {
        assert!(updater_target(
            HostPlatform::Linux,
            HostArchitecture::X86_64,
            LinuxPackageKind::Unknown,
        )
        .is_err());
    }

    #[test]
    fn supported_desktop_packages_keep_their_updater_targets() {
        assert_eq!(
            updater_target(
                HostPlatform::Linux,
                HostArchitecture::X86_64,
                LinuxPackageKind::Appimage,
            )
            .unwrap(),
            "linux-x86_64-appimage-stable"
        );
        assert_eq!(
            updater_target(
                HostPlatform::Macos,
                HostArchitecture::Aarch64,
                LinuxPackageKind::Unknown,
            )
            .unwrap(),
            "macos-aarch64-stable"
        );
    }

    #[test]
    fn rejects_unexpected_target() {
        let result = validate_update_request_with_expected_target(
            "https://github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            "other-target",
            TEST_TARGET,
        );

        assert!(result.is_err());
    }

    #[test]
    fn accepts_github_release_manifest_assets() {
        assert!(validate_update_request_with_expected_target(
            "https://github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            TEST_TARGET,
            TEST_TARGET,
        )
        .is_ok());
        assert!(validate_update_request_with_expected_target(
            "https://github.com/Map1en/VRCX-0/releases/download/v1.0.0/latest_linux_and_macos.json",
            TEST_TARGET,
            TEST_TARGET,
        )
        .is_ok());
    }

    #[test]
    fn rejects_non_github_or_unexpected_manifest_urls() {
        for rejected in [
            "http://github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            "https://example.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            "https://github.com/Map1en/VRCX-0/releases/latest/download/other.json",
            "https://github.com/Map1en/VRCX-0/archive/latest_windows.json",
            // GitHub 规则同样要求干净的 https URL。
            "https://github.com:8443/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            "https://user@github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            "https://user:pass@github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json",
            "https://github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json?x=1",
            "https://github.com/Map1en/VRCX-0/releases/latest/download/latest_windows.json#frag",
        ] {
            assert!(
                validate_update_request_with_expected_target(rejected, TEST_TARGET, TEST_TARGET)
                    .is_err(),
                "{rejected} should be rejected as a GitHub manifest"
            );
        }
    }

    #[test]
    fn accepts_our_mirror_manifest_urls() {
        for accepted in [
            "https://s3.freegg.top/vrcx/manifests/2.38.0/latest_windows.json",
            "https://s3.freegg.top/vrcx/latest_windows.json",
        ] {
            assert!(
                validate_update_request_with_expected_target(accepted, TEST_TARGET, TEST_TARGET)
                    .is_ok(),
                "{accepted} should be accepted as a mirror manifest"
            );
        }
    }

    #[test]
    fn rejects_mirror_urls_outside_our_manifest_paths() {
        for rejected in [
            // 只允许 https。
            "http://s3.freegg.top/vrcx/manifests/2.38.0/latest_windows.json",
            // host 必须精确等于 s3.freegg.top。
            "https://s3.freegg.top.evil.test/vrcx/latest_windows.json",
            "https://evil.test/vrcx/latest_windows.json",
            "https://github.com/Freegg-top/VRCX_DLC0/releases/download/v2.38.0/latest_windows.json.evil",
            // 路径必须是两条精确规则之一。
            "https://s3.freegg.top/manifests/2.38.0/latest_windows.json",
            "https://s3.freegg.top/vrcx/../latest_windows.json",
            "https://s3.freegg.top/vrcx/arbitrary/latest_windows.json",
            "https://s3.freegg.top/vrcx/manifests/2.38.0/extra/latest_windows.json",
            "https://s3.freegg.top/vrcx/manifests//latest_windows.json",
            "https://s3.freegg.top/vrcx//latest_windows.json",
            "https://s3.freegg.top/vrcx/manifests/2.38.0/latest_windows.json/",
            // 版本必须是严格的 \d+\.\d+\.\d+。
            "https://s3.freegg.top/vrcx/manifests/2.37.0-dlc0/latest_windows.json",
            "https://s3.freegg.top/vrcx/manifests/v2.38.0/latest_windows.json",
            "https://s3.freegg.top/vrcx/manifests/2.38/latest_windows.json",
            "https://s3.freegg.top/vrcx/manifests/2.38.0.1/latest_windows.json",
            // 最后一段必须是 latest_windows.json（大小写敏感）。
            "https://s3.freegg.top/vrcx/manifests/2.38.0/latest_linux_and_macos.json",
            "https://s3.freegg.top/vrcx/manifests/2.38.0/other.json",
            "https://s3.freegg.top/vrcx/VRCX_DLC0_2.38.0_x64-setup.exe",
            "https://s3.freegg.top/vrcx/Latest_Windows.json",
            "https://s3.freegg.top/VRCX/latest_windows.json",
            // 编码分隔符不能绕过路径判定。
            "https://s3.freegg.top/vrcx%2Fmanifests%2F2.38.0%2Flatest_windows.json",
            "https://s3.freegg.top/vrcx/manifests/2.38.0%2Flatest_windows.json",
            // 不允许显式端口、用户名/密码、query、fragment。
            "https://s3.freegg.top:8443/vrcx/latest_windows.json",
            "https://user@s3.freegg.top/vrcx/latest_windows.json",
            "https://user:pass@s3.freegg.top/vrcx/manifests/2.38.0/latest_windows.json",
            "https://s3.freegg.top/vrcx/latest_windows.json?x=1",
            "https://s3.freegg.top/vrcx/manifests/2.38.0/latest_windows.json#frag",
        ] {
            assert!(
                validate_update_request_with_expected_target(rejected, TEST_TARGET, TEST_TARGET)
                    .is_err(),
                "{rejected} should be rejected as a mirror manifest"
            );
        }
    }
}
