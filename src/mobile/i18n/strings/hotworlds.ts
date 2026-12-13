/**
 * 热门世界图表页文案（第 5 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 口径来源：桌面 `view.charts.hot_worlds.*`（`src/localization/zh-CN.json`）。
 * 空态文案按手机端的数据现实写：后端读的是本机 `{prefix}_feed_gps`（好友位置变更
 * 记录）。手机端自己就会产生这些记录（好友上线 / 换位置时实时通道与轮询会写入），
 * 所以空态只说明「还没有好友位置变更记录」，不提游戏日志、也不提导入桌面数据。
 */
export const hotworldsZhCN = {
    hotworlds: {
        title: '热门世界',
        description:
            '显示你的好友访问最多的世界。按访问过该世界的不同好友人数排序。趋势比较所选周期的前半段与后半段。',
        // 周期档位
        period: {
            days_7: '最近7天',
            days_30: '最近30天',
            days_90: '最近90天'
        },
        refresh: '刷新',
        sorted_by: '按唯一好友数排序',
        // 趋势
        trend: {
            rising: '上升',
            cooling: '下降'
        },
        // 顶部统计
        stats: {
            total_visits: '总访问次数',
            rising: '上升',
            cooling: '下降'
        },
        // 榜单行
        stats_line: {
            friends: '{count} 位好友',
            visits: '{count} 次访问'
        },
        name_not_cached: '名称未缓存',
        open_world: '查看世界详情',
        // 状态
        loading: '正在读取热门世界…',
        error: '读取热门世界失败',
        empty: '本机还没有相关记录',
        empty_hint:
            '热门世界按「去过的不同好友数」排名，数据来自好友位置变更记录。等好友上线或换位置后，这里就会有内容；打开应用时同步得越勤，榜单越新。',
        no_account: '还没有登录账号',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '热门世界数据来自后端；在安卓宿主内运行后即可显示。',
        show_more: '加载更多',
        all_loaded: '已全部显示',
        // 好友详情面板
        detail_title: '好友详情',
        friends_who_visited: '访问过的好友',
        detail_error: '读取好友名单失败',
        no_friend_data: '没有好友访问数据'
    }
};

export const hotworldsEn = {
    hotworlds: {
        title: 'Hot worlds',
        description:
            'Shows which worlds your friends have been visiting the most. Ranked by the number of unique friends who visited. Trend compares the first half vs second half of the selected period.',
        // Period options
        period: {
            days_7: 'Last 7d',
            days_30: 'Last 30d',
            days_90: 'Last 90d'
        },
        refresh: 'Refresh',
        sorted_by: 'Sorted by unique friends',
        // Trend
        trend: {
            rising: 'Rising',
            cooling: 'Cooling'
        },
        // Top stats
        stats: {
            total_visits: 'total visits',
            rising: 'rising',
            cooling: 'cooling'
        },
        // Ranking rows
        stats_line: {
            friends: '{count} friends',
            visits: '{count} visits'
        },
        name_not_cached: 'Name not cached',
        open_world: 'View world details',
        // States
        loading: 'Loading hot worlds…',
        error: 'Failed to load hot worlds',
        empty: 'No records on this device yet',
        empty_hint:
            'Hot worlds rank worlds by the number of distinct friends who visited them, based on friend location changes. Once friends come online or move, this list fills in; the more often the app syncs while open, the fresher it is.',
        no_account: 'No account signed in',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Hot worlds data comes from the backend. Run the app inside the Android host to see it.',
        show_more: 'Load more',
        all_loaded: 'All shown',
        // Friend detail sheet
        detail_title: 'Friend details',
        friends_who_visited: 'Friends who visited',
        detail_error: 'Failed to load the friend list',
        no_friend_data: 'No friend visit data'
    }
};
