//! 示例账号（演示账号）的固定身份与虚构数据定义。
//!
//! 示例账号不登录 VRChat，也不会向 VRChat 的服务器发出请求；所有展示数据都由
//! 本模块中的虚构常量派生（`crates/outbound-adapters` 的内置响应与
//! `crates/persistence` 的示例数据种子共用同一份定义）。

use serde_json::{json, Value};

pub const DEMO_ACCOUNT_USER_ID: &str = "usr_demo_0001";
pub const DEMO_ACCOUNT_DISPLAY_NAME: &str = "示例用户 · 星野";
pub const DEMO_ACCOUNT_USERNAME: &str = "demo_user";
pub const DEMO_ACCOUNT_STATUS_DESCRIPTION: &str = "示例账号 · 所有内容均为虚构。";
pub const DEMO_ACCOUNT_BIO: &str = "这是示例账号，用来展示离线状态下的界面。";

pub const DEMO_AUTHOR_USER_ID: &str = "usr_demo_author_01";
pub const DEMO_AUTHOR_DISPLAY_NAME: &str = "示例创作者 · 星轨";
pub const DEMO_AUTHOR_USERNAME: &str = "demo_author_01";

pub const DEMO_STRANGER_USER_ID: &str = "usr_demo_stranger_01";
pub const DEMO_STRANGER_DISPLAY_NAME: &str = "示例访客 · 海鸥";
pub const DEMO_STRANGER_USERNAME: &str = "demo_stranger_01";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DemoFriend {
    pub user_id: &'static str,
    pub display_name: &'static str,
    pub username: &'static str,
    pub trust_level: &'static str,
    pub tags: &'static [&'static str],
    pub status: &'static str,
    pub status_description: &'static str,
    pub bio: &'static str,
    pub online: bool,
    pub world_index: usize,
    pub instance_id: &'static str,
}

const TRUSTED_TAGS: &[&str] = &[
    "system_trust_veteran",
    "system_trust_trusted",
    "system_trust_known",
    "system_trust_basic",
];
const KNOWN_TAGS: &[&str] = &[
    "system_trust_trusted",
    "system_trust_known",
    "system_trust_basic",
];
const USER_TAGS: &[&str] = &["system_trust_known", "system_trust_basic"];
const NEW_USER_TAGS: &[&str] = &["system_trust_basic"];
const VISITOR_TAGS: &[&str] = &[];

pub const DEMO_FRIENDS: [DemoFriend; 12] = [
    DemoFriend {
        user_id: "usr_demo_friend_01",
        display_name: "示例好友 · 青叶",
        username: "demo_friend_01",
        trust_level: "Trusted User",
        tags: TRUSTED_TAGS,
        status: "active",
        status_description: "今晚也想去看海。",
        bio: "喜欢海边和岩洞探险。",
        online: true,
        world_index: 0,
        instance_id: "12001",
    },
    DemoFriend {
        user_id: "usr_demo_friend_02",
        display_name: "示例好友 · 时雨",
        username: "demo_friend_02",
        trust_level: "Known User",
        tags: KNOWN_TAGS,
        status: "join me",
        status_description: "在图书馆等你。",
        bio: "常在图书馆出没。",
        online: true,
        world_index: 4,
        instance_id: "12002",
    },
    DemoFriend {
        user_id: "usr_demo_friend_03",
        display_name: "示例好友 · 澪",
        username: "demo_friend_03",
        trust_level: "Veteran User",
        tags: TRUSTED_TAGS,
        status: "busy",
        status_description: "正在整理照片。",
        bio: "摄影爱好者。",
        online: true,
        world_index: 1,
        instance_id: "12003",
    },
    DemoFriend {
        user_id: "usr_demo_friend_04",
        display_name: "示例好友 · 千夏",
        username: "demo_friend_04",
        trust_level: "User",
        tags: USER_TAGS,
        status: "active",
        status_description: "咖啡馆的新菜单不错。",
        bio: "咖啡与闲聊。",
        online: true,
        world_index: 2,
        instance_id: "12004",
    },
    DemoFriend {
        user_id: "usr_demo_friend_05",
        display_name: "示例好友 · 结衣",
        username: "demo_friend_05",
        trust_level: "New User",
        tags: NEW_USER_TAGS,
        status: "join me",
        status_description: "在露台看星星。",
        bio: "正在学习日语和做世界。",
        online: true,
        world_index: 3,
        instance_id: "12005",
    },
    DemoFriend {
        user_id: "usr_demo_friend_06",
        display_name: "示例好友 · 葵",
        username: "demo_friend_06",
        trust_level: "Visitor",
        tags: VISITOR_TAGS,
        status: "active",
        status_description: "新手，请多关照。",
        bio: "刚来到 VRChat 的新人。",
        online: false,
        world_index: 0,
        instance_id: "12345",
    },
    DemoFriend {
        user_id: "usr_demo_friend_07",
        display_name: "示例好友 · 凑",
        username: "demo_friend_07",
        trust_level: "Trusted User",
        tags: TRUSTED_TAGS,
        status: "active",
        status_description: "下次一起去听现场吧。",
        bio: "音乐现场常客。",
        online: false,
        world_index: 5,
        instance_id: "12345",
    },
    DemoFriend {
        user_id: "usr_demo_friend_08",
        display_name: "示例好友 · 铃",
        username: "demo_friend_08",
        trust_level: "Known User",
        tags: KNOWN_TAGS,
        status: "active",
        status_description: "周末电影会照常。",
        bio: "周末电影会组织者。",
        online: false,
        world_index: 2,
        instance_id: "12345",
    },
    DemoFriend {
        user_id: "usr_demo_friend_09",
        display_name: "示例好友 · 遥",
        username: "demo_friend_09",
        trust_level: "Veteran User",
        tags: TRUSTED_TAGS,
        status: "active",
        status_description: "海风很舒服。",
        bio: "海风与日落。",
        online: false,
        world_index: 0,
        instance_id: "12345",
    },
    DemoFriend {
        user_id: "usr_demo_friend_10",
        display_name: "示例好友 · 真昼",
        username: "demo_friend_10",
        trust_level: "User",
        tags: USER_TAGS,
        status: "active",
        status_description: "慢慢来，比较快。",
        bio: "慢慢悠悠地逛世界。",
        online: false,
        world_index: 3,
        instance_id: "12345",
    },
    DemoFriend {
        user_id: "usr_demo_friend_11",
        display_name: "示例好友 · 灯",
        username: "demo_friend_11",
        trust_level: "New User",
        tags: NEW_USER_TAGS,
        status: "active",
        status_description: "正在学习做世界。",
        bio: "正在学习做世界。",
        online: false,
        world_index: 1,
        instance_id: "12345",
    },
    DemoFriend {
        user_id: "usr_demo_friend_12",
        display_name: "示例好友 · 穗波",
        username: "demo_friend_12",
        trust_level: "Visitor",
        tags: VISITOR_TAGS,
        status: "active",
        status_description: "路过一下。",
        bio: "偶尔上线看看。",
        online: false,
        world_index: 5,
        instance_id: "12345",
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DemoWorld {
    pub id: &'static str,
    pub name: &'static str,
    pub author_id: &'static str,
    pub author_name: &'static str,
    pub description: &'static str,
    pub tags: &'static [&'static str],
    pub capacity: i32,
}

pub const DEMO_WORLDS: [DemoWorld; 6] = [
    DemoWorld {
        id: "wrld_demo_world_01",
        name: "示例世界 · 海边小镇",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "沿着海岸线散步的小镇，傍晚能看到很漂亮的晚霞。",
        tags: &["海边", "小镇", "休闲"],
        capacity: 16,
    },
    DemoWorld {
        id: "wrld_demo_world_02",
        name: "示例世界 · 樱花神社",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "樱花树下的安静神社，适合一个人发呆。",
        tags: &["樱花", "神社", "和风"],
        capacity: 24,
    },
    DemoWorld {
        id: "wrld_demo_world_03",
        name: "示例世界 · 安静咖啡馆",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "有热咖啡和轻音乐的小店。",
        tags: &["咖啡", "安静", "聊天"],
        capacity: 12,
    },
    DemoWorld {
        id: "wrld_demo_world_04",
        name: "示例世界 · 星空露台",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "躺在露台上看星星，偶尔会有流星。",
        tags: &["星空", "露台", "夜景"],
        capacity: 20,
    },
    DemoWorld {
        id: "wrld_demo_world_05",
        name: "示例世界 · 图书馆",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "一整面墙的书架，还有靠窗的阅读位。",
        tags: &["图书馆", "安静", "读书"],
        capacity: 16,
    },
    DemoWorld {
        id: "wrld_demo_world_06",
        name: "示例世界 · 音乐现场",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "小小的 Live 舞台，周末晚上有演出。",
        tags: &["音乐", "现场", "演出"],
        capacity: 32,
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DemoAvatar {
    pub id: &'static str,
    pub name: &'static str,
    pub author_id: &'static str,
    pub author_name: &'static str,
    pub description: &'static str,
    pub tags: &'static [&'static str],
}

pub const DEMO_AVATARS: [DemoAvatar; 6] = [
    DemoAvatar {
        id: "avtr_demo_avatar_01",
        name: "示例模型 · 星野",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "以夜空为主题的原创模型。",
        tags: &["原创", "幻想"],
    },
    DemoAvatar {
        id: "avtr_demo_avatar_02",
        name: "示例模型 · 白鹭",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "安静的和风白鹭造型。",
        tags: &["和风", "鸟类"],
    },
    DemoAvatar {
        id: "avtr_demo_avatar_03",
        name: "示例模型 · 夜行",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "适合夜间散步的旅行装。",
        tags: &["夜色", "旅行"],
    },
    DemoAvatar {
        id: "avtr_demo_avatar_04",
        name: "示例模型 · 麦穗",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "温暖田园风的小人。",
        tags: &["田园", "温暖"],
    },
    DemoAvatar {
        id: "avtr_demo_avatar_05",
        name: "示例模型 · 雨音",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "雨天里安静的听雨人。",
        tags: &["雨", "安静"],
    },
    DemoAvatar {
        id: "avtr_demo_avatar_06",
        name: "示例模型 · 南风",
        author_id: DEMO_AUTHOR_USER_ID,
        author_name: DEMO_AUTHOR_DISPLAY_NAME,
        description: "轻快的夏日海风造型。",
        tags: &["夏日", "轻快"],
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DemoGroup {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub member_count: i32,
    pub owner_id: &'static str,
    pub owner_name: &'static str,
}

pub const DEMO_GROUPS: [DemoGroup; 3] = [
    DemoGroup {
        id: "grp_demo_group_01",
        name: "示例群组 · 海边小镇后援会",
        description: "喜欢海边小镇的居民们的小小聚集地。",
        member_count: 128,
        owner_id: DEMO_AUTHOR_USER_ID,
        owner_name: DEMO_AUTHOR_DISPLAY_NAME,
    },
    DemoGroup {
        id: "grp_demo_group_02",
        name: "示例群组 · 夜猫子俱乐部",
        description: "深夜也有人在线的安静俱乐部。",
        member_count: 64,
        owner_id: DEMO_AUTHOR_USER_ID,
        owner_name: DEMO_AUTHOR_DISPLAY_NAME,
    },
    DemoGroup {
        id: "grp_demo_group_03",
        name: "示例群组 · 周末电影会",
        description: "每周六晚上一起看电影。",
        member_count: 96,
        owner_id: DEMO_AUTHOR_USER_ID,
        owner_name: DEMO_AUTHOR_DISPLAY_NAME,
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DemoWatchedUser {
    pub user_id: &'static str,
    pub display_name: &'static str,
    pub username: &'static str,
}

pub const DEMO_WATCHED_USERS: [DemoWatchedUser; 3] = [
    DemoWatchedUser {
        user_id: "usr_demo_watched_01",
        display_name: "示例关注的玩家 · 海风",
        username: "demo_watched_01",
    },
    DemoWatchedUser {
        user_id: "usr_demo_watched_02",
        display_name: "示例关注的玩家 · 灯塔",
        username: "demo_watched_02",
    },
    DemoWatchedUser {
        user_id: "usr_demo_watched_03",
        display_name: "示例关注的玩家 · 云朵",
        username: "demo_watched_03",
    },
];

/// 构建期开关：只有内部测试构建（`VRCX_DEMO_ACCOUNT=1`）才启用示例账号。
///
/// 官方构建不设置该环境变量，示例账号入口（命令与自动登录快捷分支）整体关闭。
pub fn demo_account_build_enabled() -> bool {
    demo_account_flag_enabled(option_env!("VRCX_DEMO_ACCOUNT"))
}

fn demo_account_flag_enabled(raw: Option<&str>) -> bool {
    raw == Some("1")
}

/// 判断 user id 是否指向示例账号。
pub fn is_demo_account(user_id: &str) -> bool {
    user_id.trim() == DEMO_ACCOUNT_USER_ID
}

/// 示例好友在群组中的成员关系（返回 [`DEMO_GROUPS`] 的下标）。
pub fn demo_friend_group_indices(friend_index: usize) -> &'static [usize] {
    match friend_index % 4 {
        0 => &[0],
        1 => &[1, 2],
        2 => &[0, 2],
        _ => &[1],
    }
}

/// 示例好友的展示状态（离线好友统一显示 `offline`）。
pub fn demo_friend_status(friend: &DemoFriend) -> &'static str {
    if friend.online {
        friend.status
    } else {
        "offline"
    }
}

/// 示例好友的当前位置（在线时指向示例世界的示例实例，离线为 `offline`）。
pub fn demo_friend_location(friend: &DemoFriend) -> String {
    if friend.online {
        let world = DEMO_WORLDS
            .get(friend.world_index)
            .unwrap_or(&DEMO_WORLDS[0]);
        format!("{}:{}", world.id, friend.instance_id)
    } else {
        "offline".to_string()
    }
}

/// 示例当前用户（`auth/user` 的完整响应载荷，也是示例会话的 `currentUser`）。
pub fn demo_current_user_json() -> Value {
    let friends: Vec<&str> = DEMO_FRIENDS.iter().map(|friend| friend.user_id).collect();
    let online: Vec<&str> = DEMO_FRIENDS
        .iter()
        .filter(|friend| friend.online)
        .map(|friend| friend.user_id)
        .collect();
    let offline: Vec<&str> = DEMO_FRIENDS
        .iter()
        .filter(|friend| !friend.online)
        .map(|friend| friend.user_id)
        .collect();
    json!({
        "id": DEMO_ACCOUNT_USER_ID,
        "displayName": DEMO_ACCOUNT_DISPLAY_NAME,
        "username": DEMO_ACCOUNT_USERNAME,
        "userIcon": "",
        "profilePicOverride": "",
        "currentAvatarImageUrl": "",
        "currentAvatarThumbnailImageUrl": "",
        "status": "active",
        "statusDescription": DEMO_ACCOUNT_STATUS_DESCRIPTION,
        "state": "online",
        "tags": [
            "system_trust_veteran",
            "system_trust_trusted",
            "system_trust_known",
            "system_trust_basic"
        ],
        "developerType": "none",
        "friendKey": "demo_account",
        "last_platform": "standalonewindows",
        "platform": "standalonewindows",
        "location": "offline",
        "travelingToLocation": "",
        "date_joined": "2025-01-01T00:00:00.000Z",
        "last_login": "2025-01-02T00:00:00.000Z",
        "last_activity": "2025-01-02T00:00:00.000Z",
        "bio": DEMO_ACCOUNT_BIO,
        "bioLinks": [],
        "friends": friends,
        "onlineFriends": online,
        "activeFriends": [],
        "offlineFriends": offline
    })
}

/// 单个示例好友的 `LimitedUser` 响应载荷。
pub fn demo_friend_json(index: usize) -> Value {
    let Some(friend) = DEMO_FRIENDS.get(index) else {
        return json!({});
    };
    let status = demo_friend_status(friend);
    let location = demo_friend_location(friend);
    let platform = if friend.online {
        "standalonewindows"
    } else {
        "offline"
    };
    json!({
        "id": friend.user_id,
        "displayName": friend.display_name,
        "username": friend.username,
        "userIcon": "",
        "profilePicOverride": "",
        "currentAvatarImageUrl": "",
        "currentAvatarThumbnailImageUrl": "",
        "location": location,
        "status": status,
        "statusDescription": friend.status_description,
        "state": if friend.online { "online" } else { "offline" },
        "tags": friend.tags,
        "developerType": "none",
        "platform": platform,
        "last_platform": if friend.online { "standalonewindows" } else { "web" },
        "trustLevel": friend.trust_level,
        "$trustLevel": friend.trust_level,
        "friendCreatedAt": "2025-01-01T00:00:00.000Z",
        "date_joined": "2025-01-01T00:00:00.000Z",
        "last_login": "2025-01-02T00:00:00.000Z",
        "last_activity": "2025-01-02T00:00:00.000Z",
        "bio": friend.bio,
        "bioLinks": [],
        "isFriend": true
    })
}

/// 找到示例好友在 [`DEMO_FRIENDS`] 中的下标。
pub fn demo_friend_index(user_id: &str) -> Option<usize> {
    let user_id = user_id.trim();
    DEMO_FRIENDS
        .iter()
        .position(|friend| friend.user_id == user_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demo_account_identity_is_detected_precisely() {
        assert!(is_demo_account(DEMO_ACCOUNT_USER_ID));
        assert!(is_demo_account(" usr_demo_0001 "));
        assert!(!is_demo_account("usr_demo_friend_01"));
        assert!(!is_demo_account(""));
    }

    #[test]
    fn demo_account_build_flag_requires_exact_one() {
        assert!(demo_account_flag_enabled(Some("1")));
        for raw in [
            None,
            Some(""),
            Some("0"),
            Some("true"),
            Some(" 1"),
            Some("1 "),
        ] {
            assert!(!demo_account_flag_enabled(raw), "unexpected flag: {raw:?}");
        }
        // 编译期读取的 option_env! 与判定口径保持一致。
        assert_eq!(
            demo_account_build_enabled(),
            option_env!("VRCX_DEMO_ACCOUNT") == Some("1")
        );
    }

    #[test]
    fn demo_fixtures_have_expected_counts_and_fictional_ids() {
        assert_eq!(DEMO_FRIENDS.len(), 12);
        assert_eq!(DEMO_WORLDS.len(), 6);
        assert_eq!(DEMO_AVATARS.len(), 6);
        assert_eq!(DEMO_GROUPS.len(), 3);
        assert_eq!(DEMO_WATCHED_USERS.len(), 3);
        assert_eq!(
            DEMO_FRIENDS.iter().filter(|friend| friend.online).count(),
            5
        );
        assert_eq!(
            DEMO_FRIENDS.iter().filter(|friend| !friend.online).count(),
            7
        );

        for friend in DEMO_FRIENDS {
            assert!(
                friend.user_id.starts_with("usr_demo_friend_"),
                "unexpected friend id: {}",
                friend.user_id
            );
            assert!(friend.display_name.starts_with("示例好友 · "));
            assert!(!friend.user_id.contains('-'));
        }
        for world in DEMO_WORLDS {
            assert!(world.id.starts_with("wrld_demo_world_"));
            assert!(world.name.starts_with("示例世界 · "));
        }
        for avatar in DEMO_AVATARS {
            assert!(avatar.id.starts_with("avtr_demo_avatar_"));
            assert!(avatar.name.starts_with("示例模型 · "));
        }
        for group in DEMO_GROUPS {
            assert!(group.id.starts_with("grp_demo_group_"));
            assert!(group.name.starts_with("示例群组 · "));
        }
        for watched in DEMO_WATCHED_USERS {
            assert!(watched.user_id.starts_with("usr_demo_watched_"));
        }

        let trust_levels: std::collections::BTreeSet<&str> = DEMO_FRIENDS
            .iter()
            .map(|friend| friend.trust_level)
            .collect();
        for expected in [
            "Trusted User",
            "Known User",
            "Veteran User",
            "User",
            "New User",
            "Visitor",
        ] {
            assert!(
                trust_levels.contains(expected),
                "missing trust level {expected}"
            );
        }
    }

    #[test]
    fn current_user_lists_the_demo_friends() {
        let user = demo_current_user_json();
        assert_eq!(user["id"], DEMO_ACCOUNT_USER_ID);
        assert_eq!(user["friends"].as_array().map(Vec::len), Some(12));
        assert_eq!(user["onlineFriends"].as_array().map(Vec::len), Some(5));
        assert_eq!(user["offlineFriends"].as_array().map(Vec::len), Some(7));
        assert_eq!(demo_friend_json(0)["id"], "usr_demo_friend_01");
        assert_eq!(demo_friend_index("usr_demo_friend_12"), Some(11));
        assert_eq!(demo_friend_index("usr_missing"), None);
    }
}
