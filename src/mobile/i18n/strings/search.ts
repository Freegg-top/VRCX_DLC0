/**
 * 搜索页文案（由「社交核心」波次的代理维护）。
 *
 * 键都在 `search.*` 下：三类搜索（用户 / 世界 / 群组）各自的标签与空态。
 * 世界 / 群组这一波只做「结果卡片 + 关键信息」，详情页后续波次再接。
 */
export const searchZhCN = {
    search: {
        title: '搜索',
        input_placeholder: '搜索用户、世界或群组',
        input_label: '搜索关键词',
        clear: '清空',
        submit: '搜索',
        tab: {
            user: '用户',
            world: '世界',
            group: '群组'
        },
        tab_label: '搜索类型',
        hint: '输入关键词开始搜索',
        hint_min_length: '至少输入 {count} 个字符',
        loading: '正在搜索…',
        error: '搜索失败',
        error_detail: '搜索失败：{message}',
        empty: '没有找到结果',
        empty_query: '换个关键词试试',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '搜索走 VRChat 接口；在安卓宿主内运行后即可搜索。',
        load_more: '加载更多',
        loading_more: '正在加载…',
        all_loaded: '没有更多结果了',
        result_count: '{count} 个结果',
        user: {
            friend: '好友',
            status_active: '在线',
            status_join_me: '求加入',
            status_ask_me: '请先询问',
            status_busy: '忙碌',
            status_offline: '离线'
        },
        world: {
            author: '作者',
            capacity: '容量',
            occupants: '在线',
            favorites: '收藏',
            heat: '热度',
            private: '私有'
        },
        group: {
            members: '成员',
            short_code: '群组号',
            joined: '已加入',
            open: '公开'
        }
    }
};

export const searchEn = {
    search: {
        title: 'Search',
        input_placeholder: 'Search users, worlds or groups',
        input_label: 'Search query',
        clear: 'Clear',
        submit: 'Search',
        tab: {
            user: 'Users',
            world: 'Worlds',
            group: 'Groups'
        },
        tab_label: 'Search type',
        hint: 'Type a query to start searching',
        hint_min_length: 'Type at least {count} characters',
        loading: 'Searching…',
        error: 'Search failed',
        error_detail: 'Search failed: {message}',
        empty: 'No results',
        empty_query: 'Try another query',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Search goes through the VRChat API. Run the app inside the Android host to search.',
        load_more: 'Load more',
        loading_more: 'Loading…',
        all_loaded: 'No more results',
        result_count: '{count} results',
        user: {
            friend: 'Friend',
            status_active: 'Online',
            status_join_me: 'Join me',
            status_ask_me: 'Ask me',
            status_busy: 'Busy',
            status_offline: 'Offline'
        },
        world: {
            author: 'Author',
            capacity: 'Capacity',
            occupants: 'Online',
            favorites: 'Favourites',
            heat: 'Heat',
            private: 'Private'
        },
        group: {
            members: 'Members',
            short_code: 'Short code',
            joined: 'Joined',
            open: 'Open'
        }
    }
};
