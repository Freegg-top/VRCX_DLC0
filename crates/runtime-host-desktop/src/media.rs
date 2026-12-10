use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::Value;
use vrcx_0_application::media::{
    self as application_media, InventoryItemsCollectDeps, InventoryItemsCollectInput,
    InventoryItemsCollectOutput, LegacyEntityImageKind, LegacyEntityImageUploadInput,
    LegacyMediaUploadDeps, LegacyMediaUploadFuture, LegacyMediaUploadGate, LegacyMediaUploadPort,
    LegacyMediaUploadRequest, LegacyMediaUploadResult,
};
use vrcx_0_application::social::{
    favorite_state, set_print_favorite, set_print_favorites, PrintFavoriteBulkResult,
    PrintFavoriteState, PrintFavoritesStore,
};
use vrcx_0_application_core::{
    save_ugc_image_to_file, AuthenticatedMutationContext, Error as ApplicationError, ImageCache,
    RemoteMutationGate, Result as ApplicationResult, RuntimeAuthScope, RuntimeDiagnostics,
    RuntimeOperationStatus,
};
use vrcx_0_contracts::vrchat_api::{VrchatJsonResponse, VrchatRequest, VrchatScope};
use vrcx_0_contracts::UgcCategory;
use vrcx_0_core::json::JsonExt;
use vrcx_0_media::media_files::{decode_file_base64, md5_base64, sign_file};
use vrcx_0_platform::app_paths::AppPaths;
use vrcx_0_vrchat_protocol::media::{
    avatar_image_set_input, file_put_input, file_upload_finish_input, file_upload_stage_path,
    file_upload_start_input, file_version_create_input, normalize_media_endpoint,
    world_image_set_input, FileUploadStageKind,
};

use crate::{HostFileAccess, Result};

#[derive(Clone)]
pub struct DesktopMediaRuntime {
    pub(crate) file_access: HostFileAccess,
    pub(crate) paths: AppPaths,
    pub(crate) image_cache: Arc<ImageCache>,
    pub(crate) print_adapter: Arc<dyn PrintFavoritesStore>,
    pub(crate) media_upload_adapter: Arc<vrcx_0_outbound_adapters::LocalMediaUploadAdapter>,
    pub(crate) inventory_remote: vrcx_0_outbound_adapters::VrchatRequestAdapter,
    pub(crate) auth_scope: RuntimeAuthScope,
    pub(crate) remote_mutations: Arc<RemoteMutationGate>,
    pub(crate) diagnostics: RuntimeDiagnostics,
    /// 动作身份（多账号）：库存收集等媒体读命令按账号执行。
    pub(crate) acting: Arc<dyn vrcx_0_application::accounts::ActingAccountClient>,
}

impl DesktopMediaRuntime {
    pub fn decode_image_file(
        &self,
        default_name: &str,
        base64_data: &str,
    ) -> Result<(String, Vec<u8>)> {
        Ok(vrcx_0_media::media_files::decode_image_file(
            default_name,
            base64_data,
        )?)
    }

    pub fn write_image_file(&self, path: PathBuf, file_name: &str, bytes: &[u8]) -> Result<String> {
        Ok(vrcx_0_media::media_files::write_image_file(
            path, file_name, bytes,
        )?)
    }

    pub fn resize_image_to_fit_limits(&self, base64_data: &str) -> Result<String> {
        Ok(vrcx_0_media::image_processing::resize_image_to_fit_limits_base64(base64_data)?)
    }

    pub fn crop_all_prints(&self, ugc_folder_path: &str) -> Result<()> {
        self.file_access
            .ensure_write_allowed(ugc_folder_path, &self.paths)?;
        Ok(vrcx_0_media::image_processing::crop_all_prints(
            ugc_folder_path,
        )?)
    }

    pub fn crop_print_image(&self, path: &str) -> Result<bool> {
        self.file_access.ensure_write_allowed(path, &self.paths)?;
        vrcx_0_media::image_processing::crop_print_file(Path::new(path)).map_err(|error| {
            vrcx_0_application_core::Error::Custom(format!("{path}: {error}")).into()
        })
    }

    pub async fn save_ugc_category(
        &self,
        category: UgcCategory,
        url: String,
        ugc_folder_path: String,
        month_folder: String,
        file_name: String,
    ) -> Result<String> {
        self.file_access
            .ensure_write_allowed(&ugc_folder_path, &self.paths)?;
        Ok(save_ugc_image_to_file(
            &self.image_cache,
            &url,
            &ugc_folder_path,
            category,
            &month_folder,
            &file_name,
        )
        .await?)
    }

    pub async fn upload_legacy_entity_image(
        &self,
        input: LegacyEntityImageUploadInput,
        kind: LegacyEntityImageKind,
        command: &str,
        acting_user_id: Option<&vrcx_0_core::OwnerId>,
    ) -> Result<vrcx_0_contracts::vrchat_api::VrchatResponse> {
        // 动作身份：缺省 / 空值 / 同活跃账号 → 主会话（零回归）；
        // 其他已保存账号 → 该账号隔离客户端，且不要求主会话已登录。
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        let acting = vrcx_0_application::accounts::resolve_acting(
            Some(self.acting.as_ref()),
            acting_user_id,
            &active_user_id,
        )?;
        let result = if let Some(acting) = acting {
            self.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Running,
                format!("Uploading legacy {} image.", kind.label()),
            );
            let port = ActingLegacyMediaUploadPort { acting };
            application_media::upload_legacy_entity_image(
                LegacyMediaUploadDeps::for_acting(&port, acting),
                input,
                kind,
            )
            .await
        } else {
            // 主会话路径保持原有时序：先捕获 mutation context，再记录运行状态。
            let mutation = AuthenticatedMutationContext::capture(
                &self.auth_scope,
                &self.remote_mutations,
                "Legacy media mutation",
            )?;
            self.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Running,
                format!("Uploading legacy {} image.", kind.label()),
            );
            application_media::upload_legacy_entity_image(
                LegacyMediaUploadDeps::new(self.media_upload_adapter.as_ref(), mutation),
                input,
                kind,
            )
            .await
        };
        match &result {
            Ok(response) => self.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Ok,
                format!("status={}", response.status),
            ),
            Err(error) => self.diagnostics.record_command(
                command,
                RuntimeOperationStatus::Error,
                error.to_string(),
            ),
        }
        Ok(result?)
    }

    pub fn print_favorites(&self) -> Result<PrintFavoriteState> {
        Ok(favorite_state(
            self.print_adapter.as_ref(),
            &self.auth_scope.snapshot().current_user_id,
        )?)
    }

    pub fn set_print_favorite(
        &self,
        print_id: &str,
        favorite: bool,
        acting_user_id: Option<&vrcx_0_core::OwnerId>,
    ) -> Result<PrintFavoriteState> {
        Ok(set_print_favorite(
            self.print_adapter.as_ref(),
            &self.print_favorite_owner(acting_user_id),
            print_id,
            favorite,
        )?)
    }

    pub fn set_print_favorites(
        &self,
        print_ids: &[String],
        favorite: bool,
        acting_user_id: Option<&vrcx_0_core::OwnerId>,
    ) -> Result<PrintFavoriteBulkResult> {
        Ok(set_print_favorites(
            self.print_adapter.as_ref(),
            &self.print_favorite_owner(acting_user_id),
            print_ids,
            favorite,
        )?)
    }

    /// 打印收藏按 owner 分表存放：`actingUserId` 指向副号时写副号自己的行
    /// （纯本地操作，不触碰任何远程会话）。
    fn print_favorite_owner(&self, acting_user_id: Option<&vrcx_0_core::OwnerId>) -> String {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        vrcx_0_application::accounts::acting_target(acting_user_id, &active_user_id)
            .map(|owner| owner.as_str().to_string())
            .unwrap_or(active_user_id)
    }

    pub async fn collect_inventory_items(
        &self,
        input: InventoryItemsCollectInput,
    ) -> Result<InventoryItemsCollectOutput> {
        let expected_scope = self.auth_scope.snapshot();
        // 以副账号身份收集时不依赖主会话活跃状态。
        let is_acting = vrcx_0_application::accounts::acting_target(
            input.acting_user_id.as_ref(),
            &expected_scope.current_user_id,
        )
        .is_some();
        if !is_acting
            && (!expected_scope.active || expected_scope.current_user_id.trim().is_empty())
        {
            return Err(vrcx_0_application_core::Error::Custom(
                "Inventory collect requires an authenticated session.".into(),
            )
            .into());
        }
        Ok(application_media::collect_inventory_items(
            &InventoryItemsCollectDeps::new(
                &self.inventory_remote,
                &self.auth_scope,
                expected_scope,
            )
            .with_acting(self.acting.as_ref()),
            input,
        )
        .await?)
    }
}

/// 动作身份的 legacy 图片上传端口。
///
/// 上传链的每一步（fileVersion、分片 start / PUT / finish、实体换图）都由该账号
/// 的隔离客户端发出：`ActingAccountClient` 负责端点重写、相邻请求限速，以及
/// 401 / 403 → 「该账号凭据已过期，请重新登录」。
/// 与 `LocalMediaUploadAdapter` 的主会话链路保持同一协议顺序（见
/// `crates/outbound-adapters/src/media_upload.rs`）。
struct ActingLegacyMediaUploadPort<'a> {
    acting: vrcx_0_application::accounts::ActingRequest<'a>,
}

impl LegacyMediaUploadPort for ActingLegacyMediaUploadPort<'_> {
    fn upload<'a>(
        &'a self,
        request: LegacyMediaUploadRequest,
        gate: &'a dyn LegacyMediaUploadGate,
    ) -> LegacyMediaUploadFuture<'a> {
        Box::pin(upload_legacy_media_with_acting(self.acting, request, gate))
    }
}

async fn upload_legacy_media_with_acting(
    acting: vrcx_0_application::accounts::ActingRequest<'_>,
    request: LegacyMediaUploadRequest,
    gate: &dyn LegacyMediaUploadGate,
) -> ApplicationResult<LegacyMediaUploadResult> {
    let target_label = request.kind.label();
    let endpoint = normalize_media_endpoint(&request.endpoint);
    let file_data = decode_file_base64(&request.base64_file)
        .map_err(|error| ApplicationError::Custom(error.to_string()))?;
    let file_md5 = md5_base64(&file_data);
    let file_size_in_bytes = request
        .file_size_in_bytes
        .filter(|value| *value > 0)
        .unwrap_or(file_data.len() as i64);
    let signature_file = sign_file(&file_data);
    let signature_md5 = md5_base64(&signature_file);
    let signature_size_in_bytes = signature_file.len() as i64;

    let upload = send_acting_json(
        &acting,
        gate,
        file_version_create_input(
            endpoint.clone(),
            request.source_file_id,
            file_md5.clone(),
            file_size_in_bytes,
            signature_md5.clone(),
            signature_size_in_bytes,
        )?,
        &format!("{target_label} image upload failed"),
    )
    .await?;
    let uploaded_file_id = upload.text_field("id");
    let file_version = latest_file_version(&upload).ok_or_else(|| {
        ApplicationError::Custom(format!(
            "{target_label} image upload did not return a file version."
        ))
    })?;
    if uploaded_file_id.is_empty() {
        return Err(ApplicationError::Custom(format!(
            "{target_label} image upload did not return a file id."
        )));
    }

    for (kind, file_data, file_mime, file_md5) in [
        (FileUploadStageKind::File, file_data, "image/png", file_md5),
        (
            FileUploadStageKind::Signature,
            signature_file,
            "application/x-rsync-signature",
            signature_md5,
        ),
    ] {
        let stage_path = file_upload_stage_path(uploaded_file_id.clone(), file_version, kind)?;
        let start = send_acting_json(
            &acting,
            gate,
            file_upload_start_input(endpoint.clone(), stage_path.clone()),
            &format!("{target_label} image upload failed"),
        )
        .await?;
        let upload_url = start.text_field("url");
        if upload_url.is_empty() {
            return Err(ApplicationError::Custom(format!(
                "{target_label} image upload did not return a {kind} upload URL."
            )));
        }
        send_acting_ok(
            &acting,
            gate,
            file_put_input(upload_url, file_data, file_mime.to_string(), file_md5),
            &format!("{target_label} image file PUT failed"),
        )
        .await?;
        send_acting_json(
            &acting,
            gate,
            file_upload_finish_input(endpoint.clone(), stage_path),
            &format!("{target_label} image upload failed"),
        )
        .await?;
    }

    let image_url = format!("{endpoint}/file/{uploaded_file_id}/{file_version}/file");
    let entity_request = match request.kind {
        LegacyEntityImageKind::Avatar => {
            avatar_image_set_input(endpoint, request.entity_id, image_url.clone())
        }
        LegacyEntityImageKind::World => {
            world_image_set_input(endpoint, request.entity_id, image_url.clone())
        }
    }?;
    let entity = send_acting_json(
        &acting,
        gate,
        entity_request,
        &format!("{target_label} image change failed"),
    )
    .await?;

    Ok(LegacyMediaUploadResult {
        entity: entity.into(),
        image_url,
        file_id: uploaded_file_id,
        file_version,
    })
}

async fn send_acting_json(
    acting: &vrcx_0_application::accounts::ActingRequest<'_>,
    gate: &dyn LegacyMediaUploadGate,
    input: VrchatRequest,
    fallback_message: &str,
) -> ApplicationResult<Value> {
    let response = send_acting_response(acting, gate, input).await?;
    let response = VrchatJsonResponse::from(&response);
    if response.is_failure() {
        return Err(ApplicationError::Custom(
            response.error_message_or(fallback_message),
        ));
    }
    Ok(response.json)
}

async fn send_acting_ok(
    acting: &vrcx_0_application::accounts::ActingRequest<'_>,
    gate: &dyn LegacyMediaUploadGate,
    input: VrchatRequest,
    fallback_message: &str,
) -> ApplicationResult<()> {
    let response = send_acting_response(acting, gate, input).await?;
    if !(200..300).contains(&response.status) {
        return Err(ApplicationError::Custom(format!(
            "{fallback_message} ({})",
            response.status
        )));
    }
    Ok(())
}

async fn send_acting_response(
    acting: &vrcx_0_application::accounts::ActingRequest<'_>,
    gate: &dyn LegacyMediaUploadGate,
    input: VrchatRequest,
) -> ApplicationResult<vrcx_0_contracts::vrchat_api::VrchatResponse> {
    gate.before_request().await?;
    let response = acting.send(input, VrchatScope::VrchatMedia).await?;
    gate.after_request()?;
    Ok(response)
}

fn value_as_i64(value: &Value) -> Option<i64> {
    value
        .as_i64()
        .or_else(|| value.as_u64().and_then(|value| i64::try_from(value).ok()))
        .or_else(|| value.as_str().and_then(|value| value.parse::<i64>().ok()))
}

fn latest_file_version(upload: &Value) -> Option<i64> {
    upload
        .as_object()
        .and_then(|object| object.get("versions"))
        .and_then(Value::as_array)
        .and_then(|versions| versions.last())
        .and_then(|version| version.as_object().and_then(|object| object.get("version")))
        .and_then(value_as_i64)
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use vrcx_0_application::accounts::{ActingAccountClient, ActingAccountFuture, ActingRequest};
    use vrcx_0_contracts::vrchat_api::VrchatResponse;
    use vrcx_0_core::OwnerId;

    use super::*;

    struct ScriptedActingClient {
        responses: Mutex<Vec<VrchatResponse>>,
        sent: Mutex<Vec<VrchatRequest>>,
    }

    impl ScriptedActingClient {
        fn new(responses: Vec<VrchatResponse>) -> Self {
            Self {
                responses: Mutex::new(responses),
                sent: Mutex::new(Vec::new()),
            }
        }
    }

    impl ActingAccountClient for ScriptedActingClient {
        fn send<'a>(
            &'a self,
            _acting_user_id: &'a OwnerId,
            request: VrchatRequest,
            _scope: VrchatScope,
        ) -> ActingAccountFuture<'a> {
            self.sent
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .push(request);
            let response = {
                let mut responses = self
                    .responses
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                assert!(
                    !responses.is_empty(),
                    "unexpected acting request: the upload chain ran past the script"
                );
                responses.remove(0)
            };
            Box::pin(async move { Ok(response) })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> ApplicationResult<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    struct NoopGate;

    impl LegacyMediaUploadGate for NoopGate {
        fn before_request(&self) -> vrcx_0_application::media::LegacyMediaUploadGateFuture<'_> {
            Box::pin(async { Ok(()) })
        }

        fn after_request(&self) -> ApplicationResult<()> {
            Ok(())
        }
    }

    fn ok(data: Value) -> VrchatResponse {
        VrchatResponse {
            status: 200,
            data: data.to_string(),
        }
    }

    #[tokio::test]
    async fn acting_legacy_upload_runs_the_whole_chain_through_the_account_client() {
        let client = ScriptedActingClient::new(vec![
            ok(serde_json::json!({ "id": "file_new", "versions": [{ "version": 2 }] })),
            ok(serde_json::json!({ "url": "https://upload.example.test/file" })),
            ok(serde_json::json!({})),
            ok(serde_json::json!({})),
            ok(serde_json::json!({ "url": "https://upload.example.test/signature" })),
            ok(serde_json::json!({})),
            ok(serde_json::json!({})),
            ok(serde_json::json!({
                "id": "avtr_1",
                "imageUrl": "https://api.example.test/api/1/file/file_new/2/file"
            })),
        ]);
        let owner = OwnerId::new("usr_other");
        let acting = ActingRequest {
            client: &client,
            owner: &owner,
        };
        let request = LegacyMediaUploadRequest {
            endpoint: "https://api.example.test/api/1".into(),
            entity_id: "avtr_1".into(),
            source_file_id: "file_source".into(),
            // "hello" 的 base64：上传链对文件字节做 md5 / rsync 签名。
            base64_file: "aGVsbG8=".into(),
            file_size_in_bytes: None,
            kind: LegacyEntityImageKind::Avatar,
        };

        let result = upload_legacy_media_with_acting(acting, request, &NoopGate)
            .await
            .unwrap();

        assert_eq!(result.file_id, "file_new");
        assert_eq!(result.file_version, 2);
        assert_eq!(
            result.image_url,
            "https://api.example.test/api/1/file/file_new/2/file"
        );
        assert_eq!(
            result.entity.as_value().text_field("imageUrl"),
            result.image_url
        );

        let sent = client.sent.lock().unwrap();
        let steps: Vec<(&str, Option<&str>, Option<&str>)> = sent
            .iter()
            .map(|request| {
                (
                    request.method.as_deref().unwrap_or("GET"),
                    request.path.as_deref(),
                    request.url.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            steps,
            vec![
                ("POST", Some("file/file%5Fsource"), None),
                ("PUT", Some("file/file%5Fnew/2/file/start"), None),
                // `VrchatUpload::FilePut` 走完整 URL，方法由传输层固定为 PUT。
                ("GET", None, Some("https://upload.example.test/file")),
                ("PUT", Some("file/file%5Fnew/2/file/finish"), None),
                ("PUT", Some("file/file%5Fnew/2/signature/start"), None),
                ("GET", None, Some("https://upload.example.test/signature")),
                ("PUT", Some("file/file%5Fnew/2/signature/finish"), None),
                ("PUT", Some("avatars/avtr%5F1"), None),
            ]
        );
    }
}
