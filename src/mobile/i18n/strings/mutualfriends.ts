/**
 * 共同好友页文案（第 3 波）。
 *
 * 只写有后端命令支撑的项；中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 */
export const mutualfriendsZhCN = {
    mutualfriends: {
        title: '共同好友',
        // 好友选择器（与好友的世界页共用同一个面板，标题 / 搜索框文案由调用方传）
        select_friend: '选择好友',
        change_friend: '更换好友',
        picker_title: '选择好友',
        picker_search: '搜索好友',
        picker_empty: '这个账号还没有好友',
        picker_no_match: '没有匹配的好友',
        picker_count: '共同好友 {count}',
        // 抓取（缓存图谱的后台抓取）
        fetch_start: '开始抓取',
        fetch_cancel: '取消抓取',
        fetch_running: '正在抓取 {processed}/{total}',
        fetch_cancelling: '正在取消…',
        fetch_counts: '成功 {fetched} · 关闭展示 {optedOut} · 失败 {failed}',
        fetch_no_friends: '当前账号没有可抓取的好友',
        fetch_error: '抓取共同好友失败',
        cancel_error: '取消抓取失败',
        fetch_hint: '抓取会在后台跑完所有好友，结束后自动刷新下面的列表。',
        // 覆盖情况
        coverage: '已抓取 {fetched}/{total} 位好友',
        coverage_unavailable: '{count} 位关闭了展示',
        coverage_last: '最近抓取 {time}',
        coverage_never: '还没有抓取过',
        // 单个好友刷新
        refresh_friend: '刷新这个好友',
        refreshing_friend: '正在刷新…',
        refreshed: '已刷新这个好友的共同好友',
        opted_out: '这个好友关闭了共同好友展示',
        refresh_error: '刷新这个好友失败',
        // 状态
        select_hint: '选择一个好友，查看你们的共同好友。',
        loading: '正在读取共同好友缓存…',
        error: '读取共同好友缓存失败',
        reload: '重新读取',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '共同好友缓存来自后端；在安卓宿主内运行后即可显示。',
        // 选中的好友
        mutual_count: '共同好友 {count}',
        last_fetched: '抓取于 {time}',
        never_fetched: '这个好友还没有抓取过',
        opted_out_badge: '已关闭展示',
        not_in_roster: '这个人不在当前账号的好友名册里',
        // 共同好友列表
        list_title: '共同好友列表',
        empty: '缓存里还没有这个好友的共同好友',
        empty_hint: '先点「开始抓取」补齐缓存，再回来看。'
    }
};

export const mutualfriendsEn = {
    mutualfriends: {
        title: 'Mutual friends',
        // Friend picker (shared with the friend worlds page; title / search text are passed in)
        select_friend: 'Select a friend',
        change_friend: 'Change friend',
        picker_title: 'Select a friend',
        picker_search: 'Search friends',
        picker_empty: 'This account has no friends yet',
        picker_no_match: 'No matching friends',
        picker_count: '{count} mutual',
        // Fetch (background fetch behind the cached graph)
        fetch_start: 'Start fetch',
        fetch_cancel: 'Cancel fetch',
        fetch_running: 'Fetching {processed}/{total}',
        fetch_cancelling: 'Cancelling…',
        fetch_counts: '{fetched} ok · {optedOut} hidden · {failed} failed',
        fetch_no_friends: 'This account has no friends to fetch',
        fetch_error: 'Failed to fetch mutual friends',
        cancel_error: 'Failed to cancel the fetch',
        fetch_hint:
            'The fetch runs in the background for every friend and refreshes the list below when it finishes.',
        // Coverage
        coverage: 'Fetched {fetched}/{total} friends',
        coverage_unavailable: '{count} hidden',
        coverage_last: 'Last fetch {time}',
        coverage_never: 'Never fetched',
        // Per-friend refresh
        refresh_friend: 'Refresh this friend',
        refreshing_friend: 'Refreshing…',
        refreshed: 'Refreshed the mutual friends of this friend',
        opted_out: 'This friend hides their mutual friends',
        refresh_error: 'Failed to refresh this friend',
        // States
        select_hint: 'Pick a friend to see your mutual friends.',
        loading: 'Loading the mutual friends cache…',
        error: 'Failed to load the mutual friends cache',
        reload: 'Reload',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'The mutual friends cache comes from the backend. Run the app inside the Android host to see it.',
        // Selected friend
        mutual_count: '{count} mutual friends',
        last_fetched: 'Fetched {time}',
        never_fetched: 'This friend has never been fetched',
        opted_out_badge: 'Hidden',
        not_in_roster:
            'This user is not in the friend roster of the current account',
        // Mutual friend list
        list_title: 'Mutual friends',
        empty: 'The cache has no mutual friends for this friend yet',
        empty_hint: 'Start a fetch to fill the cache, then come back.'
    }
};
