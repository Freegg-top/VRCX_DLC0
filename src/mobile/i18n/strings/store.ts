/**
 * 商城页 + 免费物品提示文案（第 4 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 桌面这两块用的是 `view.tools.marketplace.*` / `dialog.free_store_item_dialog.*`
 * （在桌面 `translation` 命名空间里）；手机端命名空间 `mobile` 不回落，所以这里
 * 自带一份，键名与语义照桌面。
 */
export const storeZhCN = {
    store: {
        title: 'VRChat 商城',
        // 页签
        tab_shelves: '商店',
        tab_purchases: '购买记录',
        tab_transactions: '交易',
        tab_licensed: '已授权模型',
        // 工具条
        search_placeholder: '搜索商城',
        search_label: '搜索商城',
        search_clear: '清除搜索',
        refresh: '刷新',
        credits: '{credits}V',
        vrc_plus_pending: '正在确认账号的 VRC+ 状态，确认前不能购买',
        // 商品
        days_left: '剩 {days} 天',
        buy: '购买',
        owned: '已拥有',
        free: '免费',
        vrc_plus_price: 'VRC+ 价 {price}',
        detail_title: '商品详情',
        // 购买
        purchase_confirm_title: '确认购买',
        purchase_confirm:
            '确定用 {price} VRC Credits 购买「{name}」吗？VRC Credits 是用真钱购买的，购买后不可撤销。',
        purchase_confirm_ok: '确认购买',
        purchase_success: '购买成功',
        purchase_failed: '购买失败',
        // 状态
        loading: '正在读取商城…',
        failed_to_load: '商城读取失败',
        error: '商城刷新失败',
        empty: '这里没有在售商品',
        empty_search: '没有匹配的商品',
        host_unavailable: '未连接宿主',
        host_unavailable_hint: '商城数据来自后端；在安卓宿主内运行后即可显示。',
        show_more: '加载更多',
        all_loaded: '已全部显示',
        // 购买记录
        all_types: '全部类型',
        empty_purchases: '还没有购买记录',
        failed_to_load_purchases: '购买记录读取失败',
        gift: '礼物',
        inactive: '已失效',
        seller: '卖家 {name}',
        ends: '到期 {date}',
        // 交易记录
        empty_transactions: '还没有交易记录',
        failed_to_load_transactions: '交易记录读取失败',
        from: '来自',
        to: '发给',
        balance_after: '余额 {value}',
        // 已授权模型
        empty_licensed: '还没有已授权的模型',
        failed_to_load_licensed: '已授权模型读取失败',
        author: '作者 {name}'
    },
    freestore: {
        header: '免费商店物品',
        description: '这些免费物品现在可以在 VRChat 商店领取。',
        dont_show_again: '不再显示',
        close: '关闭',
        claim: '全部领取',
        claim_success: '已领取 {count} 件免费物品',
        claim_failed: '免费物品领取失败',
        // 设置开关（配置键 VRCX_freeStoreItemNotifications）
        settings_label: '免费物品提示',
        settings_desc: '登录后定期检查 VRChat 商店里的免费物品并提示领取。',
        settings_save_failed: '保存失败，请重试'
    }
};

export const storeEn = {
    store: {
        title: 'VRChat Store',
        // Tabs
        tab_shelves: 'Store',
        tab_purchases: 'Purchases',
        tab_transactions: 'Transactions',
        tab_licensed: 'Licensed',
        // Toolbar
        search_placeholder: 'Search store',
        search_label: 'Search store',
        search_clear: 'Clear search',
        refresh: 'Refresh',
        credits: '{credits}V',
        vrc_plus_pending:
            'Confirming the VRC+ status of this account; purchases are disabled until it is known',
        // Listings
        days_left: '{days}d left',
        buy: 'Buy',
        owned: 'Owned',
        free: 'Free',
        vrc_plus_price: 'VRC+ price {price}',
        detail_title: 'Item details',
        // Purchase
        purchase_confirm_title: 'Confirm purchase',
        purchase_confirm:
            'Purchase {name} for {price} VRC Credits? VRC Credits are purchased with real money and this purchase cannot be reversed.',
        purchase_confirm_ok: 'Buy now',
        purchase_success: 'Purchase successful',
        purchase_failed: 'Purchase failed',
        // States
        loading: 'Loading the store…',
        failed_to_load: "Couldn't load the store",
        error: 'Failed to refresh the store',
        empty: 'Nothing for sale here',
        empty_search: 'No matching items',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Store data comes from the backend. Run the app inside the Android host to see it.',
        show_more: 'Load more',
        all_loaded: 'All shown',
        // Purchases
        all_types: 'All types',
        empty_purchases: 'No purchases yet',
        failed_to_load_purchases: 'Failed to load purchases',
        gift: 'Gift',
        inactive: 'Inactive',
        seller: 'Seller {name}',
        ends: 'Ends {date}',
        // Transactions
        empty_transactions: 'No transactions yet',
        failed_to_load_transactions: 'Failed to load transactions',
        from: 'From',
        to: 'To',
        balance_after: 'Balance {value}',
        // Licensed avatars
        empty_licensed: 'No licensed avatars yet',
        failed_to_load_licensed: 'Failed to load licensed avatars',
        author: 'Author {name}'
    },
    freestore: {
        header: 'Free Store Items',
        description: 'These free items are available in the VRChat store.',
        dont_show_again: "Don't show this again",
        close: 'Close',
        claim: 'Claim All',
        claim_success: 'Claimed {count} free item(s)',
        claim_failed: "Couldn't claim the free items",
        // Settings switch (config key VRCX_freeStoreItemNotifications)
        settings_label: 'Free item notices',
        settings_desc:
            'Check the VRChat store for free items after signing in and prompt to claim them.',
        settings_save_failed: 'Failed to save, please retry'
    }
};
