/**
 * 关注玩家页文案（第 3 波）。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 *
 * 与桌面关注页的文案有意分开：桌面那套在默认命名空间里，手机端只读 `mobile` 命名空间。
 */
export const watchedZhCN = {
    watched: {
        title: '关注玩家',
        search_placeholder: '搜索关注玩家',
        refresh: '刷新关注列表',
        count: '{count} 人',
        loading: '正在加载关注列表…',
        load_failed: '关注列表加载失败',
        host_unavailable: '未连接宿主',
        host_unavailable_hint: '关注列表来自后端；在安卓宿主内运行后即可显示。',
        empty_title: '还没有关注玩家',
        empty_description: '添加一个非好友玩家后，这里会列出你关注的人。',
        no_results_title: '没有匹配的关注玩家',
        no_results_description: '换个关键词试试（显示名或用户 ID）。',
        added_at: '关注于',
        added_at_unknown: '时间未知',
        aggregate_hint:
            '聚合视图：跨账号合并显示。添加需先聚焦到具体账号；取消关注按这一行所属的账号执行。',
        add: {
            toggle: '添加关注',
            toggle_close: '收起添加',
            label: '添加关注玩家',
            user_id: '用户 ID 或资料链接',
            user_id_placeholder: 'usr_… 或资料页链接',
            display_name: '展示名（可选）',
            display_name_placeholder: '留空则使用用户 ID',
            submit: '关注',
            submitting: '正在添加…',
            hint: '只能关注非好友玩家；重复添加只会刷新展示名。',
            added: '已关注 {name}',
            refreshed: '{name} 已在关注列表，展示名已刷新',
            invalid: '请输入有效的用户 ID（usr_ 开头）或资料链接',
            disabled_aggregate: '聚合视图下不能添加：请先聚焦到某个账号。'
        },
        row_actions: {
            title: '关注操作',
            title_for: '{name} 的关注操作',
            close: '关闭',
            open_profile: '查看资料',
            mutual: '查看共同好友',
            mutual_unavailable:
                '共同好友快照按当前会话账号比对：聚合视图与聚焦其他账号时不可用。',
            unwatch: '取消关注',
            unwatch_confirm_title: '取消关注 {name}？',
            unwatch_confirm_description:
                '取消后该玩家不再出现在关注列表里，其状态变化也不再写入动态。',
            unwatch_confirm: '确认取消关注',
            unwatch_cancel: '返回'
        },
        mutual: {
            title: '共同好友',
            close: '关闭',
            loading: '正在读取共同好友…',
            failed: '共同好友读取失败',
            empty: '还没有共同好友',
            empty_hint: '后台比对完成后，这里会显示与该玩家共同的好友。',
            friends_section: '我的好友（{count}）',
            watched_section: '关注玩家（{count}）',
            refreshed_at: '最近比对：{time}',
            never_refreshed: '尚未比对',
            watch: '关注',
            unwatch: '取消关注'
        },
        action_failed: {
            generic: '操作失败',
            host_unavailable: '未连接宿主，操作未执行',
            owner_missing: '无法确认这一行属于哪个账号，操作已拒绝',
            owner_ambiguous: '这一行被多个账号关注：请先聚焦到具体账号再操作'
        }
    }
};

export const watchedEn = {
    watched: {
        title: 'Watched players',
        search_placeholder: 'Search watched players',
        refresh: 'Refresh watched list',
        count: '{count} players',
        loading: 'Loading watched players…',
        load_failed: 'Failed to load watched players',
        host_unavailable: 'Host not connected',
        host_unavailable_hint:
            'The watched list comes from the backend; run the app inside the Android host to see it.',
        empty_title: 'No watched players yet',
        empty_description:
            'Add a non-friend player and they will show up here.',
        no_results_title: 'No matching watched players',
        no_results_description:
            'Try another keyword (display name or user ID).',
        added_at: 'Watched',
        added_at_unknown: 'Unknown time',
        aggregate_hint:
            'Merged view: accounts are combined. Adding requires focusing an account; unwatching applies to the account that owns the row.',
        add: {
            toggle: 'Add watched player',
            toggle_close: 'Hide add form',
            label: 'Add a watched player',
            user_id: 'User ID or profile link',
            user_id_placeholder: 'usr_… or a profile link',
            display_name: 'Display name (optional)',
            display_name_placeholder: 'Defaults to the user ID',
            submit: 'Watch',
            submitting: 'Adding…',
            hint: 'Only non-friend players can be watched; adding again only refreshes the display name.',
            added: 'Watching {name}',
            refreshed: '{name} was already watched; display name refreshed',
            invalid:
                'Enter a valid user ID (starting with usr_) or a profile link',
            disabled_aggregate:
                'Adding is unavailable in the merged view: focus an account first.'
        },
        row_actions: {
            title: 'Watch actions',
            title_for: 'Watch actions for {name}',
            close: 'Close',
            open_profile: 'Open profile',
            mutual: 'Show mutual friends',
            mutual_unavailable:
                'The mutual friends snapshot is computed for the current session account: unavailable in the merged view and when another account is focused.',
            unwatch: 'Unwatch',
            unwatch_confirm_title: 'Unwatch {name}?',
            unwatch_confirm_description:
                'They will no longer appear in the watched list and their status changes will no longer be written to the feed.',
            unwatch_confirm: 'Confirm unwatch',
            unwatch_cancel: 'Back'
        },
        mutual: {
            title: 'Mutual friends',
            close: 'Close',
            loading: 'Loading mutual friends…',
            failed: 'Failed to load mutual friends',
            empty: 'No mutual friends yet',
            empty_hint:
                'Once the background comparison finishes, friends you share with this player show up here.',
            friends_section: 'My friends ({count})',
            watched_section: 'Watched players ({count})',
            refreshed_at: 'Last compared: {time}',
            never_refreshed: 'Not compared yet',
            watch: 'Watch',
            unwatch: 'Unwatch'
        },
        action_failed: {
            generic: 'Action failed',
            host_unavailable: 'Host not connected; nothing was changed',
            owner_missing:
                'Cannot tell which account owns this row; the action was refused',
            owner_ambiguous:
                'Several accounts watch this row: focus an account first'
        }
    }
};
