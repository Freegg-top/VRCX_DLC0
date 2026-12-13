/**
 * 拉黑与举报页文案（第 3 波）。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 *
 * 类型名沿用桌面 `view.moderation.filters.*` 的口径（屏蔽 / 静音 / 模型互动 /
 * 聊天气泡），手机上只换了排版，没有新语义。
 */
export const moderationZhCN = {
    moderation: {
        title: '拉黑与举报',
        // 顶栏：搜索 + 刷新 + 类型筛选
        search_placeholder: '搜索来源或目标昵称',
        search_clear: '清除搜索',
        refresh: '从 VRChat 刷新',
        filter_label: '按类型筛选',
        filter_all: '全部',
        filter_clear: '清除类型筛选',
        count: '共 {count} 条',
        count_filtered: '显示 {count} / {total} 条',
        // 状态
        loading: '正在加载屏蔽与静音名单…',
        error: '名单加载失败',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '屏蔽与静音名单来自 VRChat 远端快照与本地分表；在安卓宿主内运行后即可显示。',
        no_account: '没有可用的账号',
        no_account_hint: '登录后才能查看这个账号的屏蔽与静音名单。',
        aggregate_locked: '聚合视图下不可用',
        aggregate_locked_hint:
            '屏蔽与静音名单属于单个账号；请先聚焦到某个账号再查看。',
        remote_failed: '从 VRChat 刷新失败，显示的是本地快照',
        empty: '这个账号还没有屏蔽或静音记录',
        empty_filtered: '没有符合当前筛选的记录',
        empty_filtered_hint: '放宽类型筛选或搜索词以查看更多结果',
        // 类型（与桌面 view.moderation.filters.* 同口径）
        type: {
            block: '屏蔽',
            unblock: '取消屏蔽',
            mute: '静音',
            unmute: '取消静音',
            interactOn: '打开模型互动',
            interactOff: '关闭模型互动',
            muteChat: '屏蔽聊天气泡',
            unmuteChat: '取消屏蔽聊天气泡',
            unknown: '未知类型'
        },
        // 行
        row_target: '目标',
        row_source: '来源',
        row_type: '类型',
        row_created: '时间',
        row_unknown_target: '未知用户',
        row_open_actions: '打开操作',
        // 动作面板
        actions_title: '记录操作',
        actions_close: '关闭',
        action_unblock: '解除屏蔽',
        action_unmute: '解除静音',
        action_unmute_chat: '解除聊天气泡屏蔽',
        action_interact_on: '打开模型互动',
        action_remove: '移除这条记录',
        action_account_hint: '以「{account}」的身份执行',
        action_account_unknown: '当前账号',
        action_confirm_hint:
            '这会向 VRChat 提交一次解除请求，失败时会显示原因。',
        // 结果
        action_success: '已移除 {name} 的{type}',
        action_success_generic: '已移除 {name} 的记录',
        action_failed: '操作失败',
        action_owner_missing: '无法确认这一行属于哪个账号',
        action_owner_mismatch: '这一行不属于当前账号，无法操作',
        action_scope_changed: '账号范围已变化，操作已取消',
        action_invalid_row: '这一行缺少目标用户或类型，无法操作'
    }
};

export const moderationEn = {
    moderation: {
        title: 'Blocks and reports',
        // Top bar: search + refresh + type filters
        search_placeholder: 'Search source or target name',
        search_clear: 'Clear search',
        refresh: 'Refresh from VRChat',
        filter_label: 'Filter by type',
        filter_all: 'All',
        filter_clear: 'Clear type filters',
        count: '{count} entries',
        count_filtered: 'Showing {count} of {total}',
        // States
        loading: 'Loading the block and mute list…',
        error: 'Failed to load the list',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'The block and mute list comes from the VRChat snapshot and the local tables. Run the app inside the Android host to see it.',
        no_account: 'No account available',
        no_account_hint:
            'Sign in to see the block and mute list of this account.',
        aggregate_locked: 'Not available in the merged view',
        aggregate_locked_hint:
            'The block and mute list belongs to a single account. Focus an account first.',
        remote_failed: 'Refresh from VRChat failed, showing the local snapshot',
        empty: 'This account has no block or mute entries',
        empty_filtered: 'No entries match the current filters',
        empty_filtered_hint:
            'Broaden the type filters or search query to see more results',
        // Types (same wording as desktop view.moderation.filters.*)
        type: {
            block: 'Block',
            unblock: 'Unblock',
            mute: 'Mute',
            unmute: 'Unmute',
            interactOn: 'Interact on',
            interactOff: 'Interact off',
            muteChat: 'Mute chat',
            unmuteChat: 'Unmute chat',
            unknown: 'Unknown type'
        },
        // Row
        row_target: 'Target',
        row_source: 'Source',
        row_type: 'Type',
        row_created: 'Date',
        row_unknown_target: 'Unknown user',
        row_open_actions: 'Open actions',
        // Action sheet
        actions_title: 'Entry actions',
        actions_close: 'Close',
        action_unblock: 'Unblock',
        action_unmute: 'Unmute',
        action_unmute_chat: 'Unmute chat',
        action_interact_on: 'Turn interaction on',
        action_remove: 'Remove this entry',
        action_account_hint: 'Runs as "{account}"',
        action_account_unknown: 'the current account',
        action_confirm_hint:
            'This sends one lift request to VRChat; the reason is shown if it fails.',
        // Results
        action_success: 'Removed {type} for {name}',
        action_success_generic: 'Removed the entry for {name}',
        action_failed: 'Action failed',
        action_owner_missing: 'Cannot tell which account this entry belongs to',
        action_owner_mismatch:
            'This entry belongs to another account and cannot be changed',
        action_scope_changed:
            'The account scope changed, the action was cancelled',
        action_invalid_row:
            'This entry has no target user or type and cannot be changed'
    }
};
