use std::collections::HashMap;
use std::sync::Arc;

use serde::Deserialize;
use serde_json::Value;
use vrcx_0_application::profile::{
    AppUpdateCatalogAsset, AppUpdateCatalogRelease, AppUpdateReleaseCatalogFuture,
    AppUpdateReleaseCatalogPort, AppUpdateSource,
};
use vrcx_0_application_core::{Error, WebClient};
use vrcx_0_contracts::external_api::{self, ExternalApiScope};

/// 发行目录的来源。
///
/// - `S3`：我们自己的 Cloudflare 镜像目录（与 GitHub Releases API 同构，由发布脚本生成），
///   国内直连 GitHub 不稳时走这条。
/// - `Github`：我们自己的仓库 `Freegg-top/VRCX_DLC0`。目录指向 fork 上游
///   `Map1en/VRCX-0` 的话，点更新会装成上游构建（装完没有 DLC 功能），所以固定到
///   自己的仓库；仓库不可达时按「目录不可用」处理。
const GITHUB_RELEASES_URL: &str = "https://api.github.com/repos/Freegg-top/VRCX_DLC0/releases";
const MIRROR_RELEASES_URL: &str = "https://dl.bgsxbz.com/vrcx/dlc0-releases.json";

fn catalog_endpoint(source: AppUpdateSource) -> (&'static str, &'static str) {
    match source {
        AppUpdateSource::S3 => (MIRROR_RELEASES_URL, "application/json"),
        AppUpdateSource::Github => (GITHUB_RELEASES_URL, "application/vnd.github+json"),
    }
}

fn catalog_source_label(source: AppUpdateSource) -> &'static str {
    match source {
        AppUpdateSource::S3 => "S3",
        AppUpdateSource::Github => "GitHub",
    }
}

pub struct AppUpdateReleaseCatalogAdapter {
    web: Arc<WebClient>,
}

impl AppUpdateReleaseCatalogAdapter {
    pub fn new(web: Arc<WebClient>) -> Self {
        Self { web }
    }
}

impl AppUpdateReleaseCatalogPort for AppUpdateReleaseCatalogAdapter {
    fn list_releases(&self, source: AppUpdateSource) -> AppUpdateReleaseCatalogFuture<'_> {
        Box::pin(async move {
            let (url, accept) = catalog_endpoint(source);
            let source_label = catalog_source_label(source);
            let mut headers = HashMap::new();
            headers.insert("Accept".to_string(), accept.to_string());
            let input = external_api::github_releases_get_input(url, headers);
            let response = self
                .web
                .execute_external_api(input, ExternalApiScope::UpdateRelease)
                .await
                .map_err(|error| {
                    Error::Custom(format!(
                        "{source_label} release catalog request failed: {error}"
                    ))
                })?;
            parse_catalog_response(response.status, &response.data, source_label)
        })
    }
}

#[derive(Deserialize)]
struct GitHubReleaseAsset {
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    browser_download_url: Option<String>,
    #[serde(default)]
    size: Option<i64>,
}

impl From<GitHubReleaseAsset> for AppUpdateCatalogAsset {
    fn from(asset: GitHubReleaseAsset) -> Self {
        Self {
            state: asset.state,
            name: asset.name,
            browser_download_url: asset.browser_download_url,
            size: asset.size,
        }
    }
}

#[derive(Deserialize)]
struct GitHubRelease {
    #[serde(default)]
    tag_name: Option<String>,
    #[serde(default)]
    assets: Vec<GitHubReleaseAsset>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    prerelease: bool,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    body: Option<String>,
}

impl From<GitHubRelease> for AppUpdateCatalogRelease {
    fn from(release: GitHubRelease) -> Self {
        Self {
            tag_name: release.tag_name,
            assets: release.assets.into_iter().map(Into::into).collect(),
            html_url: release.html_url,
            name: release.name,
            prerelease: release.prerelease,
            published_at: release.published_at,
            body: release.body,
        }
    }
}

fn parse_catalog_response(
    status: i32,
    data: &str,
    source_label: &str,
) -> vrcx_0_application_core::Result<Vec<AppUpdateCatalogRelease>> {
    if status != 200 {
        return Err(Error::Custom(format!(
            "{source_label} release catalog request failed ({status})."
        )));
    }
    let value: Value = serde_json::from_str(data)?;
    if let Some(message) = value.get("message").and_then(Value::as_str) {
        return Err(Error::Custom(format!("{source_label}: {message}")));
    }
    let releases = match value {
        Value::Array(_) => serde_json::from_value::<Vec<GitHubRelease>>(value)?,
        other => vec![serde_json::from_value::<GitHubRelease>(other)?],
    };
    Ok(releases.into_iter().map(Into::into).collect())
}

#[cfg(test)]
mod tests {
    use super::{catalog_endpoint, parse_catalog_response};
    use vrcx_0_application::profile::AppUpdateSource;

    #[test]
    fn each_update_source_has_its_own_catalog_endpoint() {
        assert_eq!(
            catalog_endpoint(AppUpdateSource::S3),
            (
                "https://dl.bgsxbz.com/vrcx/dlc0-releases.json",
                "application/json"
            )
        );
        assert_eq!(
            catalog_endpoint(AppUpdateSource::Github),
            (
                "https://api.github.com/repos/Freegg-top/VRCX_DLC0/releases",
                "application/vnd.github+json"
            )
        );
    }

    #[test]
    fn catalog_response_maps_github_json_to_application_releases() {
        let releases = parse_catalog_response(
            200,
            r#"[{"tag_name":"v2.15.0","prerelease":false,"assets":[{"state":"uploaded","name":"latest_windows.json","browser_download_url":"https://example.test/latest.json"},{"state":"uploaded","name":"VRCX_DLC0_2.15.0_x64-setup.exe","browser_download_url":"https://example.test/setup.exe","size":96206848}]}]"#,
            "S3",
        )
        .unwrap();

        assert_eq!(releases.len(), 1);
        assert_eq!(releases[0].tag_name.as_deref(), Some("v2.15.0"));
        assert_eq!(releases[0].assets.len(), 2);
        assert_eq!(
            releases[0].assets[0].browser_download_url.as_deref(),
            Some("https://example.test/latest.json")
        );
        // 安装包资产的 size 会原样带到应用层（前端显示安装包大小用）。
        assert_eq!(releases[0].assets[1].size, Some(96_206_848));
    }

    #[test]
    fn catalog_response_preserves_http_and_api_errors_with_the_source_label() {
        assert_eq!(
            parse_catalog_response(503, "unavailable", "S3")
                .unwrap_err()
                .to_string(),
            "S3 release catalog request failed (503)."
        );
        assert_eq!(
            parse_catalog_response(200, r#"{"message":"rate limited"}"#, "GitHub")
                .unwrap_err()
                .to_string(),
            "GitHub: rate limited"
        );
    }

    #[test]
    fn a_single_release_object_is_accepted_like_the_github_api() {
        let releases = parse_catalog_response(
            200,
            r#"{"tag_name":"v2.38.0","prerelease":false,"assets":[]}"#,
            "S3",
        )
        .unwrap();
        assert_eq!(releases.len(), 1);
    }
}
