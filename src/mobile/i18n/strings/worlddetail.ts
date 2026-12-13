/**
 * 世界详情 / 房间详情页文案（第 4 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 术语与桌面保持一致（世界弹窗 `dialog.world.*` / 启动弹窗 `dialog.launch.*`），
 * 但键在 `mobile` 命名空间下：桌面那套键在默认命名空间里，手机端 `t()` 取不到。
 */
export const worlddetailZhCN = {
    worlddetail: {
        // 页面标题（主会话接线时用）
        world_title: '世界详情',
        instance_title: '房间详情',

        // 加载 / 失败 / 空态
        loading_world: '正在读取世界资料…',
        loading_instance: '正在读取房间资料…',
        load_world_failed: '读取世界资料失败',
        load_instance_failed: '读取房间资料失败',
        world_not_found: '找不到这个世界',
        world_not_found_hint: '它可能已被删除，或当前账号没有权限查看。',
        missing_world_id: '没有提供世界 ID',
        missing_world_id_hint: '请从好友、动态或搜索结果进入世界详情。',
        missing_location: '没有提供房间位置',
        missing_location_hint: '请从世界详情的房间列表进入房间详情。',
        invalid_location: '这不是一个具体的房间',
        invalid_location_hint:
            '只有「世界 ID:房间 ID」形式的位置才能查看房间详情。',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '世界与房间资料来自后端；在安卓宿主内运行后即可显示。',
        aggregate_locked: '聚合视图下不可用',
        aggregate_locked_hint: '请先聚焦一个账号，再查看世界与房间详情。',
        refresh: '刷新',
        refreshed: '已刷新',

        // 世界头部
        untitled_world: '未命名世界',
        open_author: '查看作者资料',
        world_name: '世界名称',
        world_id: '世界 ID',
        world_url: 'VRChat 链接',
        copy_world_id: '复制世界 ID',
        copy_world_name: '复制世界名称',
        copy_world_url: '复制世界链接',
        open_world_page: '在网页打开',
        description: '描述',
        no_description: '这个世界没有描述。',
        world_image: '世界图片',

        // 世界标签
        tag_labs: '社区实验室',
        tag_public: '公开',
        tag_private: '私人',
        tag_avatar_scaling_disabled: '已禁用模型缩放功能',
        tag_focus_view_disabled: '已禁用焦点视图功能',
        tag_emoji_disabled: '已禁用表情',
        tag_stickers_disabled: '已禁用贴纸',
        tag_pedestals_disabled: '已禁用展示台',
        tag_prints_disabled: '已禁用照片打印',
        tag_drones_disabled: '已禁用无人机',
        tag_props_disabled: '已禁用道具',
        tag_third_person_view_disabled: '已禁用第三人称视角',
        tag_debug_allowed: '允许调试',
        tag_future_proofing: '未来兼容',
        tag_content_horror: '恐怖',
        tag_content_gore: '血腥',
        tag_content_violence: '暴力',
        tag_content_adult: '成人内容',
        tag_content_sex: '性暗示',

        // 世界统计
        stat_online: '在线',
        stat_favorites: '收藏',
        stat_visits: '游玩',
        stat_capacity: '人数上限',
        occupants_split: '公开 {public} · 私人 {private}',
        favorite_rate: '收藏率 {rate}%',
        heat: '热度',
        popularity: '知名度',

        // 世界信息分组
        section_release: '版本与发布',
        section_tags: '标签与限制',
        info_release_status: '发布状态',
        info_version: '版本',
        info_last_updated: '最后更新时间',
        info_created_at: '创建时间',
        info_publication_date: '正式公开于',
        info_labs_publication_date: '进入实验室的日期',
        info_platform: '支持的平台',
        info_author_tags: '作者添加的标签',
        info_warnings: '内容警告',
        info_restrictions: '功能限制',
        info_attributes: '其他属性',
        info_youtube_preview: 'YouTube 预览',
        info_video_domains: '允许的视频播放器域名',
        info_video_domains_count: '允许 {count} 个域名',

        // 本地备注
        memo: '本地备注',
        memo_placeholder: '添加本地备注…',
        memo_edit: '编辑备注',
        memo_save: '保存备注',
        memo_clear: '清空备注',
        memo_saved: '本地备注已保存',
        memo_cleared: '本地备注已清除',
        memo_save_failed: '保存本地备注失败',
        memo_loading: '正在读取备注…',

        // 该世界的房间列表
        instances_title: '房间',
        instances_source_world: '世界内房间',
        instances_source_active: '活跃房间',
        instances_loading: '正在读取房间…',
        instances_load_failed: '读取房间列表失败',
        instances_empty: '没有活跃房间',
        instances_empty_hint: '当前没有公开或群组房间。',
        instances_active_empty: '活跃房间列表里没有这个世界',
        instances_count: '{count} 个房间',
        instances_show_more: '加载更多',
        instances_all_loaded: '已全部显示',
        instance_closed: '已关闭',
        instance_full: '已满',
        instance_current: '当前所在',
        instance_occupancy: '{count}/{capacity}',
        instance_occupancy_unknown_capacity: '{count} 人在房内',
        instance_open: '查看房间',

        // 房间信息
        instance_location: '位置',
        instance_short_name: '短名',
        instance_short_url: '短链接',
        instance_launch_url: 'VRChat 启动链接',
        short_name_loading: '正在读取短名…',
        instance_access_type: '访问类型',
        instance_region: '服务器位置',
        instance_occupancy_label: '房内人数',
        instance_capacity_label: '人数上限',
        instance_creator: '创建者',
        instance_group: '群组',
        instance_world: '所属世界',
        instance_open_world: '查看世界详情',
        instance_closed_at: '关闭于',
        instance_age_gate: '需要年龄验证',
        instance_queue: '排队',
        instance_queue_enabled: '已启用排队',
        instance_queue_size: '排队 {count} 人',
        instance_tags: '标签',
        instance_languages: '语言',
        instance_platforms: '平台',
        instance_game_version: '游戏版本',
        instance_description: '房间描述',
        instance_unknown: '未知',
        instance_region_us: '美国西部',
        instance_region_use: '美国东部',
        instance_region_eu: '欧洲',
        instance_region_jp: '日本',

        // 访问类型
        access_public: '公开',
        access_friends: '仅限好友',
        access_friends_plus: '好友+',
        access_invite: '仅限邀请',
        access_invite_plus: '邀请+',
        access_group: '群组',
        access_group_public: '群组公开',
        access_group_plus: '群组+',
        access_group_members: '仅限群组成员',

        // 动作
        self_invite: '邀请自己',
        self_invite_confirm_title: '向自己发送邀请？',
        self_invite_confirm_description:
            '邀请会发给当前账号（{account}）。进入 VRChat 后可以在通知里接受邀请。',
        self_invite_confirm: '发送邀请',
        self_invite_sending: '正在发送自我邀请…',
        self_invite_sent: '已发送自我邀请',
        self_invite_failed: '发送自我邀请失败',
        self_invite_unavailable: '这个位置不是可邀请的具体房间',
        copy_location: '复制位置',
        copy_short_name: '复制短名',
        copy_launch_url: '复制启动链接',
        copy_short_url: '复制短链接',
        copied: '已复制 {value}',
        copy_sheet_title: '长按下方文本即可复制',
        copy_sheet_hint: '当前环境不允许直接写入剪贴板，请长按选中后复制。',
        open_external: '在浏览器打开',
        action_running: '正在执行…'
    }
};

export const worlddetailEn = {
    worlddetail: {
        // Page titles (used by the shell wiring)
        world_title: 'World details',
        instance_title: 'Instance details',

        // Loading / failure / empty states
        loading_world: 'Loading world profile…',
        loading_instance: 'Loading instance…',
        load_world_failed: 'Failed to load the world profile',
        load_instance_failed: 'Failed to load the instance',
        world_not_found: 'World not found',
        world_not_found_hint:
            'It may have been deleted, or the current account cannot see it.',
        missing_world_id: 'No world id provided',
        missing_world_id_hint:
            'Open world details from friends, the feed or search results.',
        missing_location: 'No instance location provided',
        missing_location_hint:
            'Open an instance from the instance list on the world page.',
        invalid_location: 'This is not a concrete instance',
        invalid_location_hint:
            'Only locations shaped like "worldId:instanceId" can be opened.',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'World and instance data come from the backend. Run the app inside the Android host to see them.',
        aggregate_locked: 'Unavailable in the aggregate view',
        aggregate_locked_hint:
            'Focus an account first to see world and instance details.',
        refresh: 'Refresh',
        refreshed: 'Refreshed',

        // World header
        untitled_world: 'Untitled world',
        open_author: 'Open the author profile',
        world_name: 'World name',
        world_id: 'World ID',
        world_url: 'VRChat URL',
        copy_world_id: 'Copy world ID',
        copy_world_name: 'Copy world name',
        copy_world_url: 'Copy world URL',
        open_world_page: 'Open on the website',
        description: 'Description',
        no_description: 'This world has no description.',
        world_image: 'World image',

        // World tags
        tag_labs: 'Labs',
        tag_public: 'Public',
        tag_private: 'Private',
        tag_avatar_scaling_disabled: 'Avatar scaling disabled',
        tag_focus_view_disabled: 'Focus view disabled',
        tag_emoji_disabled: 'Emoji disabled',
        tag_stickers_disabled: 'Stickers disabled',
        tag_pedestals_disabled: 'Pedestals disabled',
        tag_prints_disabled: 'Prints disabled',
        tag_drones_disabled: 'Drones disabled',
        tag_props_disabled: 'Items disabled',
        tag_third_person_view_disabled: 'Third-person view disabled',
        tag_debug_allowed: 'Debugging allowed',
        tag_future_proofing: 'Future proofing',
        tag_content_horror: 'Horror',
        tag_content_gore: 'Gore',
        tag_content_violence: 'Violence',
        tag_content_adult: 'Adult',
        tag_content_sex: 'Sexual',

        // World stats
        stat_online: 'Online',
        stat_favorites: 'Favorites',
        stat_visits: 'Visits',
        stat_capacity: 'Capacity',
        occupants_split: 'Public {public} · Private {private}',
        favorite_rate: '{rate}% favorite rate',
        heat: 'Heat',
        popularity: 'Popularity',

        // World info sections
        section_release: 'Release',
        section_tags: 'Tags & restrictions',
        info_release_status: 'Release status',
        info_version: 'Version',
        info_last_updated: 'Last updated',
        info_created_at: 'Created at',
        info_publication_date: 'Publication date',
        info_labs_publication_date: 'Labs publication date',
        info_platform: 'Platform',
        info_author_tags: 'Author tags',
        info_warnings: 'Content warnings',
        info_restrictions: 'Restrictions',
        info_attributes: 'Other attributes',
        info_youtube_preview: 'YouTube preview',
        info_video_domains: 'Allowed video player domains',
        info_video_domains_count: '{count} allowed domains',

        // Local note
        memo: 'Local note',
        memo_placeholder: 'Add a local note…',
        memo_edit: 'Edit note',
        memo_save: 'Save note',
        memo_clear: 'Clear note',
        memo_saved: 'Local note saved',
        memo_cleared: 'Local note cleared',
        memo_save_failed: 'Failed to save the local note',
        memo_loading: 'Loading the note…',

        // Instances of this world
        instances_title: 'Instances',
        instances_source_world: 'World instances',
        instances_source_active: 'Active instances',
        instances_loading: 'Loading instances…',
        instances_load_failed: 'Failed to load the instance list',
        instances_empty: 'No active instances',
        instances_empty_hint:
            'No public or group instances are listed right now.',
        instances_active_empty: 'This world is not in the active instance list',
        instances_count: '{count} instances',
        instances_show_more: 'Load more',
        instances_all_loaded: 'All loaded',
        instance_closed: 'Closed',
        instance_full: 'Full',
        instance_current: 'You are here',
        instance_occupancy: '{count}/{capacity}',
        instance_occupancy_unknown_capacity: '{count} in instance',
        instance_open: 'Open instance',

        // Instance info
        instance_location: 'Location',
        instance_short_name: 'Short name',
        instance_short_url: 'Short URL',
        instance_launch_url: 'VRChat launch link',
        short_name_loading: 'Loading the short name…',
        instance_access_type: 'Access type',
        instance_region: 'Region',
        instance_occupancy_label: 'Players',
        instance_capacity_label: 'Capacity',
        instance_creator: 'Creator',
        instance_group: 'Group',
        instance_world: 'World',
        instance_open_world: 'Open world details',
        instance_closed_at: 'Closed at',
        instance_age_gate: 'Age verification required',
        instance_queue: 'Queue',
        instance_queue_enabled: 'Queuing enabled',
        instance_queue_size: '{count} in queue',
        instance_tags: 'Tags',
        instance_languages: 'Languages',
        instance_platforms: 'Platforms',
        instance_game_version: 'Game version',
        instance_description: 'Instance description',
        instance_unknown: 'Unknown',
        instance_region_us: 'US West',
        instance_region_use: 'US East',
        instance_region_eu: 'Europe',
        instance_region_jp: 'Japan',

        // Access types
        access_public: 'Public',
        access_friends: 'Friends',
        access_friends_plus: 'Friends+',
        access_invite: 'Invite',
        access_invite_plus: 'Invite+',
        access_group: 'Group',
        access_group_public: 'Group Public',
        access_group_plus: 'Group+',
        access_group_members: 'Group Members',

        // Actions
        self_invite: 'Self-invite',
        self_invite_confirm_title: 'Send yourself an invite?',
        self_invite_confirm_description:
            'The invite is sent to the current account ({account}). Accept it from the notifications inside VRChat.',
        self_invite_confirm: 'Send invite',
        self_invite_sending: 'Sending the self-invite…',
        self_invite_sent: 'Self-invite sent',
        self_invite_failed: 'Failed to send the self-invite',
        self_invite_unavailable: 'This location is not a joinable instance',
        copy_location: 'Copy location',
        copy_short_name: 'Copy short name',
        copy_launch_url: 'Copy launch link',
        copy_short_url: 'Copy short URL',
        copied: 'Copied {value}',
        copy_sheet_title: 'Long-press the text below to copy',
        copy_sheet_hint:
            'This environment cannot write to the clipboard directly. Long-press to select and copy.',
        open_external: 'Open in the browser',
        action_running: 'Working…'
    }
};
