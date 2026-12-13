/**
 * 通用 / 启动 / 底部标签栏文案。
 *
 * 这是**共享**文案：各页面波次不要直接改，需要新的通用键（例如「加载更多」「刷新」）
 * 在报告里提出来，由主会话统一加，避免两个代理同时改同一个文件。
 */
export const commonZhCN = {
    common: {
        back: '返回',
        cancel: '取消',
        confirm: '确定',
        loading: '加载中…',
        retry: '重试',
        close: '关闭',
        not_implemented: '尚未实现',
        coming_soon: '即将推出'
    },
    boot: {
        connecting: '正在连接后端…',
        failed: '无法连接后端',
        failed_hint: '请确认应用在安卓宿主内运行后重试。'
    },
    tab: {
        friends: '好友',
        feed: '动态',
        notifications: '通知',
        search: '搜索',
        more: '更多',
        nav_label: '主导航'
    }
};

export const commonEn = {
    common: {
        back: 'Back',
        cancel: 'Cancel',
        confirm: 'Confirm',
        loading: 'Loading…',
        retry: 'Retry',
        close: 'Close',
        not_implemented: 'Not implemented',
        coming_soon: 'Coming soon'
    },
    boot: {
        connecting: 'Connecting to the backend…',
        failed: 'Cannot reach the backend',
        failed_hint: 'Make sure the app runs inside the Android host and retry.'
    },
    tab: {
        friends: 'Friends',
        feed: 'Feed',
        notifications: 'Notifications',
        search: 'Search',
        more: 'More',
        nav_label: 'Main navigation'
    }
};
