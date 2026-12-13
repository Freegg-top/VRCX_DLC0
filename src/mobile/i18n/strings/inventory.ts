/**
 * 物品栏页文案（第 4 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 文案口径照桌面 `dialog.inventory.*` / `view.tools.prints_*` / `empty_state.prints_*`
 * （中文取自 `src/localization/zh-CN.json`，英文取自 `en.json`），只换成手机端的
 * 触屏说法；桌面没有的（筛选 / 选择模式 / 详情抽屉）是手机端新增的界面文案。
 */
export const inventoryZhCN = {
    inventory: {
        title: '物品栏',
        // 分类（桌面 `CATEGORY_ORDER` + 拍立得）
        category_emojis: '表情符号',
        category_stickers: '贴纸',
        category_items: '物品',
        category_cosmetics: '装饰',
        category_prints: '拍立得',
        // 子页签（桌面 `CATEGORY_DEFINITIONS[*].tabs`）
        tab_custom: '自定义',
        tab_exclusive: '限定',
        tab_archived: '已归档',
        tab_all_items: '全部物品',
        tab_profile_decorations: '个人资料装饰',
        tab_drones: '无人机',
        tab_portals: '传送门',
        tab_warp_effects: '传送特效',
        tab_loading_screens: '加载画面',
        tab_prints_all: '全部',
        tab_prints_favorites: '已收藏',
        tab_prints_others: '未收藏',
        // 工具条
        refresh: '刷新',
        search_placeholder: '筛选已加载的内容',
        search_clear: '清除筛选',
        select: '选择',
        selection_done: '完成',
        // 状态
        loading: '正在读取物品栏…',
        loading_more: '正在加载更多…',
        error: '物品栏加载失败',
        empty_title: '暂无物品',
        empty_description: '刷新此分类以加载可用物品。',
        empty_prints_title: '还没有拍立得',
        empty_prints_description: '在 VRChat 里拍摄的拍立得会出现在这里。',
        empty_search: '没有匹配的条目',
        empty_favorites: '还没有收藏的拍立得',
        host_unavailable: '未连接宿主',
        host_unavailable_hint:
            '物品栏数据来自后端；在安卓宿主内运行后即可显示。',
        no_account: '没有可用的账号',
        no_account_hint: '登录一个 VRChat 账号后即可查看物品栏。',
        show_more: '加载更多',
        all_loaded: '已全部显示',
        loaded_count: '已加载 {count} 项',
        // 徽标 / 类型
        type_icon_frame: '头像框',
        type_profile_effect: '个人资料特效',
        type_nameplate_effect: '名牌主题',
        badge_archived: '已归档',
        badge_equipped: '已装备',
        badge_favorite: '已收藏',
        unit_fps: 'fps',
        unit_frames: '帧',
        // 动作
        action_archive: '归档',
        action_unarchive: '取消归档',
        action_consume_bundle: '拆开',
        action_equip: '装备',
        action_unequip: '卸下',
        action_favorite: '收藏拍立得',
        action_unfavorite: '取消收藏拍立得',
        action_delete: '删除',
        action_delete_print: '删除拍立得',
        action_more: '更多操作',
        action_preview: '查看大图',
        action_detail: '查看详情',
        // 动作结果
        notice_archived: '物品已归档',
        notice_unarchived: '物品已恢复',
        notice_bundle_consumed: '已使用库存礼包',
        notice_equipped: '个人资料装饰已装备',
        notice_unequipped: '个人资料装饰已卸下',
        notice_print_deleted: '已删除拍立得照片',
        notice_file_deleted: '已删除媒体项目',
        notice_favorited: '已收藏拍立得',
        notice_unfavorited: '已取消收藏拍立得',
        notice_bulk_favorited: '已收藏 {count} 张拍立得。',
        notice_bulk_unfavorited: '已取消收藏 {count} 张拍立得。',
        notice_bulk_deleted: '已删除 {count} 项。',
        notice_bulk_delete_partial: '已删除 {succeeded} 项，{failed} 项失败。',
        notice_bulk_delete_cancelled: '已取消删除，已删除 {count} 项。',
        notice_favorite_skipped:
            '有 {count} 张拍立得未能收藏，上限为 {max} 张。',
        error_archive: '更新库存物品失败',
        error_consume_bundle: '使用库存礼包失败',
        error_profile_decoration: '更新个人资料装饰失败',
        error_delete_print: '删除拍立得失败',
        error_delete_file: '删除媒体项目失败',
        error_print_favorite: '更新拍立得收藏状态失败',
        error_favorite_limit: '当前自动删除上限下最多可收藏 {max} 张拍立得。',
        // 确认
        confirm_delete_print_title: '删除拍立得照片',
        confirm_delete_print_description: '此操作无法撤销。',
        confirm_delete_file_title: '删除 {value} 项目',
        confirm_delete_file_description: '此操作无法撤销。',
        confirm_delete_bulk_title: '删除选中的 {count} 项？',
        confirm_delete_bulk_locked:
            '其中 {count} 项已收藏，将被跳过。此操作无法撤销。',
        confirm_delete_bulk_description: '此操作无法撤销。',
        confirm_cancel: '取消',
        confirm_delete: '删除',
        // 拍立得提示
        print_delete_locked_favorite: '已收藏，取消收藏后才能删除',
        print_favorite_warning:
            '已收藏 {favorites} 张拍立得，超出收藏上限（{max} 张）{over} 张。自动删除不会移除已收藏的拍立得。',
        print_cleanup_deleted:
            '已自动删除 {count} 张旧拍立得。当前剩余 {remaining} 张拍立得。',
        print_cleanup_warning:
            '已收藏的拍立得占满了列表，自动删除无法降到设定上限以下。当前剩余 {remaining} 张拍立得。',
        print_count: '{count}/64',
        // 详情
        detail_title: '详情',
        detail_loading: '正在读取详情…',
        detail_error: '读取详情失败',
        detail_name: '名称',
        detail_description: '描述',
        detail_type: '类型',
        detail_id: 'ID',
        detail_created: '获得时间',
        detail_expiry: '过期时间',
        detail_holder: '持有者',
        detail_flags: '标记',
        detail_equip_slot: '装备栏位',
        detail_creator: '创作者',
        detail_template: '模板',
        detail_template_name: '模板名称',
        detail_template_description: '模板描述',
        detail_print_note: '备注',
        detail_print_world: '世界',
        detail_print_author: '作者',
        detail_print_time: '拍摄时间',
        detail_print_id: '拍立得 ID',
        // 选择模式（拍立得批量）
        selection_selected: '已选 {count} 项',
        selection_select_all: '全选',
        selection_clear: '取消选择',
        selection_favorite: '收藏',
        selection_unfavorite: '取消收藏',
        selection_delete: '删除',
        selection_deleting: '正在删除 {done}/{total}',
        selection_cancel: '取消删除'
    }
};

export const inventoryEn = {
    inventory: {
        title: 'Inventory',
        // Categories (desktop `CATEGORY_ORDER` + prints)
        category_emojis: 'Emojis',
        category_stickers: 'Stickers',
        category_items: 'Items',
        category_cosmetics: 'Cosmetics',
        category_prints: 'Prints',
        // Sub tabs (desktop `CATEGORY_DEFINITIONS[*].tabs`)
        tab_custom: 'Custom',
        tab_exclusive: 'Exclusive',
        tab_archived: 'Archived',
        tab_all_items: 'All Items',
        tab_profile_decorations: 'Profile Decorations',
        tab_drones: 'Drones',
        tab_portals: 'Portals',
        tab_warp_effects: 'Warp Effects',
        tab_loading_screens: 'Loading Screens',
        tab_prints_all: 'All',
        tab_prints_favorites: 'Favorites',
        tab_prints_others: 'Not favorited',
        // Toolbar
        refresh: 'Refresh',
        search_placeholder: 'Filter loaded items',
        search_clear: 'Clear filter',
        select: 'Select',
        selection_done: 'Done',
        // States
        loading: 'Loading inventory…',
        loading_more: 'Loading more…',
        error: 'Failed to load inventory',
        empty_title: 'No items loaded',
        empty_description: 'Refresh this section to load available items.',
        empty_prints_title: 'No VRChat Prints yet',
        empty_prints_description:
            'Prints you create in VRChat will appear here.',
        empty_search: 'No matching entries',
        empty_favorites: 'No favorite prints yet',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Inventory data comes from the backend. Run the app inside the Android host to see it.',
        no_account: 'No account available',
        no_account_hint: 'Sign in to a VRChat account to see the inventory.',
        show_more: 'Load more',
        all_loaded: 'All shown',
        loaded_count: '{count} loaded',
        // Badges / types
        type_icon_frame: 'Icon Frame',
        type_profile_effect: 'Profile Effect',
        type_nameplate_effect: 'Nameplate Theme',
        badge_archived: 'Archived',
        badge_equipped: 'Equipped',
        badge_favorite: 'Favorite',
        unit_fps: 'fps',
        unit_frames: 'frames',
        // Actions
        action_archive: 'Archive',
        action_unarchive: 'Unarchive',
        action_consume_bundle: 'Open',
        action_equip: 'Equip',
        action_unequip: 'Unequip',
        action_favorite: 'Favorite print',
        action_unfavorite: 'Remove print favorite',
        action_delete: 'Delete',
        action_delete_print: 'Delete print',
        action_more: 'More actions',
        action_preview: 'View image',
        action_detail: 'View details',
        // Action results
        notice_archived: 'Item archived',
        notice_unarchived: 'Item restored',
        notice_bundle_consumed: 'Bundle opened',
        notice_equipped: 'Profile decoration equipped',
        notice_unequipped: 'Profile decoration unequipped',
        notice_print_deleted: 'Print deleted',
        notice_file_deleted: 'Media item deleted',
        notice_favorited: 'Print favorited',
        notice_unfavorited: 'Print unfavorited',
        notice_bulk_favorited: 'Favorited {count} print(s).',
        notice_bulk_unfavorited: 'Unfavorited {count} print(s).',
        notice_bulk_deleted: 'Deleted {count} item(s).',
        notice_bulk_delete_partial:
            'Deleted {succeeded} item(s), {failed} failed.',
        notice_bulk_delete_cancelled:
            'Delete cancelled, {count} item(s) deleted.',
        notice_favorite_skipped:
            '{count} print(s) were not favorited. The limit is {max}.',
        error_archive: 'Failed to update inventory item',
        error_consume_bundle: "Couldn't open the bundle",
        error_profile_decoration: 'Failed to update profile decoration',
        error_delete_print: 'Failed to delete print',
        error_delete_file: 'Failed to delete media item',
        error_print_favorite: 'Failed to update print favorite',
        error_favorite_limit:
            'You can favorite up to {max} print(s) with the current auto-delete limit.',
        // Confirm
        confirm_delete_print_title: 'Delete print',
        confirm_delete_print_description: 'This action cannot be undone.',
        confirm_delete_file_title: 'Delete {value} item',
        confirm_delete_file_description: 'This action cannot be undone.',
        confirm_delete_bulk_title: 'Delete {count} item(s)?',
        confirm_delete_bulk_locked:
            '{count} favorite item(s) will be skipped. This action cannot be undone.',
        confirm_delete_bulk_description: 'This action cannot be undone.',
        confirm_cancel: 'Cancel',
        confirm_delete: 'Delete',
        // Print notices
        print_delete_locked_favorite: 'Favorited - unfavorite to delete',
        print_favorite_warning:
            '{favorites} favorite print(s) exceed the favorite limit of {max} by {over}. Auto-delete will not remove favorite prints.',
        print_cleanup_deleted:
            'Auto-deleted {count} old print(s). {remaining} print(s) remain.',
        print_cleanup_warning:
            'Auto-delete could not get below the configured limit because favorite prints are filling the list. {remaining} print(s) remain.',
        print_count: '{count}/64',
        // Detail
        detail_title: 'Details',
        detail_loading: 'Loading details…',
        detail_error: 'Failed to load details',
        detail_name: 'Name',
        detail_description: 'Description',
        detail_type: 'Type',
        detail_id: 'ID',
        detail_created: 'Acquired',
        detail_expiry: 'Expires',
        detail_holder: 'Holder',
        detail_flags: 'Flags',
        detail_equip_slot: 'Equip slot',
        detail_creator: 'Creator',
        detail_template: 'Template',
        detail_template_name: 'Template name',
        detail_template_description: 'Template description',
        detail_print_note: 'Note',
        detail_print_world: 'World',
        detail_print_author: 'Author',
        detail_print_time: 'Taken at',
        detail_print_id: 'Print ID',
        // Selection mode (bulk prints)
        selection_selected: '{count} selected',
        selection_select_all: 'Select all',
        selection_clear: 'Clear selection',
        selection_favorite: 'Favorite',
        selection_unfavorite: 'Unfavorite',
        selection_delete: 'Delete',
        selection_deleting: 'Deleting {done}/{total}',
        selection_cancel: 'Cancel delete'
    }
};
