//! 示例账号（演示账号）的内置 HTTP 响应。
//!
//! 示例账号不登录 VRChat，也不向 VRChat 的服务器发出任何请求；所有只读接口
//! 都由本模块直接返回虚构数据，写操作一律返回 403。

use std::collections::HashMap;

use serde_json::{json, Value};
use vrcx_0_contracts::vrchat_api::{vrchat_response, VrchatRequest, VrchatResponse};
use vrcx_0_core::demo_account::{
    demo_current_user_json, demo_friend_group_indices, demo_friend_index, demo_friend_json,
    DEMO_ACCOUNT_BIO, DEMO_ACCOUNT_USER_ID, DEMO_AUTHOR_DISPLAY_NAME, DEMO_AUTHOR_USERNAME,
    DEMO_AUTHOR_USER_ID, DEMO_AVATARS, DEMO_FRIENDS, DEMO_GROUPS, DEMO_STRANGER_DISPLAY_NAME,
    DEMO_STRANGER_USERNAME, DEMO_STRANGER_USER_ID, DEMO_WATCHED_USERS, DEMO_WORLDS,
};

const FORBIDDEN_MESSAGE: &str = "示例账号不支持这个操作";

/// 示例账号的任意写操作统一返回 403。
pub fn demo_forbidden_response() -> VrchatResponse {
    vrchat_response(
        403,
        serde_json::to_string(&json!({
            "error": {
                "message": FORBIDDEN_MESSAGE,
                "status_code": 403
            }
        }))
        .unwrap_or_else(|_| {
            "{\"error\":{\"message\":\"示例账号不支持这个操作\",\"status_code\":403}}".into()
        }),
    )
}

/// 根据请求的方法与路径生成示例账号的内置响应。
pub fn demo_api_response(input: &VrchatRequest) -> VrchatResponse {
    let method = input
        .method
        .as_deref()
        .unwrap_or("GET")
        .trim()
        .to_ascii_uppercase();
    if method != "GET" {
        return demo_forbidden_response();
    }
    let path = normalize_path(input.path.as_deref().unwrap_or_default());
    let query = input.query_params.clone().unwrap_or_default();
    let body = demo_get_json(&path, &query);
    if body.is_none() {
        tracing::debug!(
            path = %path,
            method = %method,
            "demo account returned a fallback response for an unseeded read path"
        );
    }
    let body = body.unwrap_or_else(|| fallback_body(&path));
    match serde_json::to_string(&body) {
        Ok(data) => vrchat_response(200, data),
        Err(error) => {
            tracing::warn!(path = %path, error = %error, "demo response serialization failed");
            vrchat_response(200, "{}".into())
        }
    }
}

fn normalize_path(raw: &str) -> String {
    let decoded = decode_percent(raw.trim());
    let trimmed = decoded.trim_matches('/');
    trimmed
        .strip_prefix("api/1/")
        .unwrap_or(trimmed)
        .trim_matches('/')
        .to_string()
}

fn decode_percent(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%' && index + 2 < bytes.len() {
            if let (Some(high), Some(low)) =
                (hex_value(bytes[index + 1]), hex_value(bytes[index + 2]))
            {
                out.push((high << 4) | low);
                index += 3;
                continue;
            }
        }
        out.push(bytes[index]);
        index += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

fn demo_get_json(path: &str, query: &HashMap<String, Value>) -> Option<Value> {
    let segments: Vec<&str> = path
        .split('/')
        .filter(|segment| !segment.is_empty())
        .collect();
    match segments.as_slice() {
        ["config"] => Some(demo_config_json()),
        ["auth"] => Some(json!({ "ok": true, "token": "demo-token" })),
        ["auth", "user"] => Some(demo_current_user_json()),
        ["auth", "user", "friends"] => Some(demo_friends_json(query)),
        ["auth", "user", "favoritelimits"] => Some(json!({
            "maxFavoriteGroups": {
                "avatar": 6,
                "friend": 3,
                "vrcPlusWorld": 4,
                "world": 4
            },
            "maxFavoritesPerGroup": {
                "avatar": 50,
                "friend": 150,
                "vrcPlusWorld": 100,
                "world": 100
            }
        })),
        ["auth", "user", "notifications"] => Some(Value::Array(Vec::new())),
        ["auth", "user", "friendrequests"] => Some(Value::Array(Vec::new())),
        ["auth", "user", "avatarmoderations"] => Some(Value::Array(Vec::new())),
        ["auth", "user", "playermoderations"] => Some(Value::Array(Vec::new())),
        ["auth", "user", "accountStanding"] => {
            Some(json!({ "accountStanding": "Good", "accountStandingReason": "" }))
        }
        ["notifications"] => Some(Value::Array(Vec::new())),
        ["favorites"] | ["favorite", "groups"] => Some(Value::Array(Vec::new())),
        ["visits"] => Some(json!({ "visits": [] })),
        ["users", user_id] => Some(demo_user_by_id(user_id).unwrap_or_else(|| json!({}))),
        ["users", user_id, "profile"] => Some(demo_profile_json(user_id)),
        ["user", user_id, "profile"] => Some(demo_profile_json(user_id)),
        ["profile", user_id] => Some(demo_profile_json(user_id)),
        ["users", user_id, "groups"] => Some(demo_user_groups_json(user_id)),
        ["users", _user_id, "groups", "represented"] => Some(Value::Null),
        ["users", _user_id, "mutuals"] => Some(json!({ "mutualFriends": [] })),
        ["users", _user_id, "mutuals", "friends"] => Some(Value::Array(Vec::new())),
        ["users", _user_id, "instances", "groups"] => Some(json!({ "instances": [] })),
        ["worlds", world_id] => Some(demo_world_by_id(world_id).unwrap_or_else(|| json!({}))),
        ["avatars", avatar_id] => Some(demo_avatar_by_id(avatar_id).unwrap_or_else(|| json!({}))),
        ["groups", group_id] => Some(demo_group_by_id(group_id).unwrap_or_else(|| json!({}))),
        ["groups", _group_id, suffix] if is_empty_collection_suffix(suffix) => {
            Some(Value::Array(Vec::new()))
        }
        _ => None,
    }
}

fn demo_config_json() -> Value {
    json!({
        "clientApiKey": "demo",
        "apiKey": "demo",
        "sdkUnityVersion": "2022.3.22f1",
        "unityVersion": "2022.3.22f1",
        "websocket": "wss://pipeline.vrchat.cloud",
        "discoverable": true,
        "minimumUnityVersionForUploads": "2019.4.31f1",
        "buildSettings": {
            "standalonewindows": "standalonewindows",
            "android": "android"
        }
    })
}

fn query_bool(query: &HashMap<String, Value>, key: &str) -> Option<bool> {
    match query.get(key)? {
        Value::Bool(value) => Some(*value),
        Value::String(value) => match value.trim().to_ascii_lowercase().as_str() {
            "true" | "1" => Some(true),
            "false" | "0" => Some(false),
            _ => None,
        },
        Value::Number(value) => value.as_i64().map(|value| value != 0),
        _ => None,
    }
}

fn query_i64(query: &HashMap<String, Value>, key: &str) -> Option<i64> {
    match query.get(key)? {
        Value::Number(value) => value.as_i64(),
        Value::String(value) => value.trim().parse::<i64>().ok(),
        Value::Bool(value) => Some(i64::from(*value)),
        _ => None,
    }
}

fn demo_friends_json(query: &HashMap<String, Value>) -> Value {
    let offline = query_bool(query, "offline").unwrap_or(false);
    let mut rows: Vec<Value> = DEMO_FRIENDS
        .iter()
        .enumerate()
        .filter(|(_, friend)| friend.online != offline)
        .map(|(index, _)| demo_friend_json(index))
        .collect();
    let offset = query_i64(query, "offset").unwrap_or(0).max(0) as usize;
    if offset >= rows.len() {
        return Value::Array(Vec::new());
    }
    let page_size = query_i64(query, "n").unwrap_or(rows.len() as i64);
    if page_size <= 0 {
        return Value::Array(Vec::new());
    }
    let page_size = page_size as usize;
    rows = rows.split_off(offset);
    rows.truncate(page_size);
    Value::Array(rows)
}

fn demo_user_by_id(user_id: &str) -> Option<Value> {
    let user_id = user_id.trim();
    if user_id == DEMO_ACCOUNT_USER_ID {
        return Some(demo_current_user_json());
    }
    if let Some(index) = demo_friend_index(user_id) {
        return Some(demo_friend_json(index));
    }
    if user_id == DEMO_AUTHOR_USER_ID {
        return Some(demo_simple_user_json(
            DEMO_AUTHOR_USER_ID,
            DEMO_AUTHOR_DISPLAY_NAME,
            DEMO_AUTHOR_USERNAME,
            "Trusted User",
            "示例世界与示例模型的创作者。",
            false,
        ));
    }
    if user_id == DEMO_STRANGER_USER_ID {
        return Some(demo_simple_user_json(
            DEMO_STRANGER_USER_ID,
            DEMO_STRANGER_DISPLAY_NAME,
            DEMO_STRANGER_USERNAME,
            "New User",
            "路过示例账号的访客。",
            false,
        ));
    }
    DEMO_WATCHED_USERS
        .iter()
        .find(|watched| watched.user_id == user_id)
        .map(|watched| {
            demo_simple_user_json(
                watched.user_id,
                watched.display_name,
                watched.username,
                "Visitor",
                "被示例账号关注的玩家。",
                false,
            )
        })
}

fn demo_simple_user_json(
    user_id: &str,
    display_name: &str,
    username: &str,
    trust_level: &str,
    status_description: &str,
    is_friend: bool,
) -> Value {
    json!({
        "id": user_id,
        "displayName": display_name,
        "username": username,
        "userIcon": "",
        "profilePicOverride": "",
        "currentAvatarImageUrl": "",
        "currentAvatarThumbnailImageUrl": "",
        "location": "offline",
        "status": "offline",
        "statusDescription": status_description,
        "state": "offline",
        "tags": [],
        "developerType": "none",
        "platform": "offline",
        "last_platform": "web",
        "trustLevel": trust_level,
        "$trustLevel": trust_level,
        "date_joined": "2025-01-01T00:00:00.000Z",
        "last_login": "2025-01-02T00:00:00.000Z",
        "last_activity": "2025-01-02T00:00:00.000Z",
        "bio": status_description,
        "bioLinks": [],
        "isFriend": is_friend
    })
}

fn demo_profile_json(user_id: &str) -> Value {
    match demo_user_by_id(user_id) {
        Some(mut user) => {
            if user.get("bio").is_none() {
                if let Some(object) = user.as_object_mut() {
                    object.insert("bio".into(), Value::String(DEMO_ACCOUNT_BIO.into()));
                    object.insert("bioLinks".into(), Value::Array(Vec::new()));
                }
            }
            user
        }
        None => json!({}),
    }
}

fn demo_group_membership_json(index: usize) -> Value {
    let Some(group) = DEMO_GROUPS.get(index) else {
        return json!({});
    };
    json!({
        "id": format!("gmem_demo_{:02}", index + 1),
        "groupId": group.id,
        "name": group.name,
        "description": group.description,
        "memberCount": group.member_count,
        "ownerId": group.owner_id,
        "ownerDisplayName": group.owner_name,
        "privacy": "public",
        "membershipStatus": "member",
        "isRepresenting": false,
        "bannerUrl": "",
        "iconUrl": "",
        "shortCode": format!("demo{}", index + 1),
        "discriminator": "0001",
        "isSubscribedToAnnouncements": true,
        "lastPostReadAt": null,
        "createdAt": "2025-01-01T00:00:00.000Z",
        "lastPostCreatedAt": null
    })
}

fn demo_user_groups_json(user_id: &str) -> Value {
    let user_id = user_id.trim();
    let indices: Vec<usize> = if user_id == DEMO_ACCOUNT_USER_ID || user_id == DEMO_AUTHOR_USER_ID {
        (0..DEMO_GROUPS.len()).collect()
    } else if let Some(index) = demo_friend_index(user_id) {
        demo_friend_group_indices(index).to_vec()
    } else if DEMO_WATCHED_USERS
        .iter()
        .any(|watched| watched.user_id == user_id)
    {
        vec![0]
    } else {
        Vec::new()
    };
    Value::Array(
        indices
            .into_iter()
            .map(demo_group_membership_json)
            .collect(),
    )
}

fn demo_world_by_id(world_id: &str) -> Option<Value> {
    let world = DEMO_WORLDS.iter().find(|world| world.id == world_id)?;
    Some(json!({
        "id": world.id,
        "name": world.name,
        "description": world.description,
        "authorId": world.author_id,
        "authorName": world.author_name,
        "capacity": world.capacity,
        "recommendedCapacity": world.capacity,
        "tags": world.tags,
        "releaseStatus": "public",
        "imageUrl": "",
        "thumbnailImageUrl": "",
        "version": 1,
        "platforms": ["standalonewindows", "android"],
        "created_at": "2025-01-01T00:00:00.000Z",
        "updated_at": "2025-01-02T00:00:00.000Z"
    }))
}

fn demo_avatar_by_id(avatar_id: &str) -> Option<Value> {
    let avatar = DEMO_AVATARS.iter().find(|avatar| avatar.id == avatar_id)?;
    Some(json!({
        "id": avatar.id,
        "name": avatar.name,
        "description": avatar.description,
        "authorId": avatar.author_id,
        "authorName": avatar.author_name,
        "tags": avatar.tags,
        "releaseStatus": "public",
        "imageUrl": "",
        "thumbnailImageUrl": "",
        "version": 1,
        "created_at": "2025-01-01T00:00:00.000Z",
        "updated_at": "2025-01-02T00:00:00.000Z"
    }))
}

fn demo_group_by_id(group_id: &str) -> Option<Value> {
    let group = DEMO_GROUPS.iter().find(|group| group.id == group_id)?;
    Some(json!({
        "id": group.id,
        "name": group.name,
        "displayName": group.name,
        "description": group.description,
        "memberCount": group.member_count,
        "onlineMemberCount": 0,
        "ownerId": group.owner_id,
        "ownerDisplayName": group.owner_name,
        "privacy": "public",
        "membershipStatus": "member",
        "bannerUrl": "",
        "iconUrl": "",
        "shortCode": "demo",
        "discriminator": "0001",
        "languages": [],
        "links": [],
        "tags": [],
        "rules": "",
        "createdAt": "2025-01-01T00:00:00.000Z",
        "updatedAt": "2025-01-02T00:00:00.000Z"
    }))
}

fn is_empty_collection_suffix(suffix: &str) -> bool {
    matches!(
        suffix,
        "members"
            | "members/search"
            | "bans"
            | "invites"
            | "requests"
            | "posts"
            | "galleries"
            | "instances"
            | "roles"
            | "permissions"
            | "auditLogTypes"
    )
}

fn fallback_body(path: &str) -> Value {
    let last = path.rsplit('/').next().unwrap_or_default();
    let looks_like_collection = matches!(
        last,
        "friends"
            | "notifications"
            | "friendrequests"
            | "favorites"
            | "groups"
            | "members"
            | "instances"
            | "prints"
            | "prints/user"
            | "files"
            | "visits"
            | "avatars"
            | "worlds"
            | "licensed"
            | "inventory"
            | "purchases"
            | "transactions"
            | "requests"
            | "invites"
            | "bans"
            | "posts"
            | "galleries"
            | "roles"
    ) || path.ends_with("/favorites")
        || path.ends_with("/friends")
        || path.ends_with("/notifications")
        || path.ends_with("/groups")
        || path.ends_with("/members")
        || path.ends_with("/instances")
        || path.ends_with("/prints")
        || path.starts_with("prints/user/");
    if looks_like_collection {
        Value::Array(Vec::new())
    } else {
        json!({})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vrcx_0_contracts::vrchat_api::VrchatRequestBody;
    use vrcx_0_core::demo_account::{DEMO_ACCOUNT_DISPLAY_NAME, DEMO_ACCOUNT_USERNAME};

    fn get_request(path: &str, query: HashMap<String, Value>) -> VrchatRequest {
        VrchatRequest {
            path: Some(path.into()),
            method: Some("GET".into()),
            query_params: Some(query),
            ..Default::default()
        }
    }

    fn response_json(response: VrchatResponse) -> Value {
        serde_json::from_str(&response.data).expect("demo response is JSON")
    }

    #[test]
    fn config_and_current_user_are_built_in() {
        assert_eq!(
            response_json(demo_api_response(&get_request("config", HashMap::new())))
                .get("sdkUnityVersion")
                .and_then(Value::as_str),
            Some("2022.3.22f1")
        );

        let response = demo_api_response(&get_request("auth/user", HashMap::new()));
        assert_eq!(response.status, 200);
        let json = response_json(response);
        assert_eq!(json["id"], DEMO_ACCOUNT_USER_ID);
        assert_eq!(json["displayName"], DEMO_ACCOUNT_DISPLAY_NAME);
        assert_eq!(json["username"], DEMO_ACCOUNT_USERNAME);
        assert_eq!(json["friends"].as_array().map(Vec::len), Some(12));
        assert_eq!(json["onlineFriends"].as_array().map(Vec::len), Some(5));
        assert_eq!(json["offlineFriends"].as_array().map(Vec::len), Some(7));
    }

    #[test]
    fn friend_lists_split_online_offline_and_paginate() {
        let online = response_json(demo_api_response(&get_request(
            "auth/user/friends",
            HashMap::from([("offline".into(), json!(false))]),
        )));
        let online_rows = online.as_array().expect("online friend array");
        assert_eq!(online_rows.len(), 5);
        assert!(online_rows.iter().all(|row| row["location"]
            .as_str()
            .is_some_and(|location| location.starts_with("wrld_demo_world_"))));

        let offline = response_json(demo_api_response(&get_request(
            "auth/user/friends",
            HashMap::from([("offline".into(), json!(true))]),
        )));
        let offline_rows = offline.as_array().expect("offline friend array");
        assert_eq!(offline_rows.len(), 7);
        assert!(offline_rows
            .iter()
            .all(|row| row["location"].as_str() == Some("offline")));

        let page = response_json(demo_api_response(&get_request(
            "auth/user/friends",
            HashMap::from([
                ("offline".into(), json!(true)),
                ("n".into(), json!(3)),
                ("offset".into(), json!(2)),
            ]),
        )));
        let page_rows = page.as_array().expect("paged array");
        assert_eq!(page_rows.len(), 3);
        assert_eq!(page_rows[0]["id"], "usr_demo_friend_08");

        let empty = response_json(demo_api_response(&get_request(
            "auth/user/friends",
            HashMap::from([
                ("offline".into(), json!(false)),
                ("n".into(), json!(50)),
                ("offset".into(), json!(5)),
            ]),
        )));
        assert_eq!(empty, json!([]));
    }

    #[test]
    fn user_profile_group_world_and_avatar_reads_are_available() {
        let friend = response_json(demo_api_response(&get_request(
            "users/usr_demo_friend_01",
            HashMap::new(),
        )));
        assert_eq!(friend["displayName"], "示例好友 · 青叶");
        assert_eq!(friend["trustLevel"], "Trusted User");

        let profile = response_json(demo_api_response(&get_request(
            "profile/usr_demo_friend_02",
            HashMap::new(),
        )));
        assert_eq!(profile["id"], "usr_demo_friend_02");
        assert_eq!(profile["bio"], "常在图书馆出没。");

        let encoded_profile = response_json(demo_api_response(&get_request(
            "user/usr%5Fdemo%5Ffriend%5F03/profile",
            HashMap::new(),
        )));
        assert_eq!(encoded_profile["id"], "usr_demo_friend_03");

        let groups = response_json(demo_api_response(&get_request(
            "users/usr_demo_friend_02/groups",
            HashMap::new(),
        )));
        let group_rows = groups.as_array().expect("group array");
        assert_eq!(group_rows.len(), 2);
        assert_eq!(group_rows[0]["groupId"], "grp_demo_group_02");

        let world = response_json(demo_api_response(&get_request(
            "worlds/wrld_demo_world_01",
            HashMap::new(),
        )));
        assert_eq!(world["name"], "示例世界 · 海边小镇");
        assert_eq!(world["capacity"], 16);

        let avatar = response_json(demo_api_response(&get_request(
            "avatars/avtr_demo_avatar_01",
            HashMap::new(),
        )));
        assert_eq!(avatar["name"], "示例模型 · 星野");

        let unknown = demo_api_response(&get_request("unknown/path", HashMap::new()));
        assert_eq!(unknown.status, 200);
        assert_eq!(response_json(unknown), json!({}));
    }

    #[test]
    fn write_requests_are_rejected_with_403() {
        for method in ["POST", "PUT", "DELETE", "PATCH"] {
            let response = demo_api_response(&VrchatRequest {
                path: Some("auth/user/friends/usr_demo_friend_01".into()),
                method: Some(method.into()),
                body: VrchatRequestBody::Json(json!({})),
                ..Default::default()
            });
            assert_eq!(response.status, 403, "{method}");
            let json = response_json(response);
            assert_eq!(json["error"]["message"], FORBIDDEN_MESSAGE);
            assert_eq!(json["error"]["status_code"], 403);
        }
    }

    #[test]
    fn empty_record_lists_return_empty_arrays() {
        for path in [
            "auth/user/notifications",
            "auth/user/friendrequests",
            "auth/user/avatarmoderations",
            "auth/user/playermoderations",
            "notifications",
            "favorites",
            "favorite/groups",
        ] {
            let response = demo_api_response(&get_request(path, HashMap::new()));
            assert_eq!(response.status, 200, "{path}");
            assert_eq!(response_json(response), json!([]), "{path}");
        }
        let instances = demo_api_response(&get_request(
            "users/usr_demo_friend_01/instances/groups",
            HashMap::new(),
        ));
        assert_eq!(instances.status, 200);
        assert_eq!(response_json(instances), json!({ "instances": [] }));
    }
}
