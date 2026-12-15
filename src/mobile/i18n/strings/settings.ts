/**
 * 设置页文案（由「社交核心」波次的代理维护）。
 *
 * 只写有后端能力的设置项：没有命令 / 配置键支撑的功能不画开关，也就没有文案。
 */
export const settingsZhCN = {
    settings: {
        title: '设置',
        appearance: '外观',
        appearance_value: '深色模式跟随系统',
        language: '界面语言',
        about: '关于',
        version: '版本',
        build: '构建',
        // 分组
        logged_out_title: '未登录',
        logged_out_hint:
            '当前没有登录任何账号。导入桌面数据需要保持未登录；导入完成后应用会重启，重新登录即可。',
        go_login: '去登录',
        section_interface: '外观与语言',
        section_notifications: '通知',
        section_accounts: '多账号',
        section_dlcx: '云端 DLCX',
        section_network: '网络',
        section_feedback: '反馈',
        section_about: '关于',
        // 通用
        save: '保存',
        saved: '已保存',
        /**
         * 失败提示一律「本地化主文案 + 可展开的原始详情」：
         * 后端原始英文错误串不再直接出现在界面里，收在「查看详情」后面方便排查。
         */
        save_failed: '保存失败，请重试',
        load_failed: '读取失败，请重试',
        error_detail_show: '查看详情',
        error_detail_hide: '收起详情',
        loading: '加载中…',
        retry: '重试',
        on: '开',
        off: '关',
        cancel: '取消',
        // 通知：只有勿扰有后端能力（渠道开关留后续波次，不画假开关）
        notifications_dnd_title: '勿扰模式',
        notifications_dnd_desc: '开启期间不再推送通知提醒。',
        notifications_dnd_off: '关闭',
        notifications_dnd_one_hour: '1 小时',
        notifications_dnd_three_hours: '3 小时',
        notifications_dnd_until_stopped: '直到手动关闭',
        notifications_dnd_ends_at: '结束于 {time}',
        notifications_dnd_failed: '勿扰模式切换失败，请重试',
        // 通知活动（按活动类型开关 / 选范围；与桌面通知共用同一套过滤配置）
        notifications_activity_title: '通知活动',
        notifications_activity_desc: '选择哪些活动会推送系统通知。',
        notifications_activity_note:
            '与桌面通知共用同一套过滤配置；「仅选中的分组」需要在桌面端选择分组。',
        notifications_activity_loading: '正在读取通知活动…',
        notifications_activity_load_failed: '通知活动读取失败，请重试',
        notifications_activity_save_failed: '通知活动保存失败，请重试',
        notifications_activity_scope_locked:
            '这一项当前是「仅选中的分组」，分组在桌面端选择；手机上可以改成其他范围。',
        notifications_activity_favorites_note:
            '默认只通知「所有收藏的好友」：没被收藏的好友上线 / 离线不会推送，所以看起来像「没通知」。想收到所有好友的通知，把范围改成「所有好友」。',
        notifications_activity_scopes: {
            off: '关闭',
            on: '开启',
            friends: '所有好友',
            selectedFavorites: '仅选中的分组',
            allFavorites: '所有收藏的好友',
            everyoneInInstance: '当前房间所有人'
        },
        notifications_activity_categories: {
            actionRequired: {
                label: '值得注意',
                description: '需要马上处理的各类邀请 / 加入申请。'
            },
            currentInstance: {
                label: '当前房间',
                description: '当前所在房间内发生的活动。'
            },
            favoriteMovement: {
                label: '好友动态',
                description: '好友的上线、离线、位置和状态变化。'
            },
            profileChange: {
                label: '资料变化',
                description: '昵称、模型、简介、信誉等级与好友关系变化。'
            },
            groupSocial: {
                label: '群组与社交',
                description: '群组公告、邀请、加入申请和所有权变化。'
            },
            systemSafety: {
                label: '系统与安全',
                description: '系统事件、外部事件以及屏蔽 / 静音相关活动。'
            },
            media: {
                label: '媒体',
                description: '当前会话中的视频播放活动。'
            }
        },
        notifications_activity_types: {
            invite: '邀请',
            requestInvite: '申请加入',
            inviteResponse: '邀请回复',
            requestInviteResponse: '加入请求回复',
            friendRequest: '好友请求',
            boop: '戳一戳',
            group_queueReady: '房间排队就绪',
            instance_closed: '房间已关闭',
            OnPlayerJoining: '玩家正在加入',
            OnPlayerJoined: '玩家已加入',
            OnPlayerLeft: '玩家已离开',
            LobbyAvatarChange: '房间内模型变动',
            AvatarChange: '模型变动',
            Online: '上线',
            Offline: '离线',
            GPS: '位置变化',
            Status: '状态变化',
            Friend: '新好友',
            Unfriend: '移除好友',
            DisplayName: '昵称变化',
            TrustLevel: '信誉等级变化',
            Bio: '简介变化',
            groupChange: '群组变化',
            group_instanceOpened: '群组房间开放',
            group_announcement: '群组公告',
            group_event_created: '群组活动已创建',
            group_event_starting: '群组活动即将开始',
            group_informative: '加入申请已通过',
            group_invite: '群组邀请',
            group_joinRequest: '群组加入请求',
            group_transfer: '群组转让请求',
            Event: '其他事件',
            External: '外部事件',
            BlockedOnPlayerJoined: '已屏蔽玩家加入',
            BlockedOnPlayerLeft: '已屏蔽玩家离开',
            MutedOnPlayerJoined: '已静音玩家加入',
            MutedOnPlayerLeft: '已静音玩家离开',
            VideoPlay: '视频播放'
        },
        // 多账号
        accounts_master_title: '多账号模式',
        accounts_master_desc:
            '关闭后只保留主账号的实时通道，其余账号不再后台同步。',
        accounts_list_title: '已保存的账号',
        accounts_empty: '还没有保存其他账号',
        accounts_current: '当前账号',
        accounts_sync_mode_label: '同步方式',
        accounts_sync_mode_realtime: '实时',
        accounts_sync_mode_polling: '省电',
        accounts_sync_mode_off: '停用',
        accounts_sync_mode_desc:
            '实时：常驻连接 + 定时轮询（更及时、更耗电）。省电：只做定时轮询（安卓默认）。停用：完全停止同步，历史数据仍可查看。',
        accounts_friends: '好友 {count}',
        accounts_unread: '未读 {count}',
        accounts_sync_idle: '未同步',
        accounts_sync_last: '同步于 {time}',
        accounts_sync_syncing: '同步中',
        accounts_sync_stale: '凭据已失效',
        accounts_sync_realtime: '实时在线',
        accounts_sync_logged_out: '已下线',
        accounts_load_failed: '账号列表加载失败，请重试',
        accounts_remove: '移除',
        accounts_remove_confirm: '确认移除',
        accounts_remove_hint:
            '移除只删除保存的登录凭据，该账号的本地历史数据保留；重新添加同一个账号即可恢复。',
        accounts_remove_failed: '移除失败，请重试',
        accounts_aggregate_note:
            '标题栏右侧的账号按钮切换「聚合 / 聚焦」；这里管理账号与同步方式。',
        // 云端 DLCX
        dlcx_license_label: '卡密',
        dlcx_license_placeholder: '输入 DLCX 卡密',
        dlcx_license_save: '保存卡密',
        dlcx_license_empty: '请先填写卡密',
        dlcx_license_saved: '卡密已保存',
        dlcx_license_show: '显示',
        dlcx_license_hide: '隐藏',
        dlcx_endpoint_label: '接口地址',
        dlcx_endpoint_placeholder: 'https://api.freegg.top',
        dlcx_endpoint_invalid: '接口地址不是合法的 http(s) 地址',
        dlcx_endpoint_save: '保存地址',
        dlcx_endpoint_saved: '接口地址已保存',
        dlcx_probe: '检测授权',
        dlcx_status_label: '授权状态',
        dlcx_status_unknown: '未验证',
        dlcx_status_checking: '检测中…',
        dlcx_status_ok: '有效',
        dlcx_status_invalid: '卡密无效',
        dlcx_status_expired: '卡密已过期',
        dlcx_status_offline: '无法连接',
        dlcx_watch_title: '云端观测流',
        dlcx_watch_desc: '连接后保持云端观测通道在线（移动端暂不投递提醒）。',
        dlcx_watch_start: '连接',
        dlcx_watch_stop: '断开',
        dlcx_watch_state_off: '未连接',
        dlcx_watch_state_connecting: '连接中…',
        dlcx_watch_state_live: '已连接',
        dlcx_watch_state_error: '连接失败',
        dlcx_watch_state_closed: '连接已断开',
        dlcx_watch_state_invalid: '卡密无效',
        dlcx_watch_state_expired: '卡密已过期',
        dlcx_features_title: '功能开关',
        dlcx_feature_trace: '观测历史',
        dlcx_feature_trace_desc: '在用户资料里显示云端观测记录。',
        dlcx_feature_watch_push: '关注提醒',
        dlcx_feature_watch_push_desc: '关注名单里的用户被观测到时提醒。',
        dlcx_feature_block_alerts: '黑名单提醒',
        dlcx_feature_block_alerts_desc: '被拉黑的用户出现在附近时提醒。',
        dlcx_feature_ingest: '上报房间名单',
        dlcx_feature_ingest_desc: '把公开房间的成员名单上传到云端（内测）。',
        dlcx_feature_discovery: '匿名发现世界',
        dlcx_feature_discovery_desc: '把所在世界匿名上报，用于世界发现。',
        dlcx_features_note:
            '这些开关与桌面共用同一套配置；移动端的云端查询界面在后续波次接入。',
        // 代理
        proxy_title: '显式代理',
        proxy_desc:
            '手机系统里设置的 HTTP 代理（Wi-Fi → 代理）应用会自动使用；使用 VPN 的用户两套网络栈一致，也不需要在这里配置。这里只用于应用内单独指定一个代理。',
        proxy_enabled: '启用代理',
        proxy_address: '代理地址',
        proxy_address_placeholder: '127.0.0.1:7890',
        proxy_test: '测试连接',
        proxy_testing: '测试中…',
        proxy_test_ok: '连接成功（HTTP {status}）',
        proxy_test_failed: '连接失败（HTTP {status}）',
        proxy_test_error: '测试连接失败，请重试',
        proxy_saved: '代理设置已保存',
        proxy_restart_note: '代理设置在重启应用后生效。',
        // 反馈
        feedback_title: '发送反馈',
        feedback_desc: '反馈内容会连同应用版本一起发送给开发者。',
        feedback_placeholder: '描述你遇到的问题或建议…',
        feedback_submit: '发送',
        feedback_submitting: '发送中…',
        feedback_thanks: '已收到，感谢反馈',
        feedback_error: '发送失败，请稍后重试',
        feedback_cooldown: '请等待 {seconds} 秒后再发送',
        // ── 第 5 波：配置型设置区块共用（通知补全 / 社交）──
        config_host_unavailable: '当前没有连接到应用宿主，这些设置暂时不可用。',
        config_save_failed: '保存失败，已恢复为修改前的值',
        // ── 第 5 波：通知补全（桌面通知页签里手机端还没有的项）──
        notifications_extra_inapp_title: '应用内提示',
        notifications_extra_system_title: '系统通知',
        notifications_extra_system_note:
            '安卓系统通知沿用桌面分发器的投递条件；手机上没有 VRChat 进程，「游戏运行时 / VR 内 / 桌面模式」这几个条件不会触发。',
        notifications_extra_when_title: '何时显示',
        notifications_extra_when_desc: '系统通知的投递条件。',
        notifications_extra_when_always_note:
            '当前保存的条件是「{condition}」，在手机上始终满足，等同于「总是」。',
        notifications_extra_when_never_note:
            '当前保存的条件是「{condition}」，在手机上不会触发，等同于「永不」。',
        notifications_extra_condition_never: '永不',
        notifications_extra_condition_always: '总是',
        notifications_extra_condition_desktop: '桌面模式',
        notifications_extra_condition_inside_vr: 'VR 内',
        notifications_extra_condition_outside_vr: 'VR 未运行时',
        notifications_extra_condition_game_running: '游戏运行时',
        notifications_extra_condition_game_closed: '游戏未运行时',
        notifications_extra_condition_unknown: '未知条件',
        notifications_extra_sound_title: '通知音',
        notifications_extra_sound_desc: '系统通知是否带提示音。',
        notifications_extra_queue_sound_title: '排队就绪提示音跟随通知音',
        notifications_extra_queue_sound_desc:
            '关闭后，房间排队就绪的通知总会响自己的提示音。',
        notifications_extra_dnd_title: '免打扰规则',
        notifications_extra_dnd_note: '勿扰模式本身在「通知」区块里设置。',
        notifications_extra_busy_dnd_title:
            'VRChat 状态为「请勿打扰」时开启勿扰',
        notifications_extra_busy_dnd_desc:
            '你的 VRChat 状态为「请勿打扰」时，通知会像勿扰模式一样暂停。',
        notifications_extra_hide_video_errors_title: '视频播放失败时不通知',
        notifications_extra_hide_video_errors_desc:
            '视频播放器出错（例如无法加载 YouTube）时，不发送系统通知和 Webhook。',
        // Webhook（桌面 WebhookSettingsGroup 的手机端落点）
        notifications_extra_webhook_title: 'Webhook 通知',
        notifications_extra_webhook_enabled_title: '启用 Webhook 投递',
        notifications_extra_webhook_enabled_desc:
            '把活动通知推送到你指定的地址。',
        notifications_extra_webhook_pause_dnd_title: '勿扰模式时暂停',
        notifications_extra_webhook_pause_dnd_desc:
            '开启勿扰模式时，通知 Webhook 也暂停发送；VRChat 的「请勿打扰」状态不会暂停 Webhook。',
        notifications_extra_webhook_auth_title: '自动登录失败时发送通知',
        notifications_extra_webhook_auth_desc:
            '后台掉线后无法自动重新登录时，向同一个地址发一条通知。',
        notifications_extra_webhook_url_title: 'Webhook URL',
        notifications_extra_webhook_url_placeholder:
            'https://example.com/webhook',
        notifications_extra_webhook_url_hint: '失去焦点或按回车保存。',
        notifications_extra_webhook_format_title: '载荷格式',
        notifications_extra_webhook_format_generic: '通用 JSON',
        notifications_extra_webhook_format_discord: 'Discord',
        notifications_extra_webhook_fields_title: '通用 JSON 字段',
        notifications_extra_webhook_fields_desc:
            '选择通用 JSON 载荷里包含哪些字段；一个都不选时按全部字段发送。',
        notifications_extra_webhook_fields_disabled:
            '只有启用 Webhook 投递且载荷格式为通用 JSON 时，才能编辑字段选择。',
        notifications_extra_webhook_fields_expand: '选择字段',
        notifications_extra_webhook_fields_collapse: '收起字段',
        notifications_extra_webhook_fields_selected: '已选 {count} / {total}',
        notifications_extra_webhook_field_version: 'version',
        notifications_extra_webhook_field_event: 'event',
        notifications_extra_webhook_field_category: 'category',
        notifications_extra_webhook_field_title: 'title',
        notifications_extra_webhook_field_message: 'message',
        notifications_extra_webhook_field_user: 'user',
        notifications_extra_webhook_field_location: 'location',
        notifications_extra_webhook_field_location_id: 'locationId',
        notifications_extra_webhook_field_world_id: 'worldId',
        notifications_extra_webhook_field_world_name: 'worldName',
        notifications_extra_webhook_field_timestamp: 'timestamp',
        notifications_extra_webhook_field_local_time: 'localTime',
        notifications_extra_webhook_field_unknown: '未知字段',
        notifications_extra_webhook_filters_title: '通知过滤',
        notifications_extra_webhook_filters_desc: '哪些活动会推送到 Webhook。',
        notifications_extra_webhook_filters_expand: '配置过滤',
        notifications_extra_webhook_filters_collapse: '收起过滤',
        notifications_extra_webhook_filters_loading: '正在读取过滤配置…',
        notifications_extra_webhook_filters_load_failed:
            '过滤配置读取失败，请重试',
        notifications_extra_webhook_filters_save_failed:
            '过滤配置保存失败，已恢复为修改前的值',
        notifications_extra_webhook_send_test: '发送测试 Webhook',
        notifications_extra_webhook_send_test_hint: '先启用并填写地址。',
        notifications_extra_webhook_test_sent:
            'Webhook 测试已发送（HTTP {status}，共 {attempts} 次尝试）',
        notifications_extra_webhook_test_failed: 'Webhook 测试发送失败，请重试',
        notifications_extra_webhook_delivery_title: '投递状态',
        notifications_extra_webhook_delivery_activity: '活动通知',
        notifications_extra_webhook_delivery_auth: '登录事件',
        notifications_extra_webhook_delivery_last_success: '最近成功',
        notifications_extra_webhook_delivery_last_failure: '最近失败',
        notifications_extra_webhook_delivery_never: '暂无记录',
        notifications_extra_webhook_delivery_dropped: '已丢弃 {count} 条',
        notifications_extra_webhook_delivery_record:
            '{event} · {status} · {attempts} 次 · {time}',
        notifications_extra_webhook_delivery_no_status: '无状态码',
        notifications_extra_webhook_delivery_refresh: '刷新',
        notifications_extra_webhook_delivery_loading: '正在读取投递状态…',
        notifications_extra_webhook_delivery_load_failed:
            '投递状态读取失败，请重试',
        // 测试通知
        notifications_extra_test_title: '测试通知',
        notifications_extra_test_send: '发送测试通知',
        notifications_extra_test_sent: '测试通知已发送',
        notifications_extra_test_failed: '测试通知发送失败，请重试',
        notifications_extra_test_message: '这是一条测试通知。',
        notifications_extra_test_hint:
            '测试通知不经过「通知活动」过滤，但「何时显示」和勿扰模式仍然生效。',
        // ── 第 5 波：社交（桌面社交页签的手机端落点）──
        social_interaction_title: '互动',
        social_auto_decline_friends_title: '自动拒绝从未遇见过的人的好友请求',
        social_auto_decline_friends_desc:
            '「从未遇见过」按电脑端游戏日志里的同房记录判断；手机上没有游戏日志，开启后会把所有好友请求都当作从未遇见过而拒绝。',
        social_auto_decline_groups_title: '自动拒绝群组邀请',
        social_auto_decline_groups_desc:
            '收到群组邀请时自动拒绝，效果与在 VRChat 里点「拒绝」相同；应用未运行期间收到的邀请不会处理。',
        social_auto_decline_groups_off: '关闭',
        social_auto_decline_groups_non_friends: '非好友发来的',
        social_auto_decline_groups_everyone: '所有人发来的',
        social_bios_title: '好友简介',
        social_bio_scan_title: '自动更新好友简介',
        social_bio_scan_desc:
            '定期获取好友的公开简介，变化会显示在好友动态中。更新可能延迟，部分变化可能漏记。',
        social_mutual_interval_title: '共同好友同步间隔（分钟）',
        social_mutual_interval_desc:
            '0 = 关闭共同好友变化检测；数值越小越及时，但请求更多。',
        social_mutual_interval_unit: '分钟',
        social_mutual_interval_disabled: '已关闭',
        social_mutual_interval_decrease: '减少同步间隔',
        social_mutual_interval_increase: '增加同步间隔',
        social_hidden_feed_title: '隐藏动态',
        social_hidden_feed_note:
            '隐藏名单与「隐藏全部动态」在动态页的「排除用户」面板里管理。',
        social_hidden_feed_notifications_title: '通知中也隐藏',
        social_hidden_feed_notifications_desc:
            '被隐藏的动态也不会出现在系统通知和 Webhook 中。',
        social_hidden_feed_private_title: '好友进入私人世界时不通知',
        social_hidden_feed_private_desc:
            '好友进入私人世界时，不发送系统通知和 Webhook。'
    }
};

export const settingsEn = {
    settings: {
        title: 'Settings',
        appearance: 'Appearance',
        appearance_value: 'Dark mode follows the system',
        language: 'Language',
        about: 'About',
        version: 'Version',
        build: 'Build',
        // Sections
        logged_out_title: 'Not signed in',
        logged_out_hint:
            'No account is signed in. Importing desktop data requires being signed out; the app restarts after the import and you can sign in again.',
        go_login: 'Go to sign in',
        section_interface: 'Appearance and language',
        section_notifications: 'Notifications',
        section_accounts: 'Multiple accounts',
        section_dlcx: 'DLCX cloud',
        section_network: 'Network',
        section_feedback: 'Feedback',
        section_about: 'About',
        // Shared
        save: 'Save',
        saved: 'Saved',
        /**
         * Failures always read as "localized message + expandable raw detail":
         * the backend's English error string is kept behind "Show details".
         */
        save_failed: 'Could not save, please try again',
        load_failed: 'Could not load, please try again',
        error_detail_show: 'Show details',
        error_detail_hide: 'Hide details',
        loading: 'Loading…',
        retry: 'Retry',
        on: 'On',
        off: 'Off',
        cancel: 'Cancel',
        // Notifications: only do-not-disturb is backed by a command
        notifications_dnd_title: 'Do not disturb',
        notifications_dnd_desc:
            'No notification alerts are delivered while it is on.',
        notifications_dnd_off: 'Off',
        notifications_dnd_one_hour: '1 hour',
        notifications_dnd_three_hours: '3 hours',
        notifications_dnd_until_stopped: 'Until I turn it off',
        notifications_dnd_ends_at: 'Ends at {time}',
        notifications_dnd_failed:
            'Could not change do not disturb, please try again',
        // Notification activity (per-type switch / scope; shares the desktop filters)
        notifications_activity_title: 'Notification activity',
        notifications_activity_desc:
            'Choose which activities trigger system notifications.',
        notifications_activity_note:
            'Shares the desktop notification filters; "Selected favorites" groups are picked on the desktop.',
        notifications_activity_loading: 'Loading notification activity…',
        notifications_activity_load_failed:
            'Could not load the notification activity, please try again',
        notifications_activity_save_failed:
            'Could not save the notification activity, please try again',
        notifications_activity_scope_locked:
            'This one is currently "Selected favorites", whose groups are picked on the desktop. You can switch it to another scope here.',
        notifications_activity_favorites_note:
            'By default only "All favorites" are notified: friends you have not favourited do not trigger online / offline notifications, which looks like "no notification". Switch the scope to "Friends" to hear about everyone.',
        notifications_activity_scopes: {
            off: 'Off',
            on: 'On',
            friends: 'Friends',
            selectedFavorites: 'Selected favorites',
            allFavorites: 'All favorites',
            everyoneInInstance: 'Everyone in instance'
        },
        notifications_activity_categories: {
            actionRequired: {
                label: 'Action Required',
                description:
                    'Invites and join requests that may need attention.'
            },
            currentInstance: {
                label: 'Current Instance',
                description: 'Activity happening in the instance you are in.'
            },
            favoriteMovement: {
                label: 'Friend Activity',
                description:
                    'Online, offline, location and status changes for friends.'
            },
            profileChange: {
                label: 'Profile Changes',
                description:
                    'Name, avatar, bio, trust level and friendship changes.'
            },
            groupSocial: {
                label: 'Group & Social',
                description:
                    'Group announcements, invites, join requests and ownership changes.'
            },
            systemSafety: {
                label: 'System & Safety',
                description:
                    'System events, external app items and moderation-related activity.'
            },
            media: {
                label: 'Media',
                description: 'Video playback activity from the current session.'
            }
        },
        notifications_activity_types: {
            invite: 'Invite',
            requestInvite: 'Request Invite',
            inviteResponse: 'Invite Response',
            requestInviteResponse: 'Request Invite Response',
            friendRequest: 'Friend Request',
            boop: 'Boop',
            group_queueReady: 'Instance Queue Ready',
            instance_closed: 'Instance Closed',
            OnPlayerJoining: 'Player Joining',
            OnPlayerJoined: 'Player Joined',
            OnPlayerLeft: 'Player Left',
            LobbyAvatarChange: 'Avatar Change in Instance',
            AvatarChange: 'Avatar Change',
            Online: 'Online',
            Offline: 'Offline',
            GPS: 'Location Change',
            Status: 'Status Change',
            Friend: 'New Friend',
            Unfriend: 'Unfriend',
            DisplayName: 'Display Name Change',
            TrustLevel: 'Trust Level Change',
            Bio: 'Bio Change',
            groupChange: 'Group Change',
            group_instanceOpened: 'Group Instance Opened',
            group_announcement: 'Group Announcement',
            group_event_created: 'Group Event Created',
            group_event_starting: 'Group Event Starting',
            group_informative: 'Group Join Approved',
            group_invite: 'Group Invite',
            group_joinRequest: 'Group Join Request',
            group_transfer: 'Group Transfer Request',
            Event: 'Misc Event',
            External: 'External App',
            BlockedOnPlayerJoined: 'Blocked Player Joined',
            BlockedOnPlayerLeft: 'Blocked Player Left',
            MutedOnPlayerJoined: 'Muted Player Joined',
            MutedOnPlayerLeft: 'Muted Player Left',
            VideoPlay: 'Video Play'
        },
        // Multiple accounts
        accounts_master_title: 'Multi-account mode',
        accounts_master_desc:
            'When off, only the main account keeps a realtime channel and the others stop syncing in the background.',
        accounts_list_title: 'Saved accounts',
        accounts_empty: 'No other saved accounts',
        accounts_current: 'Current',
        accounts_sync_mode_label: 'Sync mode',
        accounts_sync_mode_realtime: 'Live',
        accounts_sync_mode_polling: 'Battery saver',
        accounts_sync_mode_off: 'Off',
        accounts_sync_mode_desc:
            'Live: always-on connection plus scheduled polling (faster, uses more battery). Battery saver: scheduled polling only (the Android default). Off: no syncing at all; existing data stays readable.',
        accounts_friends: '{count} friends',
        accounts_unread: '{count} unread',
        accounts_sync_idle: 'Not synced',
        accounts_sync_last: 'Synced {time}',
        accounts_sync_syncing: 'Syncing',
        accounts_sync_stale: 'Credentials expired',
        accounts_sync_realtime: 'Realtime',
        accounts_sync_logged_out: 'Offline',
        accounts_load_failed: 'Could not load the accounts, please try again',
        accounts_remove: 'Remove',
        accounts_remove_confirm: 'Confirm removal',
        accounts_remove_hint:
            'Removing only deletes the saved login credentials; the local history of this account is kept. Add the same account again to restore it.',
        accounts_remove_failed:
            'Could not remove the account, please try again',
        accounts_aggregate_note:
            'Use the account button in the title bar to switch between the merged and focused views; accounts and sync modes are managed here.',
        // DLCX cloud
        dlcx_license_label: 'License key',
        dlcx_license_placeholder: 'Enter the DLCX license key',
        dlcx_license_save: 'Save key',
        dlcx_license_empty: 'Enter a license key first',
        dlcx_license_saved: 'License key saved',
        dlcx_license_show: 'Show',
        dlcx_license_hide: 'Hide',
        dlcx_endpoint_label: 'API base',
        dlcx_endpoint_placeholder: 'https://api.freegg.top',
        dlcx_endpoint_invalid: 'The API base is not a valid http(s) URL',
        dlcx_endpoint_save: 'Save base',
        dlcx_endpoint_saved: 'API base saved',
        dlcx_probe: 'Check license',
        dlcx_status_label: 'License status',
        dlcx_status_unknown: 'Not verified',
        dlcx_status_checking: 'Checking…',
        dlcx_status_ok: 'Valid',
        dlcx_status_invalid: 'Invalid key',
        dlcx_status_expired: 'Expired key',
        dlcx_status_offline: 'Unreachable',
        dlcx_watch_title: 'Cloud observation stream',
        dlcx_watch_desc:
            'Keeps the cloud observation channel online (alerts are not delivered on mobile yet).',
        dlcx_watch_start: 'Connect',
        dlcx_watch_stop: 'Disconnect',
        dlcx_watch_state_off: 'Not connected',
        dlcx_watch_state_connecting: 'Connecting…',
        dlcx_watch_state_live: 'Connected',
        dlcx_watch_state_error: 'Connection failed',
        dlcx_watch_state_closed: 'Disconnected',
        dlcx_watch_state_invalid: 'Invalid key',
        dlcx_watch_state_expired: 'Expired key',
        dlcx_features_title: 'Feature switches',
        dlcx_feature_trace: 'Observation history',
        dlcx_feature_trace_desc: 'Shows cloud observations on user profiles.',
        dlcx_feature_watch_push: 'Watch alerts',
        dlcx_feature_watch_push_desc: 'Alerts when a watched user is observed.',
        dlcx_feature_block_alerts: 'Block alerts',
        dlcx_feature_block_alerts_desc:
            'Alerts when a blocked user shows up nearby.',
        dlcx_feature_ingest: 'Upload room rosters',
        dlcx_feature_ingest_desc:
            'Uploads public room member lists to the cloud (beta).',
        dlcx_feature_discovery: 'Anonymous world discovery',
        dlcx_feature_discovery_desc:
            'Reports the current world anonymously for world discovery.',
        dlcx_features_note:
            'These switches share the desktop configuration; the mobile cloud lookup UI arrives in a later wave.',
        // Proxy
        proxy_title: 'Explicit proxy',
        proxy_desc:
            'The app automatically uses the HTTP proxy set in the phone system settings (Wi-Fi → Proxy). VPN users get the same network stack in both layers and do not need this either. Use this only to route the app through a specific proxy.',
        proxy_enabled: 'Enable proxy',
        proxy_address: 'Proxy address',
        proxy_address_placeholder: '127.0.0.1:7890',
        proxy_test: 'Test connection',
        proxy_testing: 'Testing…',
        proxy_test_ok: 'Connected (HTTP {status})',
        proxy_test_failed: 'Connection failed (HTTP {status})',
        proxy_test_error: 'Could not test the connection, please try again',
        proxy_saved: 'Proxy settings saved',
        proxy_restart_note:
            'Proxy settings take effect after the app restarts.',
        // Feedback
        feedback_title: 'Send feedback',
        feedback_desc:
            'Your message is sent to the developers together with the app version.',
        feedback_placeholder: 'Describe the problem or the idea…',
        feedback_submit: 'Send',
        feedback_submitting: 'Sending…',
        feedback_thanks: 'Received, thank you',
        feedback_error: 'Could not send, please try again later',
        feedback_cooldown: 'Please wait {seconds}s before sending again',
        // ── Wave 5: shared by the config-backed settings sections ──
        config_host_unavailable:
            'The app host is not connected, so these settings are unavailable right now.',
        config_save_failed: 'Could not save; the previous value was restored',
        // ── Wave 5: notifications completion ──
        notifications_extra_inapp_title: 'In-app prompts',
        notifications_extra_system_title: 'System notifications',
        notifications_extra_system_note:
            'Android system notifications reuse the desktop dispatcher conditions. There is no VRChat process on the phone, so "Game Running", "Inside VR" and "Desktop Mode" never trigger.',
        notifications_extra_when_title: 'When to show',
        notifications_extra_when_desc:
            'The delivery condition for system notifications.',
        notifications_extra_when_always_note:
            'The saved condition is "{condition}", which is always met on the phone and behaves like "Always".',
        notifications_extra_when_never_note:
            'The saved condition is "{condition}", which never triggers on the phone and behaves like "Never".',
        notifications_extra_condition_never: 'Never',
        notifications_extra_condition_always: 'Always',
        notifications_extra_condition_desktop: 'Desktop Mode',
        notifications_extra_condition_inside_vr: 'Inside VR',
        notifications_extra_condition_outside_vr: 'Outside VR',
        notifications_extra_condition_game_running: 'Game Running',
        notifications_extra_condition_game_closed: 'Game Closed',
        notifications_extra_condition_unknown: 'Unknown condition',
        notifications_extra_sound_title: 'Notification sound',
        notifications_extra_sound_desc:
            'Whether system notifications play a sound.',
        notifications_extra_queue_sound_title:
            'Instance Queue Ready sound follows notification sound',
        notifications_extra_queue_sound_desc:
            'When off, Instance Queue Ready notifications always play their own sound.',
        notifications_extra_dnd_title: 'Do not disturb rules',
        notifications_extra_dnd_note:
            'Do not disturb mode itself is set in the "Notifications" section.',
        notifications_extra_busy_dnd_title:
            'Turn on while your status is Do Not Disturb',
        notifications_extra_busy_dnd_desc:
            'While your VRChat status is Do Not Disturb, notifications pause the same way as Do Not Disturb mode.',
        notifications_extra_hide_video_errors_title:
            "Don't notify video playback errors",
        notifications_extra_hide_video_errors_desc:
            'When a video player fails (for example, YouTube will not load), no system notification or webhook is sent.',
        // Webhook (mobile port of the desktop WebhookSettingsGroup)
        notifications_extra_webhook_title: 'Webhook notifications',
        notifications_extra_webhook_enabled_title: 'Enable webhook delivery',
        notifications_extra_webhook_enabled_desc:
            'Push activity notifications to the address you specify.',
        notifications_extra_webhook_pause_dnd_title:
            'Pause during Do Not Disturb',
        notifications_extra_webhook_pause_dnd_desc:
            'While Do Not Disturb mode is on, notification webhooks are paused too. The VRChat "Do Not Disturb" status does not pause webhooks.',
        notifications_extra_webhook_auth_title:
            'Send a notification when automatic login fails',
        notifications_extra_webhook_auth_desc:
            'Sends a notification to the same address when the app cannot log back in after going offline.',
        notifications_extra_webhook_url_title: 'Webhook URL',
        notifications_extra_webhook_url_placeholder:
            'https://example.com/webhook',
        notifications_extra_webhook_url_hint:
            'Saved when the field loses focus or you press Enter.',
        notifications_extra_webhook_format_title: 'Payload format',
        notifications_extra_webhook_format_generic: 'Generic JSON',
        notifications_extra_webhook_format_discord: 'Discord',
        notifications_extra_webhook_fields_title: 'Generic JSON fields',
        notifications_extra_webhook_fields_desc:
            'Choose which fields the generic JSON payload contains; selecting none sends every field.',
        notifications_extra_webhook_fields_disabled:
            'Fields can only be edited while webhook delivery is enabled and the payload format is Generic JSON.',
        notifications_extra_webhook_fields_expand: 'Choose fields',
        notifications_extra_webhook_fields_collapse: 'Hide fields',
        notifications_extra_webhook_fields_selected:
            '{count} / {total} selected',
        notifications_extra_webhook_field_version: 'version',
        notifications_extra_webhook_field_event: 'event',
        notifications_extra_webhook_field_category: 'category',
        notifications_extra_webhook_field_title: 'title',
        notifications_extra_webhook_field_message: 'message',
        notifications_extra_webhook_field_user: 'user',
        notifications_extra_webhook_field_location: 'location',
        notifications_extra_webhook_field_location_id: 'locationId',
        notifications_extra_webhook_field_world_id: 'worldId',
        notifications_extra_webhook_field_world_name: 'worldName',
        notifications_extra_webhook_field_timestamp: 'timestamp',
        notifications_extra_webhook_field_local_time: 'localTime',
        notifications_extra_webhook_field_unknown: 'Unknown field',
        notifications_extra_webhook_filters_title: 'Notification filters',
        notifications_extra_webhook_filters_desc:
            'Which activities are pushed to the webhook.',
        notifications_extra_webhook_filters_expand: 'Configure filters',
        notifications_extra_webhook_filters_collapse: 'Hide filters',
        notifications_extra_webhook_filters_loading:
            'Loading the filter configuration…',
        notifications_extra_webhook_filters_load_failed:
            'Could not load the filter configuration, please try again',
        notifications_extra_webhook_filters_save_failed:
            'Could not save the filter configuration; the previous value was restored',
        notifications_extra_webhook_send_test: 'Send test webhook',
        notifications_extra_webhook_send_test_hint:
            'Enable it and enter an address first.',
        notifications_extra_webhook_test_sent:
            'Test webhook sent (HTTP {status}, {attempts} attempt(s))',
        notifications_extra_webhook_test_failed:
            'Could not send the test webhook, please try again',
        notifications_extra_webhook_delivery_title: 'Delivery status',
        notifications_extra_webhook_delivery_activity: 'Activity notifications',
        notifications_extra_webhook_delivery_auth: 'Login events',
        notifications_extra_webhook_delivery_last_success: 'Last success',
        notifications_extra_webhook_delivery_last_failure: 'Last failure',
        notifications_extra_webhook_delivery_never: 'No record yet',
        notifications_extra_webhook_delivery_dropped: '{count} dropped',
        notifications_extra_webhook_delivery_record:
            '{event} · {status} · {attempts} attempt(s) · {time}',
        notifications_extra_webhook_delivery_no_status: 'No status code',
        notifications_extra_webhook_delivery_refresh: 'Refresh',
        notifications_extra_webhook_delivery_loading:
            'Loading the delivery status…',
        notifications_extra_webhook_delivery_load_failed:
            'Could not load the delivery status, please try again',
        // Test notification
        notifications_extra_test_title: 'Test notification',
        notifications_extra_test_send: 'Send a test notification',
        notifications_extra_test_sent: 'Test notification sent',
        notifications_extra_test_failed:
            'Could not send the test notification, please try again',
        notifications_extra_test_message: 'Test notification.',
        notifications_extra_test_hint:
            'The test notification skips the notification activity filters, but "When to show" and Do Not Disturb still apply.',
        // ── Wave 5: social (mobile port of the desktop social tab) ──
        social_interaction_title: 'Interaction',
        social_auto_decline_friends_title:
            "Auto-decline friend requests from people you've never met",
        social_auto_decline_friends_desc:
            '"Never met" is decided from the desktop game log. There is no game log on the phone, so turning this on declines every friend request.',
        social_auto_decline_groups_title: 'Auto-decline group invites',
        social_auto_decline_groups_desc:
            'Declines group invites as they arrive, the same as pressing Decline in VRChat. Invites received while the app is not running are left alone.',
        social_auto_decline_groups_off: 'Off',
        social_auto_decline_groups_non_friends: 'From non-friends',
        social_auto_decline_groups_everyone: 'From everyone',
        social_bios_title: 'Friend bios',
        social_bio_scan_title: 'Keep friend bios up to date',
        social_bio_scan_desc:
            "Periodically fetches friends' public bios and shows changes in the feed. Updates may be delayed, and some changes may go unrecorded.",
        social_mutual_interval_title: 'Mutual friends sync interval (minutes)',
        social_mutual_interval_desc:
            '0 disables mutual friend change detection; smaller values are more timely but issue more requests.',
        social_mutual_interval_unit: 'min',
        social_mutual_interval_disabled: 'Disabled',
        social_mutual_interval_decrease: 'Decrease the sync interval',
        social_mutual_interval_increase: 'Increase the sync interval',
        social_hidden_feed_title: 'Hidden feed',
        social_hidden_feed_note:
            'The hidden list and "Hide all" are managed in the "Exclude users" panel on the feed page.',
        social_hidden_feed_notifications_title: 'Hide from notifications too',
        social_hidden_feed_notifications_desc:
            'Their hidden updates also will not appear in system notifications or webhooks.',
        social_hidden_feed_private_title:
            "Don't notify moves to private worlds",
        social_hidden_feed_private_desc:
            'When a friend goes to a private world, no system notification or webhook is sent.'
    }
};
