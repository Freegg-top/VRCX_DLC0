use vrcx_0_application_core::{Error, Result};
use vrcx_0_contracts::vrchat_api::{VrchatJsonResponse, VrchatResponse, VrchatScope};
use vrcx_0_contracts::vrchat_requests::{
    ProfileThemeCatalogOutput, ProfileThemeCreateRequest, ProfileThemeUpdateInput,
    ProfileThemeUpdateRequest,
};
use vrcx_0_core::time::now_iso;
use vrcx_0_core::vrchat_endpoints::default_vrchat_api_endpoint;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::friends::friend_status_get_input;
use vrcx_0_vrchat_protocol::http_api::{api_input, encode_path_segment, require_text};
use vrcx_0_vrchat_protocol::users::{
    account_standing_get_input, profile_get_input, user_get_input, user_represented_group_get_input,
};

use crate::accounts::{acting_target, ActingRequest};
use crate::social::observe_profile_response;

use super::VrchatRemoteFacade;

/// 旧版 `EditProfileDialog.vue` 的输入约束：1-12 个字符。
const PROFILE_THEME_NAME_MAX_CHARS: usize = 12;

impl VrchatRemoteFacade {
    pub async fn user_profile(&self, user_id: String, as_self: bool) -> Result<VrchatResponse> {
        let (user_id, request) =
            profile_get_input(default_vrchat_api_endpoint(), user_id, as_self)?;
        let response = self
            .execute(
                "app__vrchat_user_profile_get",
                format!("Getting profile for user {user_id}."),
                request,
                VrchatScope::Vrchat,
            )
            .await?;
        self.observe_profile_bio(&response);
        Ok(response)
    }

    /// 读取用户资料（`GET users/{id}`），支持动作身份（多账号聚合 / 聚焦副号）。
    ///
    /// - `acting_user_id` 缺省 / 空 / 与活跃账号相同 → realtime 的 user query cache
    ///   路径，与本改动之前完全一致（命中缓存 / 负缓存、`force` 失效、
    ///   `dialog` / `is_friend` 的查询类别、按活跃账号写 user facts 与朋友档案刷新期望）；
    /// - 其他已保存账号 → 该账号的隔离客户端（独立 cookie jar + 该账号 saved
    ///   credentials 的 endpoint），**只读**：不写活跃账号的 user query cache / user
    ///   facts —— 聚焦副号看好友资料时，副号视角的数据不能混进主账号的缓存。
    ///   401/403 由适配器转成「该账号凭据已过期，请重新登录」。
    ///
    /// 动作身份那条路径绕过 realtime 的响应后处理，这里补上同样的派生字段
    /// （`$trustLevel` / `$presence` / `$location`），让前端资料卡两种身份同形。
    pub async fn user_get(
        &self,
        user_id: String,
        force: bool,
        dialog: bool,
        is_friend: Option<bool>,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        // 空白 acting 视为缺省（前端清空选择时可能传空串 / 空白串）。
        let acting_owner = acting_user_id
            .map(|owner| owner.as_str().trim())
            .filter(|owner| !owner.is_empty())
            .map(OwnerId::new);
        let acting_user_id = acting_owner.as_ref();
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        let Some(owner) = acting_target(acting_user_id, &active_user_id) else {
            return self
                .realtime
                .get_user_via_cache(
                    default_vrchat_api_endpoint(),
                    user_id,
                    force,
                    dialog,
                    is_friend,
                )
                .await;
        };
        let acting = ActingRequest {
            client: self.acting.as_ref(),
            owner,
        };
        // 请求端点用该账号 saved credentials 里的 endpoint（适配器会再重写一次）。
        let endpoint = acting.endpoint()?;
        let request = user_get_input(endpoint, user_id)?.1;
        let response = acting.send(request, VrchatScope::Vrchat).await?;
        Ok(with_derived_profile_fields(response))
    }

    /// 读取「acting 账号自己」的资料（`GET profile/{userId}?asSelf=true`）。
    ///
    /// 与旧版 `getSelfProfile` 同口径（`refs/VRCX/src/api/user.ts`），也与
    /// `free_store_vrc_plus` 读取副账号 VRC+ 状态用的是同一个接口。
    /// **注意返回体形状**：这个接口返回的是资料对象（`themes` / `badges` /
    /// `hasVrcPlus` / `trustTags` …），**没有 `tags` 字段**——VRC+ 判定要读
    /// `hasVrcPlus` 布尔（前端 `profileHasVrcPlus`、后端 `profile_has_vrc_plus`
    /// 都已按三种响应体兼容）。
    /// `acting_user_id` 缺省 / 空 / 与活跃账号相同 → 主会话（零回归）；
    /// 其他已保存账号 → 该账号的隔离客户端（401/403 → 凭据过期提示）。
    pub async fn self_profile(&self, acting_user_id: Option<&OwnerId>) -> Result<VrchatResponse> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        // 空白 acting 视为缺省（前端清空选择时可能传空串/空白串）。
        let acting_owner = acting_user_id
            .map(|owner| owner.as_str().trim())
            .filter(|owner| !owner.is_empty())
            .map(OwnerId::new);
        let acting_user_id = acting_owner.as_ref();
        let owner_user_id = acting_target(acting_user_id, &active_user_id)
            .map(|owner| owner.as_str().to_string())
            .unwrap_or(active_user_id);
        let user_id = require_text(
            owner_user_id,
            "VrchatUserProfileSelfGet requires an authenticated user.",
        )?;
        let (user_id, request) = profile_get_input(default_vrchat_api_endpoint(), user_id, true)?;
        let response = self
            .execute_as(
                "app__vrchat_user_profile_self_get",
                format!("Getting self profile for {user_id}."),
                request,
                VrchatScope::Vrchat,
                acting_user_id,
            )
            .await?;
        // bio 观察按账号归属：acting 账号自己的资料不能用会话账号的 owner，
        // 否则副号的 bio 会记到主账号名下。
        self.observe_self_profile_bio(&user_id, &response);
        Ok(response)
    }

    /// 当前账号的 VRC+ 资料主题目录（主题列表 + 当前选中项）。
    ///
    /// 旧版没有独立的列表接口：主题来自 `GET profile/{userId}?asSelf=true`
    /// 响应的 `themes` / `themeId` / `theme*Color` 字段，这里保持一致。
    /// `acting_user_id` 为 Some(其他已保存账号) 时用该账号的隔离客户端读取。
    pub async fn profile_themes(
        &self,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<ProfileThemeCatalogOutput> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        let owner_user_id = acting_target(acting_user_id, &active_user_id)
            .map(|owner| owner.as_str().to_string())
            .unwrap_or(active_user_id);
        let user_id = require_text(
            owner_user_id,
            "VrchatProfileThemesGet requires an authenticated user.",
        )?;
        let request = profile_get_input(default_vrchat_api_endpoint(), user_id.clone(), true)?.1;
        let response = self
            .execute_as(
                "app__vrchat_profile_themes_get",
                format!("Getting profile themes for {user_id}."),
                request,
                VrchatScope::Vrchat,
                acting_user_id,
            )
            .await?;
        profile_theme_catalog_from_response(&response)
    }

    /// 创建一条 VRC+ 资料主题（`POST profile/theme`）。
    ///
    /// 旧版把整个主题体原样提交；这里先做与旧版 UI 相同的规整
    /// （名称 1-12 字符、颜色为 6 位十六进制）。
    pub async fn create_profile_theme(
        &self,
        request: ProfileThemeCreateRequest,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let name = normalize_profile_theme_name(&request.name)?;
        let body = profile_theme_create_body(&name, &request)?;
        let request = api_input(
            default_vrchat_api_endpoint(),
            "POST",
            "profile/theme",
            Some(body),
        );
        self.execute_as(
            "app__vrchat_profile_theme_create",
            format!("Creating profile theme {name}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 更新一条 VRC+ 资料主题（`PUT profile/theme/{themeId}`）。
    ///
    /// 主题 id 只走路径；请求体只包含显式给出的字段（OpenAPI 的
    /// `UpdateProfileThemeRequest` 全部可选）。旧版会把 `themeId` 一并塞进
    /// 请求体，服务端会忽略，这里不再重复。
    pub async fn update_profile_theme(
        &self,
        input: ProfileThemeUpdateInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let theme_id = require_text(input.theme_id, "VrchatProfileThemeUpdate requires themeId.")?;
        let params = normalize_profile_theme_update(input.params)?;
        let body = serde_json::to_value(params).map_err(Error::from)?;
        let request = api_input(
            default_vrchat_api_endpoint(),
            "PUT",
            format!("profile/theme/{}", encode_path_segment(&theme_id)),
            Some(body),
        );
        self.execute_as(
            "app__vrchat_profile_theme_update",
            format!("Updating profile theme {theme_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    /// 删除一条 VRC+ 资料主题（`DELETE profile/theme/{themeId}`）。
    pub async fn delete_profile_theme(
        &self,
        theme_id: String,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let theme_id = require_text(theme_id, "VrchatProfileThemeDelete requires themeId.")?;
        let request = api_input(
            default_vrchat_api_endpoint(),
            "DELETE",
            format!("profile/theme/{}", encode_path_segment(&theme_id)),
            None,
        );
        self.execute_as(
            "app__vrchat_profile_theme_delete",
            format!("Deleting profile theme {theme_id}."),
            request,
            VrchatScope::Vrchat,
            acting_user_id,
        )
        .await
    }

    pub async fn account_standing(&self) -> Result<VrchatResponse> {
        self.execute(
            "app__vrchat_current_user_account_standing_get",
            "Getting current user account standing.",
            account_standing_get_input(default_vrchat_api_endpoint()),
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn user_represented_group(&self, user_id: String) -> Result<VrchatResponse> {
        let (user_id, request) =
            user_represented_group_get_input(default_vrchat_api_endpoint(), user_id)?;
        self.execute(
            "app__vrchat_user_represented_group_get",
            format!("Getting represented group for user {user_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn friend_status(&self, user_id: String) -> Result<VrchatResponse> {
        let (user_id, request) = friend_status_get_input(default_vrchat_api_endpoint(), user_id)?;
        self.execute(
            "app__vrchat_friend_status_get",
            format!("Getting friend status for {user_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    fn observe_profile_bio(&self, response: &VrchatResponse) {
        let owner = OwnerId::new(self.auth_scope.snapshot().current_user_id);
        if let Err(error) = observe_profile_response(
            self.profile_bio.as_ref(),
            &self.realtime,
            &owner,
            response,
            &now_iso(),
        ) {
            tracing::warn!(error = %error, "failed to observe a profile bio");
        }
    }

    /// 记录 acting 账号自己的 bio（2xx 且响应是带字符串 `bio` 的 JSON 对象时）。
    ///
    /// 失败只记日志，不能拖垮资料读取本身。
    fn observe_self_profile_bio(&self, owner_user_id: &str, response: &VrchatResponse) {
        if !(200..300).contains(&response.status) {
            return;
        }
        let Ok(profile) = serde_json::from_str::<serde_json::Value>(&response.data) else {
            return;
        };
        let Some(bio) = profile.get("bio").and_then(serde_json::Value::as_str) else {
            return;
        };
        let owner = OwnerId::new(owner_user_id);
        if let Err(error) = self.profile_bio.observe_self_bio(&owner, bio, &now_iso()) {
            tracing::warn!(error = %error, "failed to observe the self profile bio");
        }
    }
}

/// 给人资料响应补上与主会话一致的派生字段（`$trustLevel` / `$presence` / `$location`）。
///
/// realtime 的 `get_user_via_cache` 在返回前会做同一件事；动作身份那条路径绕过了它，
/// 但前端资料卡依赖这些字段，所以在这里补齐，保证两种身份拿到的 `data` 同形。
/// 非 2xx / 非 JSON 对象原样返回（错误响应不做改造）。
fn with_derived_profile_fields(response: VrchatResponse) -> VrchatResponse {
    if !(200..300).contains(&response.status) {
        return response;
    }
    let Ok(mut profile) = serde_json::from_str::<serde_json::Value>(&response.data) else {
        return response;
    };
    let Some(object) = profile.as_object_mut() else {
        return response;
    };
    vrcx_0_core::user_facts::apply_derived_fields(object);
    match serde_json::to_string(&profile) {
        Ok(data) => VrchatResponse {
            status: response.status,
            data,
        },
        Err(_) => response,
    }
}

fn profile_theme_create_body(
    name: &str,
    request: &ProfileThemeCreateRequest,
) -> Result<serde_json::Value> {
    let button_color = normalize_profile_theme_color(&request.button_color, "buttonColor")?;
    let icon_color = normalize_profile_theme_color(&request.icon_color, "iconColor")?;
    let subtext_color = normalize_profile_theme_color(&request.subtext_color, "subtextColor")?;
    Ok(serde_json::json!({
        "name": name,
        "buttonColor": button_color,
        "iconColor": icon_color,
        "subtextColor": subtext_color,
    }))
}

fn normalize_profile_theme_update(
    params: ProfileThemeUpdateRequest,
) -> Result<ProfileThemeUpdateRequest> {
    let name = params
        .name
        .as_deref()
        .map(normalize_profile_theme_name)
        .transpose()?;
    let button_color = params
        .button_color
        .as_deref()
        .map(|value| normalize_profile_theme_color(value, "buttonColor"))
        .transpose()?;
    let icon_color = params
        .icon_color
        .as_deref()
        .map(|value| normalize_profile_theme_color(value, "iconColor"))
        .transpose()?;
    let subtext_color = params
        .subtext_color
        .as_deref()
        .map(|value| normalize_profile_theme_color(value, "subtextColor"))
        .transpose()?;
    Ok(ProfileThemeUpdateRequest {
        name,
        button_color,
        icon_color,
        subtext_color,
    })
}

fn normalize_profile_theme_name(value: &str) -> Result<String> {
    let name = value.trim();
    let char_count = name.chars().count();
    if char_count == 0 || char_count > PROFILE_THEME_NAME_MAX_CHARS {
        return Err(Error::Custom(
            "Profile theme name must be 1-12 characters.".into(),
        ));
    }
    Ok(name.to_string())
}

fn normalize_profile_theme_color(value: &str, field: &str) -> Result<String> {
    let hex = value.trim().trim_start_matches('#').to_ascii_lowercase();
    if hex.len() != 6 || !hex.chars().all(|character| character.is_ascii_hexdigit()) {
        return Err(Error::Custom(format!(
            "Profile theme {field} must be a six-digit hex color."
        )));
    }
    Ok(hex)
}

fn profile_theme_catalog_from_response(
    response: &VrchatResponse,
) -> Result<ProfileThemeCatalogOutput> {
    let response = VrchatJsonResponse::from(response);
    if !(200..300).contains(&response.status) || response.has_error_field() {
        return Err(response
            .to_failure("VRChat profile themes request failed")
            .into());
    }
    let mut catalog: ProfileThemeCatalogOutput =
        serde_json::from_value(response.json).map_err(|error| {
            Error::Custom(format!(
                "VRChat profile themes response is invalid: {error}"
            ))
        })?;
    catalog.themes.retain(|theme| !theme.id.trim().is_empty());
    Ok(catalog)
}

#[cfg(test)]
mod tests {
    use vrcx_0_contracts::vrchat_api::VrchatResponse;
    use vrcx_0_contracts::vrchat_requests::ProfileThemeUpdateRequest;

    use super::{
        normalize_profile_theme_color, normalize_profile_theme_name,
        normalize_profile_theme_update, profile_theme_catalog_from_response,
    };

    #[test]
    fn catalog_is_read_from_the_self_profile_payload() {
        let response = VrchatResponse {
            status: 200,
            data: r#"{
                "id": "usr_self",
                "themeId": "thm_selected",
                "themeButtonColor": "064b5c",
                "themeIconColor": "6ae3f9",
                "themeSubtextColor": "a9a9a9",
                "themes": [
                    {
                        "id": "thm_selected",
                        "name": "Ocean",
                        "buttonColor": "064b5c",
                        "iconColor": "6ae3f9",
                        "subtextColor": "a9a9a9"
                    },
                    { "id": " ", "name": "broken" }
                ]
            }"#
            .into(),
        };

        let catalog = profile_theme_catalog_from_response(&response).unwrap();

        assert_eq!(catalog.themes.len(), 1);
        assert_eq!(catalog.themes[0].id, "thm_selected");
        assert_eq!(catalog.themes[0].name, "Ocean");
        assert_eq!(catalog.selected_theme_id.as_deref(), Some("thm_selected"));
        assert_eq!(catalog.theme_button_color.as_deref(), Some("064b5c"));
        assert_eq!(catalog.theme_icon_color.as_deref(), Some("6ae3f9"));
        assert_eq!(catalog.theme_subtext_color.as_deref(), Some("a9a9a9"));
    }

    #[test]
    fn catalog_surfaces_vrchat_errors_instead_of_an_empty_list() {
        let response = VrchatResponse {
            status: 401,
            data: r#"{"error":{"message":"Unauthorized"}}"#.into(),
        };

        let error = profile_theme_catalog_from_response(&response).unwrap_err();

        assert_eq!(error.to_string(), "Unauthorized");
    }

    #[test]
    fn theme_names_are_trimmed_and_bounded_like_the_legacy_dialog() {
        assert_eq!(normalize_profile_theme_name("  Ocean  ").unwrap(), "Ocean");
        assert!(normalize_profile_theme_name("").is_err());
        assert!(normalize_profile_theme_name("   ").is_err());
        assert!(normalize_profile_theme_name("1234567890123").is_err());
        assert!(normalize_profile_theme_name("123456789012").is_ok());
    }

    #[test]
    fn theme_colors_are_normalized_to_lowercase_six_digit_hex() {
        assert_eq!(
            normalize_profile_theme_color(" #A1B2C3 ", "buttonColor").unwrap(),
            "a1b2c3"
        );
        assert!(normalize_profile_theme_color("", "buttonColor").is_err());
        assert!(normalize_profile_theme_color("#12345", "buttonColor").is_err());
        assert!(normalize_profile_theme_color("#zzzzzz", "buttonColor").is_err());
    }

    #[test]
    fn create_theme_body_matches_the_vrchat_profile_theme_contract() {
        let body = super::profile_theme_create_body(
            "Ocean",
            &vrcx_0_contracts::vrchat_requests::ProfileThemeCreateRequest {
                name: "Ocean".into(),
                button_color: "#AABBCC".into(),
                icon_color: "6ae3f9".into(),
                subtext_color: "#123456".into(),
            },
        )
        .unwrap();

        assert_eq!(
            body,
            serde_json::json!({
                "name": "Ocean",
                "buttonColor": "aabbcc",
                "iconColor": "6ae3f9",
                "subtextColor": "123456",
            })
        );
    }

    #[test]
    fn update_keeps_omitted_fields_omitted() {
        let params = normalize_profile_theme_update(ProfileThemeUpdateRequest {
            name: Some(" Dark ".into()),
            button_color: None,
            icon_color: Some("#AABBCC".into()),
            subtext_color: None,
        })
        .unwrap();

        assert_eq!(params.name.as_deref(), Some("Dark"));
        assert_eq!(params.button_color, None);
        assert_eq!(params.icon_color.as_deref(), Some("aabbcc"));
        assert_eq!(params.subtext_color, None);
        assert_eq!(
            serde_json::to_value(&params).unwrap(),
            serde_json::json!({ "name": "Dark", "iconColor": "aabbcc" })
        );
    }
}

#[cfg(test)]
mod self_profile_tests {
    use std::sync::{Arc, Mutex};

    use vrcx_0_application_core::{RemoteMutationGate, Result as CoreResult, RuntimeAuthScope};
    use vrcx_0_application_realtime::test_support::{runtime_with_active_session, TestDir};
    use vrcx_0_contracts::vrchat_api::{VrchatRequest, VrchatResponse, VrchatScope};
    use vrcx_0_core::OwnerId;

    use crate::accounts::{ActingAccountClient, ActingAccountFuture};
    use crate::media::MediaUploadPreprocessor;
    use crate::remote::{VrchatApiFuture, VrchatApiPort, VrchatApiRuntime};
    use crate::social::{PrintFavoritesStore, ProfileBioRecord, ProfileBioStore, UserNoteStore};
    use vrcx_0_contracts::memos::UserNoteOutput;

    use super::super::VrchatRemoteFacade;

    #[derive(Default)]
    struct RecordingPort {
        requests: Mutex<Vec<VrchatRequest>>,
        response: Mutex<Option<VrchatResponse>>,
    }

    impl VrchatApiPort for RecordingPort {
        fn execute(
            &self,
            _command: String,
            _detail: String,
            input: VrchatRequest,
            _scope: VrchatScope,
        ) -> VrchatApiFuture<'_> {
            self.requests.lock().unwrap().push(input);
            let response = self
                .response
                .lock()
                .unwrap()
                .clone()
                .unwrap_or(VrchatResponse {
                    status: 200,
                    data: r#"{"id":"usr_main","tags":["system_supporter"]}"#.into(),
                });
            Box::pin(async move { Ok(response) })
        }
    }

    struct StubActing {
        requests: Mutex<Vec<(String, VrchatRequest)>>,
        response: Mutex<Option<VrchatResponse>>,
    }

    impl StubActing {
        fn new() -> Self {
            Self {
                requests: Mutex::new(Vec::new()),
                response: Mutex::new(None),
            }
        }
    }

    impl ActingAccountClient for StubActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: VrchatRequest,
            _scope: VrchatScope,
        ) -> ActingAccountFuture<'a> {
            self.requests
                .lock()
                .unwrap()
                .push((acting_user_id.as_str().to_string(), request));
            let response = self
                .response
                .lock()
                .unwrap()
                .clone()
                .unwrap_or(VrchatResponse {
                    status: 200,
                    data: r#"{"id":"usr_other","tags":[]}"#.into(),
                });
            Box::pin(async move { Ok(response) })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> CoreResult<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    struct PassthroughMediaUpload;

    impl MediaUploadPreprocessor for PassthroughMediaUpload {
        fn prepare(&self, input: VrchatRequest) -> CoreResult<VrchatRequest> {
            Ok(input)
        }
    }

    struct EmptyPrintFavorites;

    impl PrintFavoritesStore for EmptyPrintFavorites {
        fn auto_delete_enabled(&self) -> CoreResult<bool> {
            Ok(false)
        }
        fn auto_delete_limit(&self) -> CoreResult<String> {
            Ok("60".into())
        }
        fn legacy_favorite_ids(&self) -> CoreResult<serde_json::Value> {
            Ok(serde_json::json!([]))
        }
        fn favorite_ids(&self, _user_id: &str) -> CoreResult<Option<serde_json::Value>> {
            Ok(None)
        }
        fn write_favorite_ids(&self, _user_id: &str, _ids: &serde_json::Value) -> CoreResult<()> {
            Ok(())
        }
    }

    #[derive(Default)]
    struct RecordingProfileBio {
        observed: Mutex<Vec<(OwnerId, String, String)>>,
    }

    impl RecordingProfileBio {
        fn observed(&self) -> Vec<(OwnerId, String, String)> {
            self.observed.lock().unwrap().clone()
        }
    }

    impl ProfileBioStore for RecordingProfileBio {
        fn checked_user_ids(
            &self,
            _owner: &OwnerId,
            _checked_since: &str,
        ) -> CoreResult<std::collections::HashSet<String>> {
            Ok(std::collections::HashSet::new())
        }
        fn last_seen(
            &self,
            _owner: &OwnerId,
            _user_id: &str,
        ) -> CoreResult<Option<ProfileBioRecord>> {
            Ok(None)
        }
        fn record(
            &self,
            _owner: &OwnerId,
            _user_id: &str,
            _record: &ProfileBioRecord,
        ) -> CoreResult<()> {
            Ok(())
        }
        fn mark_checked(
            &self,
            _owner: &OwnerId,
            _user_id: &str,
            _checked_at: &str,
        ) -> CoreResult<()> {
            Ok(())
        }
        fn next_stale_friend(
            &self,
            _owner: &OwnerId,
            _checked_before: &str,
        ) -> CoreResult<Option<String>> {
            Ok(None)
        }
        fn observe_self_bio(
            &self,
            owner: &OwnerId,
            bio: &str,
            observed_at: &str,
        ) -> CoreResult<()> {
            self.observed.lock().unwrap().push((
                owner.clone(),
                bio.to_string(),
                observed_at.to_string(),
            ));
            Ok(())
        }
    }

    struct EmptyUserNotes;

    impl UserNoteStore for EmptyUserNotes {
        fn list(&self, _owner: &OwnerId) -> CoreResult<Vec<UserNoteOutput>> {
            Ok(Vec::new())
        }
        fn sync(
            &self,
            _owner: &OwnerId,
            _remote: &[UserNoteOutput],
            _removed: &[UserNoteOutput],
        ) -> CoreResult<()> {
            Ok(())
        }
        fn save(&self, _owner: &OwnerId, _note: &UserNoteOutput) -> CoreResult<()> {
            Ok(())
        }
    }

    struct Fixture {
        _dir: TestDir,
        facade: VrchatRemoteFacade,
        port: Arc<RecordingPort>,
        acting: Arc<StubActing>,
        profile_bio: Arc<RecordingProfileBio>,
    }

    fn fixture(name: &str) -> Fixture {
        fixture_with_session(name, true)
    }

    fn fixture_with_session(name: &str, authenticated: bool) -> Fixture {
        let (dir, runtime, _) = runtime_with_active_session(name).expect("realtime test runtime");
        let auth_scope = RuntimeAuthScope::new();
        if authenticated {
            auth_scope.set("usr_main", "https://api.vrchat.cloud/api/1");
        }
        let port = Arc::new(RecordingPort::default());
        let acting = Arc::new(StubActing::new());
        let profile_bio = Arc::new(RecordingProfileBio::default());
        let api = VrchatApiRuntime::new(
            auth_scope.clone(),
            Arc::new(RemoteMutationGate::default()),
            port.clone(),
        );
        let facade = VrchatRemoteFacade::new(
            api,
            Arc::new(PassthroughMediaUpload),
            Arc::new(EmptyPrintFavorites),
            profile_bio.clone(),
            Arc::new(EmptyUserNotes),
            Arc::clone(runtime.runtime()),
            auth_scope,
            acting.clone(),
        );
        Fixture {
            _dir: dir,
            facade,
            port,
            acting,
            profile_bio,
        }
    }

    fn self_profile_request(request: &VrchatRequest) -> (&str, bool) {
        assert_eq!(request.method.as_deref(), Some("GET"));
        let as_self = request
            .query_params
            .as_ref()
            .and_then(|params| params.get("asSelf"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false);
        (request.path.as_deref().unwrap_or_default(), as_self)
    }

    #[tokio::test]
    async fn self_profile_without_an_acting_account_reads_the_session_account() {
        let fixture = fixture("facade-self-profile-session");

        // None / 空串 / 空白串 / 与会话账号相同 → 全部走主会话。
        for acting in [
            None,
            Some(OwnerId::new("")),
            Some(OwnerId::new("   ")),
            Some(OwnerId::new("usr_main")),
        ] {
            let response = fixture.facade.self_profile(acting.as_ref()).await.unwrap();
            assert_eq!(response.status, 200);
        }

        let requests = fixture.port.requests.lock().unwrap();
        assert_eq!(requests.len(), 4);
        for request in requests.iter() {
            assert_eq!(self_profile_request(request), ("profile/usr%5Fmain", true));
        }
        assert!(fixture.acting.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn self_profile_with_another_account_uses_the_isolated_client() {
        let fixture = fixture("facade-self-profile-acting");

        let response = fixture
            .facade
            .self_profile(Some(&OwnerId::new("  usr_other  ")))
            .await
            .unwrap();

        // 返回形态保持原始 VrchatResponse（status + data 原样透传）。
        assert_eq!(response.status, 200);
        assert_eq!(response.data, r#"{"id":"usr_other","tags":[]}"#);
        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(
            self_profile_request(&requests[0].1),
            ("profile/usr%5Fother", true)
        );
    }

    #[tokio::test]
    async fn self_profile_without_a_session_reports_the_missing_account() {
        let fixture = fixture_with_session("facade-self-profile-signed-out", false);

        let error = fixture.facade.self_profile(None).await.unwrap_err();

        assert_eq!(
            error.to_string(),
            "VrchatUserProfileSelfGet requires an authenticated user."
        );
        assert!(fixture.port.requests.lock().unwrap().is_empty());
        assert!(fixture.acting.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn user_get_without_acting_identity_keeps_the_session_cache_path() {
        let fixture = fixture("facade-user-get-session");

        // None / 空串 / 空白串 / 与会话账号相同 → 全部落到 realtime 的 user query cache
        // 路径（测试替身是 noop web 端口，所以这里会报错；关键是「没有切到副账号」）。
        for acting in [
            None,
            Some(OwnerId::new("")),
            Some(OwnerId::new("   ")),
            Some(OwnerId::new("usr_main")),
        ] {
            let error = fixture
                .facade
                .user_get("usr_target".into(), false, false, None, acting.as_ref())
                .await
                .expect_err("the noop realtime web client fails before any dispatch");
            assert!(error.to_string().contains("getUser query cache"), "{error}");
        }

        // 副账号隔离客户端零请求；请求由 realtime 自己发，不经过 facade 的 api 端口。
        assert!(fixture.acting.requests.lock().unwrap().is_empty());
        assert!(fixture.port.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn user_get_with_acting_identity_uses_the_isolated_client() {
        let fixture = fixture("facade-user-get-acting");

        // 传副账号（带空白的 id 会被规整成 usr_other）：走隔离客户端。
        let response = fixture
            .facade
            .user_get(
                "usr_target".into(),
                true,
                false,
                Some(false),
                Some(&OwnerId::new("  usr_other  ")),
            )
            .await
            .unwrap();

        assert_eq!(response.status, 200);
        let profile: serde_json::Value = serde_json::from_str(&response.data).unwrap();
        assert_eq!(profile["id"], "usr_other");
        // 派生字段与主会话路径同形（前端资料卡依赖）。
        assert!(
            profile
                .get(vrcx_0_core::derived_keys::TRUST_LEVEL)
                .is_some(),
            "{profile}"
        );
        assert!(
            profile.get(vrcx_0_core::derived_keys::PRESENCE).is_some(),
            "{profile}"
        );

        // 主会话 api 端口零请求；请求只用该账号 saved credentials 的 endpoint。
        assert!(fixture.port.requests.lock().unwrap().is_empty());
        let requests = fixture.acting.requests.lock().unwrap();
        assert_eq!(requests.len(), 1);
        assert_eq!(requests[0].0, "usr_other");
        assert_eq!(requests[0].1.method.as_deref(), Some("GET"));
        assert_eq!(requests[0].1.path.as_deref(), Some("users/usr%5Ftarget"));
        assert_eq!(
            requests[0].1.endpoint.as_deref(),
            Some("https://api.example.test/api/1")
        );
    }

    #[tokio::test]
    async fn self_profile_records_the_bio_for_the_acting_owner() {
        let fixture = fixture("facade-self-profile-bio");

        // 主会话自己的资料：记到会话账号名下。
        *fixture.port.response.lock().unwrap() = Some(VrchatResponse {
            status: 200,
            data: r#"{"id":"usr_main","bio":"session bio"}"#.into(),
        });
        fixture.facade.self_profile(None).await.unwrap();

        // 动作身份（副账号）自己的资料：记到副账号名下，不能混到主账号。
        *fixture.acting.response.lock().unwrap() = Some(VrchatResponse {
            status: 200,
            data: r#"{"id":"usr_other","bio":"acting bio"}"#.into(),
        });
        fixture
            .facade
            .self_profile(Some(&OwnerId::new("usr_other")))
            .await
            .unwrap();

        // 非 2xx / bio 不是字符串的响应不观察。
        *fixture.port.response.lock().unwrap() = Some(VrchatResponse {
            status: 500,
            data: r#"{"id":"usr_main","bio":"ignored"}"#.into(),
        });
        fixture.facade.self_profile(None).await.unwrap();
        *fixture.port.response.lock().unwrap() = Some(VrchatResponse {
            status: 200,
            data: r#"{"id":"usr_main","bio":null}"#.into(),
        });
        fixture.facade.self_profile(None).await.unwrap();

        let observed = fixture.profile_bio.observed();
        assert_eq!(observed.len(), 2);
        assert_eq!(observed[0].0.as_str(), "usr_main");
        assert_eq!(observed[0].1, "session bio");
        assert!(!observed[0].2.is_empty());
        assert_eq!(observed[1].0.as_str(), "usr_other");
        assert_eq!(observed[1].1, "acting bio");
    }
}
