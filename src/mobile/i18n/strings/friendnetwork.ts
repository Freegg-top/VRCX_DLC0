/**
 * 好友网络页文案（第 5 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 与桌面 `friend_network.*` 的差异：桌面讲「遇到过的玩家」（电脑端游戏日志），
 * 手机端按用户定规只保留**实例房主信号**，所以这里的候选池文案不提日志。
 */
export const friendnetworkZhCN = {
    friendnetwork: {
        title: '好友的好友',
        scope: '当前账号：{name}',
        // 候选池
        pool_title: '可查询的对象',
        pool_description:
            '只收录好友当前所在「好友 / 好友+」实例的房主，从名册现算，不落库。',
        pool_need_roster: '正在读取好友名册…',
        pool_count: '共 {count} 位可查询的对象',
        pool_empty: '暂时没有可查询的对象',
        pool_empty_hint:
            '好友当前没有在「好友 / 好友+」实例里，或者房主已经是你的好友。',
        // 查询动作
        start: '开始查询',
        starting: '正在读取已保存的结果…',
        cancel: '取消查询',
        refresh: '强制重新查询',
        refresh_confirm:
            '即将强制重新分析 {count} 位玩家（1 人/秒），预计约 {minutes} 分钟，期间可以继续使用其他页面。确定继续吗？',
        analyzed: '已分析 {done}/{total}',
        progress: '反查共同好友中… {done}/{total}',
        // 失败
        load_failed: '读取已保存的反查结果失败，本次只显示新查询到的结果。',
        persist_failed: '结果写入数据库失败，本次查询的结果只在本次会话有效。',
        query_error: '查询失败',
        refresh_error: '强制重新查询失败',
        error: '读取反查结果失败',
        // 好友选择
        select_friend: '选择好友',
        change_friend: '更换好友',
        clear: '取消选择',
        picker_title: '选择好友',
        picker_search: '搜索好友',
        picker_empty: '这个账号还没有好友',
        picker_no_match: '没有匹配的好友',
        // 状态
        loading: '正在读取已保存的反查结果…',
        need_pool: '先点「开始查询」，再选择好友。',
        select_hint: '选择一位好友，查看 TA 的好友中与候选对象相关的人。',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '反查与云端预测都要经后端；在安卓宿主内运行后即可使用。',
        // 结果
        list_title: '好友网络结果',
        summary_local: '{name} 的好友中，在候选对象里找到 {total} 位',
        summary_cloud: '与 {name} 相关的候选对象与云端预测共 {total} 位',
        empty: '在候选对象里还没有查到与这位好友相关的人',
        empty_hint: '反查会逐个推进（1 人/秒），可以稍后再回来看。',
        show_more: '加载更多',
        all_loaded: '已全部显示',
        // 来源徽标与依据
        owner_signal: '实例房主',
        owner_source: '好友当前所在实例的房主',
        cloud_predict_badge: '云端预测',
        cloud_seen: '云端同处 {count} 次',
        cloud_predict_last: '最后同处 {time}',
        cloud_loading: '正在读取云端预测…',
        cloud_predict_note:
            '云端预测好友来自对齐玩家所在房间的云端观测：与该好友同处一个房间的次数越多，越可能也是好友。数据仅供参考。'
    }
};

export const friendnetworkEn = {
    friendnetwork: {
        title: "Friends' friends",
        scope: 'Account: {name}',
        // Candidate pool
        pool_title: 'Candidates to look up',
        pool_description:
            'Only the hosts of the friends / friends+ instances your friends are in right now, computed from the roster and never stored.',
        pool_need_roster: 'Loading the friend roster…',
        pool_count: '{count} candidates',
        pool_empty: 'Nothing to look up right now',
        pool_empty_hint:
            'None of your friends is in a friends / friends+ instance, or the host is already your friend.',
        // Query actions
        start: 'Start lookup',
        starting: 'Reading saved results…',
        cancel: 'Cancel lookup',
        refresh: 'Force re-lookup',
        refresh_confirm:
            'About to force re-analyze {count} players (1/s), roughly {minutes} min. You can keep using other pages meanwhile. Continue?',
        analyzed: 'Analyzed {done}/{total}',
        progress: 'Looking up mutual friends… {done}/{total}',
        // Failures
        load_failed:
            'Could not read the saved lookup results. Only newly looked-up results are shown.',
        persist_failed:
            'Could not write results to the database. Results from this lookup only last for this session.',
        query_error: 'Lookup failed',
        refresh_error: 'Force re-lookup failed',
        error: 'Failed to read the lookup results',
        // Friend picker
        select_friend: 'Select a friend',
        change_friend: 'Change friend',
        clear: 'Clear',
        picker_title: 'Select a friend',
        picker_search: 'Search friends',
        picker_empty: 'This account has no friends yet',
        picker_no_match: 'No matching friends',
        // States
        loading: 'Reading the saved lookup results…',
        need_pool: 'Tap "Start lookup" first, then pick a friend.',
        select_hint:
            'Pick a friend to see which of their friends are among the candidates.',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Lookups and cloud predictions go through the backend. Run the app inside the Android host to use them.',
        // Results
        list_title: 'Friend network results',
        summary_local: "{total} of {name}'s friends found among the candidates",
        summary_cloud:
            '{total} candidates and cloud predictions related to {name}',
        empty: 'No candidate related to this friend has been found yet',
        empty_hint:
            'The lookup progresses one by one (1/s). Check back in a moment.',
        show_more: 'Load more',
        all_loaded: 'All shown',
        // Source badges and evidence
        owner_signal: 'Instance host',
        owner_source: 'Host of an instance your friend is in',
        cloud_predict_badge: 'Cloud prediction',
        cloud_seen: 'Cloud: {count} times together',
        cloud_predict_last: 'Last together: {time}',
        cloud_loading: 'Loading cloud predictions…',
        cloud_predict_note:
            'Cloud-predicted friends come from cloud observations of rooms shared with this friend. The more often a player shares a room with them, the more likely they are also a friend. This data is for reference only.'
    }
};
