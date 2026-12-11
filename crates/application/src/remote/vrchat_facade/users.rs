use vrcx_0_application_core::{Error, Result};
use vrcx_0_contracts::vrchat_api::{VrchatJsonResponse, VrchatResponse, VrchatScope};
use vrcx_0_contracts::vrchat_requests::{
    ProfileThemeCatalogOutput, ProfileThemeCreateRequest, ProfileThemeUpdateInput,
    ProfileThemeUpdateRequest,
};
use vrcx_0_core::time::now_iso;
use vrcx_0_core::vrchat_endpoints::VRCHAT_API_DEFAULT_ENDPOINT;
use vrcx_0_core::OwnerId;
use vrcx_0_vrchat_protocol::friends::friend_status_get_input;
use vrcx_0_vrchat_protocol::http_api::{api_input, encode_path_segment, require_text};
use vrcx_0_vrchat_protocol::users::{
    account_standing_get_input, profile_get_input, user_represented_group_get_input,
};

use crate::accounts::acting_target;
use crate::social::observe_profile_response;

use super::VrchatRemoteFacade;

/// 旧版 `EditProfileDialog.vue` 的输入约束：1-12 个字符。
const PROFILE_THEME_NAME_MAX_CHARS: usize = 12;

impl VrchatRemoteFacade {
    pub async fn user_profile(&self, user_id: String, as_self: bool) -> Result<VrchatResponse> {
        let (user_id, request) =
            profile_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), user_id, as_self)?;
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
        let request =
            profile_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), user_id.clone(), true)?.1;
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
            VRCHAT_API_DEFAULT_ENDPOINT.into(),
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
            VRCHAT_API_DEFAULT_ENDPOINT.into(),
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
            VRCHAT_API_DEFAULT_ENDPOINT.into(),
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
            account_standing_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into()),
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn user_represented_group(&self, user_id: String) -> Result<VrchatResponse> {
        let (user_id, request) =
            user_represented_group_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), user_id)?;
        self.execute(
            "app__vrchat_user_represented_group_get",
            format!("Getting represented group for user {user_id}."),
            request,
            VrchatScope::Vrchat,
        )
        .await
    }

    pub async fn friend_status(&self, user_id: String) -> Result<VrchatResponse> {
        let (user_id, request) =
            friend_status_get_input(VRCHAT_API_DEFAULT_ENDPOINT.into(), user_id)?;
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
