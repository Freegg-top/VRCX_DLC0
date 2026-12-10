use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};
use vrcx_0_core::derived_keys;

use crate::accounts::{resolve_acting, ActingAccountClient, ActingRequest};
use crate::scope_gate::ScopeGate;
use serde::Deserialize;
use serde_json::{json, Value};
use vrcx_0_application_core::{Error, Result, RuntimeAuthScope, RuntimeAuthScopeSnapshot};
use vrcx_0_contracts::vrchat_api::VrchatScope;
use vrcx_0_core::OwnerId;

const GATE: ScopeGate = ScopeGate::new("My avatars");

const MY_AVATARS_PAGE_SIZE: i32 = 50;
const MY_AVATARS_MAX_OFFSET: i32 = 5_000;

pub struct MyAvatarsDeps<'a> {
    pub(crate) store: &'a dyn super::MyAvatarsStore,
    pub(crate) remote: &'a dyn super::AvatarRemote,
    pub auth_scope: &'a RuntimeAuthScope,
    pub expected_scope: RuntimeAuthScopeSnapshot,
    /// 动作身份端口（多账号）：`actingUserId` 指定的副账号走隔离客户端。
    pub(crate) acting: Option<&'a dyn ActingAccountClient>,
}

impl<'a> MyAvatarsDeps<'a> {
    pub fn new(
        store: &'a dyn super::MyAvatarsStore,
        remote: &'a dyn super::AvatarRemote,
        auth_scope: &'a RuntimeAuthScope,
        expected_scope: RuntimeAuthScopeSnapshot,
    ) -> Self {
        Self {
            store,
            remote,
            auth_scope,
            expected_scope,
            acting: None,
        }
    }

    /// 装配动作身份端口；缺省不装配时 `actingUserId` 会得到明确错误。
    pub fn with_acting(mut self, acting: &'a dyn ActingAccountClient) -> Self {
        self.acting = Some(acting);
        self
    }

    /// 解析输入里的动作身份（`None` = 主会话，零回归）。
    fn resolve_acting<'b>(
        &'b self,
        acting_user_id: Option<&'b OwnerId>,
    ) -> Result<Option<ActingRequest<'b>>> {
        resolve_acting(
            self.acting,
            acting_user_id,
            &self.expected_scope.current_user_id,
        )
    }
}

#[derive(Clone, Debug, Default, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MyAvatarsInput {
    #[serde(default)]
    pub current_avatar_id: String,
    #[serde(default)]
    pub previous_avatar_swap_time: f64,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub acting_user_id: Option<OwnerId>,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MyAvatarByIdInput {
    pub avatar_id: String,
    /// 动作身份：缺省 = 活跃会话（零回归）；Some(其他账号) = 以该账号隔离客户端执行。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub acting_user_id: Option<OwnerId>,
}

pub async fn get_my_avatars(deps: &MyAvatarsDeps<'_>, input: MyAvatarsInput) -> Result<Vec<Value>> {
    let acting = deps.resolve_acting(input.acting_user_id.as_ref())?;
    let avatars = fetch_my_avatar_pages(deps, None, acting.as_ref()).await?;
    let tags_by_avatar = collect_tags_by_avatar(deps.store)?;
    // 时间统计按真正被查询的账号（聚焦副号时是副号自己的分表行）。
    let owner_user_id = acting
        .map(|acting| acting.owner.as_str().to_string())
        .unwrap_or_else(|| deps.expected_scope.current_user_id.clone());
    let time_spent_by_avatar: HashMap<String, i64> = deps
        .store
        .avatar_time_spent(owner_user_id)?
        .into_iter()
        .map(|row| (row.avatar_id, row.time_spent))
        .collect();

    let current_avatar_id = input.current_avatar_id.trim().to_string();
    let swap_delta = live_swap_delta_ms(input.previous_avatar_swap_time);

    Ok(avatars
        .into_iter()
        .map(|mut avatar| {
            let avatar_id = record_id(&avatar);
            let mut time_spent = time_spent_by_avatar.get(&avatar_id).copied().unwrap_or(0);
            if !current_avatar_id.is_empty() && avatar_id == current_avatar_id {
                time_spent += swap_delta;
            }
            if let Some(object) = avatar.as_object_mut() {
                object.insert(
                    derived_keys::TAGS.into(),
                    Value::Array(tags_by_avatar.get(&avatar_id).cloned().unwrap_or_default()),
                );
                object.insert(derived_keys::TIME_SPENT.into(), json!(time_spent));
            }
            avatar
        })
        .collect())
}

pub async fn get_my_avatar_by_id(
    deps: &MyAvatarsDeps<'_>,
    input: MyAvatarByIdInput,
) -> Result<Option<Value>> {
    let avatar_id = input.avatar_id.trim().to_string();
    if avatar_id.is_empty() {
        return Err(Error::Custom(
            "My avatar lookup requires an avatar id.".into(),
        ));
    }
    let acting = deps.resolve_acting(input.acting_user_id.as_ref())?;
    let matches = fetch_my_avatar_pages(deps, Some(&avatar_id), acting.as_ref()).await?;
    Ok(matches.into_iter().next())
}

/// 拉取 `avatars?user=me` 分页。
///
/// 缺省（`acting = None`）走主会话 [`super::AvatarRemote`] 并校验 auth scope；
/// `Some` 走该账号的隔离客户端（与主会话 scope 变化无关）。
async fn fetch_my_avatar_pages(
    deps: &MyAvatarsDeps<'_>,
    target_avatar_id: Option<&str>,
    acting: Option<&ActingRequest<'_>>,
) -> Result<Vec<Value>> {
    let mut avatars = Vec::new();
    let mut offset = 0;

    while offset <= MY_AVATARS_MAX_OFFSET {
        let page = match acting {
            Some(acting) => fetch_my_avatar_page_as(acting, offset).await?,
            None => {
                GATE.ensure_matches(deps.auth_scope, &deps.expected_scope)?;
                let page = deps
                    .remote
                    .my_avatar_page(&deps.expected_scope.endpoint, MY_AVATARS_PAGE_SIZE, offset)
                    .await?;
                GATE.ensure_matches(deps.auth_scope, &deps.expected_scope)?;
                page
            }
        };
        let page_len = page.len();

        if let Some(target) = target_avatar_id {
            if let Some(found) = page.into_iter().find(|avatar| record_id(avatar) == target) {
                return Ok(vec![found]);
            }
        } else {
            avatars.extend(page);
        }

        if page_len < MY_AVATARS_PAGE_SIZE as usize {
            break;
        }
        offset += MY_AVATARS_PAGE_SIZE;
    }

    Ok(avatars)
}

/// 用隔离客户端拉一页「我的模型」（端点由 `ActingAccountClient` 重写）。
async fn fetch_my_avatar_page_as(acting: &ActingRequest<'_>, offset: i32) -> Result<Vec<Value>> {
    let endpoint = acting.endpoint()?;
    let request = vrcx_0_vrchat_protocol::avatars::avatar_list_by_user_get_input(
        vrcx_0_vrchat_protocol::avatars::AvatarListByUserGetInput {
            endpoint,
            user_id: String::new(),
            user: "me".into(),
            n: MY_AVATARS_PAGE_SIZE,
            offset,
            sort: vrcx_0_vrchat_protocol::query::AvatarListSort::Updated,
            order: vrcx_0_vrchat_protocol::query::QueryOrder::Descending,
            release_status: vrcx_0_vrchat_protocol::query::ReleaseStatusFilter::All,
        },
    )?
    .1;
    let response = acting.send(request, VrchatScope::Vrchat).await?;
    parse_my_avatar_page(response.status, &response.data)
}

fn parse_my_avatar_page(status: i32, data: &str) -> Result<Vec<Value>> {
    let payload =
        serde_json::from_str::<Value>(data).unwrap_or_else(|_| Value::String(data.into()));
    if status >= 400 || payload.get("error").is_some() {
        let detail = payload
            .get("error")
            .and_then(|error| error.get("message"))
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("status {status}"));
        return Err(Error::Custom(format!(
            "My avatars request failed: {detail}"
        )));
    }
    match payload {
        Value::Array(rows) => Ok(rows),
        _ => Ok(Vec::new()),
    }
}

fn collect_tags_by_avatar(
    store: &dyn super::MyAvatarsStore,
) -> Result<HashMap<String, Vec<Value>>> {
    let mut tags_by_avatar: HashMap<String, Vec<Value>> = HashMap::new();
    for row in store.avatar_tags()? {
        let tag = row.tag.trim().to_string();
        if tag.is_empty() {
            continue;
        }
        let color = if row.color.is_string() {
            row.color
        } else {
            Value::Null
        };
        tags_by_avatar
            .entry(row.avatar_id.trim().to_string())
            .or_default()
            .push(json!({ "tag": tag, "color": color }));
    }
    Ok(tags_by_avatar)
}

fn record_id(record: &Value) -> String {
    record
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_string()
}

fn live_swap_delta_ms(previous_avatar_swap_time: f64) -> i64 {
    if !previous_avatar_swap_time.is_finite() || previous_avatar_swap_time <= 0.0 {
        return 0;
    }
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as f64)
        .unwrap_or(0.0);
    let delta = now_ms - previous_avatar_swap_time;
    if delta > 0.0 {
        delta as i64
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use vrcx_0_contracts::vrchat_api::VrchatResponse;
    use vrcx_0_contracts::{AvatarTagOutput, AvatarTimeSpentOutput};
    use vrcx_0_core::OwnerId;

    use super::*;

    struct RecordingMyAvatarsRemote {
        offsets: Mutex<Vec<i32>>,
    }

    impl super::super::AvatarRemote for RecordingMyAvatarsRemote {
        fn moderations<'a>(
            &'a self,
            _endpoint: &'a str,
            _command: &'a str,
            _detail: &'a str,
        ) -> super::super::AvatarRemoteFuture<'a, VrchatResponse> {
            Box::pin(async { unreachable!() })
        }

        fn my_avatar_page<'a>(
            &'a self,
            _endpoint: &'a str,
            _page_size: i32,
            offset: i32,
        ) -> super::super::AvatarRemoteFuture<'a, Vec<Value>> {
            Box::pin(async move {
                self.offsets.lock().unwrap().push(offset);
                Ok(vec![json!({ "id": "avtr_semantic", "name": "Semantic" })])
            })
        }

        fn mutate<'a>(
            &'a self,
            _endpoint: &'a str,
            _command: &'a str,
            _detail: &'a str,
            _mutation: super::super::AvatarRemoteMutation,
        ) -> super::super::AvatarRemoteFuture<'a, VrchatResponse> {
            Box::pin(async { unreachable!() })
        }
    }

    struct RecordingMyAvatarsStore;

    impl super::super::MyAvatarsStore for RecordingMyAvatarsStore {
        fn avatar_tags(&self) -> Result<Vec<AvatarTagOutput>> {
            Ok(vec![AvatarTagOutput {
                avatar_id: "avtr_semantic".into(),
                tag: "favorite".into(),
                color: json!("blue"),
            }])
        }

        fn avatar_time_spent(&self, owner_user_id: String) -> Result<Vec<AvatarTimeSpentOutput>> {
            assert_eq!(owner_user_id, "usr_semantic");
            Ok(vec![AvatarTimeSpentOutput {
                avatar_id: "avtr_semantic".into(),
                time_spent: 42,
            }])
        }
    }

    #[tokio::test]
    async fn my_avatar_orchestration_uses_semantic_remote_pages() {
        let remote = RecordingMyAvatarsRemote {
            offsets: Mutex::new(Vec::new()),
        };
        let auth_scope = RuntimeAuthScope::new();
        let expected_scope = auth_scope.set("usr_semantic", "https://api.example.test/api/1/");
        let avatars = get_my_avatars(
            &MyAvatarsDeps::new(
                &RecordingMyAvatarsStore,
                &remote,
                &auth_scope,
                expected_scope,
            ),
            MyAvatarsInput::default(),
        )
        .await
        .unwrap();

        assert_eq!(remote.offsets.lock().unwrap().as_slice(), [0]);
        assert_eq!(avatars[0][derived_keys::TIME_SPENT], 42);
        assert_eq!(avatars[0][derived_keys::TAGS][0]["tag"], "favorite");
    }

    #[test]
    fn live_swap_delta_ignores_invalid_swap_times() {
        assert_eq!(live_swap_delta_ms(0.0), 0);
        assert_eq!(live_swap_delta_ms(-5.0), 0);
        assert_eq!(live_swap_delta_ms(f64::NAN), 0);
        assert_eq!(live_swap_delta_ms(f64::INFINITY), 0);
    }

    #[test]
    fn live_swap_delta_counts_elapsed_wall_clock() {
        let one_minute_ago = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis() as f64
            - 60_000.0;
        let delta = live_swap_delta_ms(one_minute_ago);
        assert!((60_000..120_000).contains(&delta));
    }

    #[test]
    fn record_id_trims_and_defaults() {
        assert_eq!(record_id(&json!({ "id": " avtr_1 " })), "avtr_1");
        assert_eq!(record_id(&json!({ "id": 7 })), "");
        assert_eq!(record_id(&json!("not-an-object")), "");
    }

    /// 只记录 owner 的时间统计 store：验证动作身份用的是副号自己的分表。
    struct OwnerRecordingStore {
        owners: Mutex<Vec<String>>,
    }

    impl super::super::MyAvatarsStore for OwnerRecordingStore {
        fn avatar_tags(&self) -> Result<Vec<AvatarTagOutput>> {
            Ok(Vec::new())
        }

        fn avatar_time_spent(&self, owner_user_id: String) -> Result<Vec<AvatarTimeSpentOutput>> {
            self.owners.lock().unwrap().push(owner_user_id);
            Ok(Vec::new())
        }
    }

    struct FakeActing {
        calls: Mutex<Vec<(String, String)>>,
    }

    impl crate::accounts::ActingAccountClient for FakeActing {
        fn send<'a>(
            &'a self,
            acting_user_id: &'a OwnerId,
            request: vrcx_0_contracts::vrchat_api::VrchatRequest,
            _scope: vrcx_0_contracts::vrchat_api::VrchatScope,
        ) -> crate::accounts::ActingAccountFuture<'a> {
            self.calls.lock().unwrap().push((
                acting_user_id.as_str().to_string(),
                request.path.unwrap_or_default(),
            ));
            Box::pin(async {
                Ok(VrchatResponse {
                    status: 200,
                    data: json!([{ "id": "avtr_other", "name": "Other" }]).to_string(),
                })
            })
        }

        fn endpoint(&self, _acting_user_id: &OwnerId) -> Result<String> {
            Ok("https://api.example.test/api/1".into())
        }
    }

    #[tokio::test]
    async fn my_avatars_with_acting_identity_uses_the_isolated_client_and_owner_rows() {
        let remote = RecordingMyAvatarsRemote {
            offsets: Mutex::new(Vec::new()),
        };
        let store = OwnerRecordingStore {
            owners: Mutex::new(Vec::new()),
        };
        let acting = FakeActing {
            calls: Mutex::new(Vec::new()),
        };
        let auth_scope = RuntimeAuthScope::new();
        let expected_scope = auth_scope.set("usr_semantic", "https://api.example.test/api/1/");
        let avatars = get_my_avatars(
            &MyAvatarsDeps::new(&store, &remote, &auth_scope, expected_scope).with_acting(&acting),
            MyAvatarsInput {
                acting_user_id: Some(OwnerId::new("usr_other")),
                ..MyAvatarsInput::default()
            },
        )
        .await
        .unwrap();

        // 主会话端口完全没有被使用，请求与 owner 分表都是副号的。
        assert!(remote.offsets.lock().unwrap().is_empty());
        let calls = acting.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].0, "usr_other");
        assert!(calls[0].1.contains("avatars"));
        assert_eq!(store.owners.lock().unwrap().as_slice(), ["usr_other"]);
        assert_eq!(avatars[0]["id"], "avtr_other");
    }
}
