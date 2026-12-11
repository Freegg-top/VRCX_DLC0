use std::sync::Arc;
use std::time::Duration;

use futures_util::future::BoxFuture;
use serde::{de::Error as _, Deserialize, Deserializer};
use vrcx_0_application_core::vrchat_api::require_text;
use vrcx_0_application_core::{
    AuthenticatedMutationContext, RemoteMutationGate, Result, RuntimeAuthScope,
};
use vrcx_0_contracts::vrchat_api::{VrchatResponse, VrchatScope};
use vrcx_0_contracts::vrchat_requests::{
    QueryOrder, ReleaseStatusFilter, WorldRatingValue, WorldSearchSort, WorldTagsUpdateInput,
    WorldTagsUpdateOutput, WorldUpdateRequest,
};
use vrcx_0_core::OwnerId;

use crate::accounts::{resolve_acting, ActingAccountClient};

const WORLD_REMOTE_MUTATION_INTERVAL: Duration = Duration::from_millis(250);

const WORLD_TAG_AUTHOR_PREFIX: &str = "author_tag_";
const WORLD_TAG_CONTENT_PREFIX: &str = "content_";
const WORLD_TAG_DEBUG_ALLOWED: &str = "debug_allowed";
const WORLD_PROP_ABILITY_PLAYER_MOVEMENT: &str = "player_movement";
/// 由标签编辑器勾选框管理的 `content_*` 标签（其余 `content_*` 视为自定义标签保留）。
const WORLD_MANAGED_CONTENT_TAGS: [&str; 5] = [
    "content_horror",
    "content_gore",
    "content_violence",
    "content_adult",
    "content_sex",
];
/// 由标签编辑器勾选框管理的 `feature_*` 标签。
const WORLD_MANAGED_FEATURE_TAGS: [&str; 9] = [
    "feature_avatar_scaling_disabled",
    "feature_focus_view_disabled",
    "feature_emoji_disabled",
    "feature_stickers_disabled",
    "feature_pedestals_disabled",
    "feature_prints_disabled",
    "feature_drones_disabled",
    "feature_props_disabled",
    "feature_third_person_view_disabled",
];

pub fn deserialize_nonnegative_i32<'de, D>(deserializer: D) -> std::result::Result<i32, D::Error>
where
    D: Deserializer<'de>,
{
    let value = i32::deserialize(deserializer)?;
    if value < 0 {
        return Err(D::Error::custom("value must be non-negative"));
    }
    Ok(value)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WorldRemoteOperation {
    ListByUser {
        user_id: String,
        n: i32,
        offset: i32,
        sort: WorldSearchSort,
        order: QueryOrder,
        release_status: ReleaseStatusFilter,
    },
    PersistentDataExists {
        user_id: String,
        world_id: String,
    },
    Save {
        world_id: String,
        params: WorldUpdateRequest,
    },
    Delete {
        world_id: String,
    },
    Publish {
        world_id: String,
    },
    Unpublish {
        world_id: String,
    },
    PersistentDataDelete {
        user_id: String,
        world_id: String,
    },
    RatingGet {
        world_id: String,
    },
    RatingSet {
        world_id: String,
        value: Option<WorldRatingValue>,
    },
}

impl WorldRemoteOperation {
    fn hydrates_response(&self) -> bool {
        matches!(
            self,
            Self::Save { .. } | Self::Publish { .. } | Self::Unpublish { .. }
        )
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WorldRemoteScope {
    Public,
    Authenticated {
        current_user_id: String,
        endpoint: String,
    },
}

pub type WorldRemoteFuture<'a> = BoxFuture<'a, Result<VrchatResponse>>;

pub trait WorldRemotePort: Send + Sync {
    fn execute(
        &self,
        scope: WorldRemoteScope,
        operation: WorldRemoteOperation,
    ) -> WorldRemoteFuture<'_>;
}

pub trait WorldResponseProjectionPort: Send + Sync {
    fn hydrate(&self, response: &VrchatResponse);
}

#[derive(Clone)]
pub struct WorldRemoteRuntime {
    auth_scope: RuntimeAuthScope,
    remote_mutations: Arc<RemoteMutationGate>,
    remote: Arc<dyn WorldRemotePort>,
    projection: Arc<dyn WorldResponseProjectionPort>,
    /// 动作身份端口（多账号）：`save_tags` 的 `actingUserId` 走该账号的隔离客户端。
    /// 缺省为 None，既有命令行为完全不变。
    acting: Option<Arc<dyn ActingAccountClient>>,
}

impl WorldRemoteRuntime {
    pub fn new(
        auth_scope: RuntimeAuthScope,
        remote_mutations: Arc<RemoteMutationGate>,
        remote: Arc<dyn WorldRemotePort>,
        projection: Arc<dyn WorldResponseProjectionPort>,
    ) -> Self {
        Self {
            auth_scope,
            remote_mutations,
            remote,
            projection,
            acting: None,
        }
    }

    /// 装配动作身份端口（生产接线；测试可省略）。
    pub fn with_acting(mut self, acting: Arc<dyn ActingAccountClient>) -> Self {
        self.acting = Some(acting);
        self
    }

    pub async fn list_by_user(
        &self,
        user_id: String,
        n: i32,
        offset: i32,
        sort: WorldSearchSort,
        order: QueryOrder,
        release_status: ReleaseStatusFilter,
    ) -> Result<VrchatResponse> {
        let user_id = require_text(user_id, "VrchatWorldListByUserGet requires userId.")?;
        require_nonnegative(n)?;
        require_nonnegative(offset)?;
        self.execute_read(WorldRemoteOperation::ListByUser {
            user_id,
            n,
            offset,
            sort,
            order,
            release_status,
        })
        .await
    }

    pub async fn persistent_data_exists(
        &self,
        user_id: String,
        world_id: String,
    ) -> Result<VrchatResponse> {
        let user_id = require_text(user_id, "VrchatWorldPersistentDataExists requires userId.")?;
        let world_id = require_text(
            world_id,
            "VrchatWorldPersistentDataExists requires worldId.",
        )?;
        self.execute_read(WorldRemoteOperation::PersistentDataExists { user_id, world_id })
            .await
    }

    pub async fn save(
        &self,
        world_id: String,
        params: WorldUpdateRequest,
    ) -> Result<VrchatResponse> {
        let world_id = require_text(world_id, "VrchatWorldSave requires worldId.")?;
        if params.id != world_id {
            return Err(vrcx_0_application_core::Error::Custom(
                "VrchatWorldSave params.id must match worldId.".into(),
            ));
        }
        self.execute_mutation(WorldRemoteOperation::Save { world_id, params })
            .await
    }

    /// 世界标签编辑器的落库入口（旧版 `SetWorldTagsDialog.vue` 的语义）。
    ///
    /// 读取的旧状态由调用方随 `input.existing*` 传入（旧版同样从已加载的
    /// world 对象取）；写入走 `PUT worlds/{worldId}`，只提交
    /// `tags` 与 `disabledPropAbilities`。
    /// `acting_user_id` 为 Some(其他已保存账号) 时用该账号的隔离客户端写。
    pub async fn save_tags(
        &self,
        input: WorldTagsUpdateInput,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<WorldTagsUpdateOutput> {
        let world_id = require_text(
            input.world_id.clone(),
            "VrchatWorldTagsSet requires worldId.",
        )?;
        let (tags, disabled_prop_abilities) = plan_world_tags(&input);
        let params = WorldUpdateRequest {
            id: world_id.clone(),
            name: None,
            description: None,
            capacity: None,
            recommended_capacity: None,
            preview_youtube_id: None,
            tags: Some(tags.clone()),
            url_list: None,
            disabled_prop_abilities: Some(disabled_prop_abilities.clone()),
        };
        let response = self.save_as(world_id, params, acting_user_id).await?;
        Ok(WorldTagsUpdateOutput {
            tags,
            disabled_prop_abilities,
            response,
        })
    }

    async fn save_as(
        &self,
        world_id: String,
        params: WorldUpdateRequest,
        acting_user_id: Option<&OwnerId>,
    ) -> Result<VrchatResponse> {
        let active_user_id = self.auth_scope.snapshot().current_user_id;
        match resolve_acting(self.acting.as_deref(), acting_user_id, &active_user_id)? {
            Some(acting) => {
                let endpoint = acting.endpoint()?;
                let (_, request) =
                    vrcx_0_vrchat_protocol::worlds::world_save_input(endpoint, world_id, params)?;
                let response = acting.send(request, VrchatScope::Vrchat).await?;
                if (200..300).contains(&response.status) {
                    self.projection.hydrate(&response);
                }
                Ok(response)
            }
            // 缺省 / 与活跃账号相同 → 既有主会话路径（零回归）。
            None => self.save(world_id, params).await,
        }
    }

    pub async fn delete(&self, world_id: String) -> Result<VrchatResponse> {
        let world_id = require_text(world_id, "VrchatWorldDelete requires worldId.")?;
        self.execute_mutation(WorldRemoteOperation::Delete { world_id })
            .await
    }

    pub async fn publish(&self, world_id: String) -> Result<VrchatResponse> {
        let world_id = require_text(world_id, "VrchatWorldPublish requires worldId.")?;
        self.execute_mutation(WorldRemoteOperation::Publish { world_id })
            .await
    }

    pub async fn unpublish(&self, world_id: String) -> Result<VrchatResponse> {
        let world_id = require_text(world_id, "VrchatWorldUnpublish requires worldId.")?;
        self.execute_mutation(WorldRemoteOperation::Unpublish { world_id })
            .await
    }

    pub async fn persistent_data_delete(
        &self,
        user_id: String,
        world_id: String,
    ) -> Result<VrchatResponse> {
        let user_id = require_text(user_id, "VrchatWorldPersistentDataDelete requires userId.")?;
        let world_id = require_text(
            world_id,
            "VrchatWorldPersistentDataDelete requires worldId.",
        )?;
        self.execute_mutation(WorldRemoteOperation::PersistentDataDelete { user_id, world_id })
            .await
    }

    pub async fn rating_get(&self, world_id: String) -> Result<VrchatResponse> {
        let world_id = require_text(world_id, "VrchatWorldRatingGet requires worldId.")?;
        self.execute_read(WorldRemoteOperation::RatingGet { world_id })
            .await
    }

    pub async fn rating_set(
        &self,
        world_id: String,
        value: Option<WorldRatingValue>,
    ) -> Result<VrchatResponse> {
        let world_id = require_text(world_id, "VrchatWorldRatingSet requires worldId.")?;
        self.execute_mutation(WorldRemoteOperation::RatingSet { world_id, value })
            .await
    }

    async fn execute_read(&self, operation: WorldRemoteOperation) -> Result<VrchatResponse> {
        self.remote
            .execute(WorldRemoteScope::Public, operation)
            .await
    }

    async fn execute_mutation(&self, operation: WorldRemoteOperation) -> Result<VrchatResponse> {
        let mutation = AuthenticatedMutationContext::capture(
            &self.auth_scope,
            self.remote_mutations.as_ref(),
            "VRChat mutation",
        )?;
        let scope = WorldRemoteScope::Authenticated {
            current_user_id: mutation.scope().current_user_id.clone(),
            endpoint: mutation.scope().endpoint.clone(),
        };
        let hydrates_response = operation.hydrates_response();
        let response = mutation
            .run_after_wait(WORLD_REMOTE_MUTATION_INTERVAL, || {
                self.remote.execute(scope, operation)
            })
            .await?;
        if hydrates_response {
            self.projection.hydrate(&response);
        }
        Ok(response)
    }
}

fn require_nonnegative(value: i32) -> Result<()> {
    if value < 0 {
        return Err(vrcx_0_application_core::Error::Custom(
            "value must be non-negative".into(),
        ));
    }
    Ok(())
}

fn is_managed_world_tag(tag: &str) -> bool {
    tag == WORLD_TAG_DEBUG_ALLOWED
        || WORLD_MANAGED_FEATURE_TAGS.contains(&tag)
        || tag.starts_with(WORLD_TAG_AUTHOR_PREFIX)
        || tag.starts_with(WORLD_TAG_CONTENT_PREFIX)
}

fn push_unique(values: &mut Vec<String>, value: impl Into<String>) {
    let value = value.into();
    if !value.is_empty() && !values.iter().any(|existing| existing == &value) {
        values.push(value);
    }
}

/// 计算标签编辑器提交后的 `tags` / `disabledPropAbilities`。
///
/// 与旧版 `SetWorldTagsDialog.vue` 一致：
/// - `authorTags` / `contentTags` 是逗号分隔文本，分别加 `author_tag_` /
///   `content_` 前缀；
/// - `content_*`、`debug_allowed`、`feature_*` 的已知标签由勾选框决定；
/// - `player_movement` 由 `propMovement` 决定。
///
/// 与旧版不同的两处（均为避免丢数据）：
/// - 旧版会丢掉既不是 `author_tag_`/`content_`/`debug_allowed`/已知 `feature_*`
///   的标签，这里原样保留；
/// - 旧版会重排标签顺序，这里保持稳定顺序（先去重再提交）。
pub(crate) fn plan_world_tags(input: &WorldTagsUpdateInput) -> (Vec<String>, Vec<String>) {
    let mut tags = Vec::new();

    for tag in input.author_tags.split(',') {
        let tag = tag.trim();
        if !tag.is_empty() {
            push_unique(&mut tags, format!("{WORLD_TAG_AUTHOR_PREFIX}{tag}"));
        }
    }

    // 自定义 content_* 标签：旧版从已加载的 world 派生（隐藏字段），这里接受
    // 显式输入并保留 existingTags 里未受勾选框管理的值。
    for tag in input.content_tags.split(',') {
        let tag = tag.trim();
        if tag.is_empty() {
            continue;
        }
        let full_tag = format!("{WORLD_TAG_CONTENT_PREFIX}{tag}");
        if WORLD_MANAGED_CONTENT_TAGS.contains(&full_tag.as_str()) {
            continue;
        }
        push_unique(&mut tags, full_tag);
    }
    for tag in &input.existing_tags {
        let tag = tag.trim();
        let Some(custom) = tag.strip_prefix(WORLD_TAG_CONTENT_PREFIX) else {
            continue;
        };
        if custom.is_empty() || WORLD_MANAGED_CONTENT_TAGS.contains(&tag) {
            continue;
        }
        push_unique(&mut tags, tag);
    }

    // 旧版不会回传的未知标签：保留（避免世界创建者自定义标签被静默删除）。
    for tag in &input.existing_tags {
        let tag = tag.trim();
        if tag.is_empty() || is_managed_world_tag(tag) {
            continue;
        }
        push_unique(&mut tags, tag);
    }

    for (enabled, tag) in [
        (input.content_horror, "content_horror"),
        (input.content_gore, "content_gore"),
        (input.content_violence, "content_violence"),
        (input.content_adult, "content_adult"),
        (input.content_sex, "content_sex"),
        (input.debug_allowed, WORLD_TAG_DEBUG_ALLOWED),
    ] {
        if enabled {
            push_unique(&mut tags, tag);
        }
    }

    for (disabled, tag) in [
        (
            input.avatar_scaling_disabled,
            "feature_avatar_scaling_disabled",
        ),
        (input.focus_view_disabled, "feature_focus_view_disabled"),
        (!input.emoji, "feature_emoji_disabled"),
        (!input.stickers, "feature_stickers_disabled"),
        (!input.pedestals, "feature_pedestals_disabled"),
        (!input.prints, "feature_prints_disabled"),
        (!input.drones, "feature_drones_disabled"),
        (!input.props, "feature_props_disabled"),
        (!input.third_person, "feature_third_person_view_disabled"),
    ] {
        if disabled {
            push_unique(&mut tags, tag);
        }
    }

    let mut disabled_prop_abilities = Vec::new();
    for ability in &input.existing_disabled_prop_abilities {
        let ability = ability.trim();
        if ability.is_empty() || ability == WORLD_PROP_ABILITY_PLAYER_MOVEMENT {
            continue;
        }
        push_unique(&mut disabled_prop_abilities, ability);
    }
    if !input.prop_movement {
        push_unique(
            &mut disabled_prop_abilities,
            WORLD_PROP_ABILITY_PLAYER_MOVEMENT,
        );
    }

    (tags, disabled_prop_abilities)
}

#[cfg(test)]
mod tests;
