/**
 * 收藏页（三种收藏 + 分组 + 导入）文案（第 4 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 */
export const favoritesZhCN = {
    favorites: {
        title: '收藏',
        kind_label: '收藏类别',
        kind: {
            world: '世界',
            avatar: '模型',
            friend: '好友'
        },
        // 搜索 / 排序
        search_placeholder: '搜索收藏（至少 3 个字符）',
        search_label: '搜索收藏',
        search_clear: '清空搜索',
        search_mode_name: '按名称',
        search_mode_tag: '按标签',
        sort: {
            name: '按名称',
            date: '按收藏时间',
            players: '按在线人数',
            custom: '自定义顺序'
        },
        refresh: '刷新收藏',
        open_import: '粘贴列表导入',
        // 状态
        loading: '正在读取收藏…',
        loading_detail: '读取详情中…',
        empty: '这个分组还没有收藏',
        empty_search: '没有匹配的收藏',
        host_unavailable: '未连接宿主',
        host_unavailable_hint: '收藏数据来自后端；在安卓宿主内运行后即可显示。',
        show_more: '加载更多',
        all_loaded: '已全部显示（{count}）',
        // 分组
        group: {
            remote_section: 'VRChat 收藏',
            local_section: '本地收藏',
            history_section: '本地历史',
            manage: '管理分组',
            empty: '这个账号还没有收藏分组',
            empty_remote: '没有 VRChat 收藏分组',
            empty_local: '没有本地分组'
        },
        // 分组管理面板
        manage: {
            title: '管理分组',
            new_local_group: '新建本地分组',
            new_group_placeholder: '分组名称',
            create: '新建',
            rename: '重命名',
            save: '保存',
            delete: '删除',
            clear: '清空',
            move_up: '上移',
            move_down: '下移',
            visibility: '切换可见性',
            visibility_public: '公开',
            visibility_friends: '好友可见',
            visibility_private: '私密',
            group_count: '{count} 个收藏',
            group_count_capacity: '{count}/{capacity}'
        },
        // 条目
        item: {
            actions: '更多操作',
            open_detail: '查看详情',
            move: '移到别的分组',
            remove: '移出收藏',
            move_to_top: '置顶',
            move_to_bottom: '置底'
        },
        badge: {
            private: '私密',
            deleted: '已删除',
            unavailable: '详情不可用',
            players: '{count} 人在玩'
        },
        friend: {
            not_friend: '不是好友'
        },
        history: {
            group: '本地历史'
        },
        detail: {
            world_deleted: '这个世界已被删除',
            world_unavailable: '世界详情不可用',
            avatar_unavailable: '模型详情不可用'
        },
        fallback: {
            user: '未知用户',
            world: '未知世界',
            avatar: '未知模型',
            group: '收藏'
        },
        // 多选
        selection: {
            enter: '多选',
            exit: '退出多选',
            count: '已选 {count} 项',
            select_all: '全选',
            deselect_all: '取消全选',
            move: '移动',
            copy: '复制',
            bulk_remove: '移出收藏'
        },
        transfer: {
            title_move: '移动到',
            title_copy: '复制到',
            empty: '没有可选的目标分组'
        },
        // 二次确认
        confirm: {
            cannot_undo: '这个操作无法撤销。',
            bulk_remove_title: '移出 {count} 个收藏',
            remove_local_title: '移出本地收藏',
            remove_remote_title: '取消 VRChat 收藏',
            remove_description: '把「{name}」从「{group}」移出。',
            delete_group_title: '删除本地分组',
            delete_group_description: '删除分组「{name}」及其中的收藏。',
            clear_group_title: '清空收藏分组',
            clear_group_description: '把这个分组里的收藏全部移出。',
            clear_history_title: '清空本地历史',
            clear_history_description: '清空这个账号的模型本地历史。'
        },
        action: {
            remove: '移出',
            delete: '删除',
            clear: '清空'
        },
        // 动作结果
        notice: {
            dismiss: '知道了',
            refreshed: '收藏已刷新',
            local_removed: '已移出本地收藏',
            remote_removed: '已取消 VRChat 收藏',
            bulk_removed: '已移出 {count} 个收藏',
            bulk_removed_partial: '成功 {succeeded} 个，失败 {failed} 个',
            moved: '已移动 {count} 个收藏',
            copied: '已复制 {count} 个收藏',
            transfer_partial: '成功 {succeeded} 个，失败 {failed} 个',
            transfer_restored: '{count} 个移动失败，已放回原分组',
            transfer_local_fallback: '{count} 个已保存到本地兜底分组',
            transfer_source_delete_failed:
                '{count} 个已加入目标分组，但原分组删除失败',
            transfer_skipped: '{count} 个目标分组里已经有了',
            group_created: '已新建本地分组',
            group_renamed: '已重命名分组',
            group_deleted: '已删除本地分组',
            group_order_saved: '分组顺序已保存',
            remote_group_renamed: 'VRChat 分组已重命名',
            remote_group_visibility: '分组可见性已更新',
            remote_group_cleared: '分组已清空',
            avatar_history_cleared: '本地历史已清空',
            order_saved: '顺序已保存'
        },
        error: {
            load_failed: '读取收藏失败',
            remove_failed: '移出收藏失败',
            group_name_exists: '分组「{name}」已存在',
            group_create_failed: '新建本地分组失败',
            group_rename_failed: '重命名分组失败',
            group_delete_failed: '删除本地分组失败',
            group_order_failed: '保存分组顺序失败',
            remote_group_rename_failed: '重命名 VRChat 分组失败',
            remote_group_visibility_failed: '修改分组可见性失败',
            remote_group_clear_failed: '清空分组失败',
            avatar_history_clear_failed: '清空本地历史失败',
            order_failed: '保存顺序失败'
        },
        // 「添加到收藏」可复用按钮
        toggle: {
            favorite: '收藏',
            favorited: '已收藏',
            sheet_title: '添加到收藏',
            unavailable: '当前无法读取收藏状态',
            remote_section: 'VRChat 收藏',
            local_section: '本地收藏',
            new_local_group: '新建分组',
            remove_all: '取消全部收藏',
            added: '已加入收藏',
            removed: '已取消收藏',
            moved: '已移到新的分组',
            local_added: '已加入本地收藏',
            local_removed: '已从本地收藏移出',
            failed: '收藏操作失败',
            add_failed: '加入收藏失败',
            remove_failed: '取消收藏失败',
            local_add_failed: '加入本地收藏失败',
            local_remove_failed: '从本地收藏移出失败',
            move_failed_restored: '移动失败，已放回原来的分组',
            move_failed_not_restored: '移动失败，且没能放回原来的分组'
        },
        // 粘贴列表导入
        import: {
            description:
                '粘贴导出的 id 列表，先处理成表格，再导入到 VRChat 或本地收藏分组。',
            placeholder: '在这里粘贴 id 列表',
            detected_count: '检测到 {count} 个新 id',
            process: '处理列表',
            status_processing: '正在解析',
            status_importing: '正在导入',
            errors: '部分条目处理失败',
            clear_errors: '清空错误',
            open: '查看详情',
            exclude: '从列表里去掉',
            import_to: '导入到',
            vrchat: 'VRChat',
            local: '本地',
            no_groups: '这个账号没有可选的分组',
            clear_table: '清空表格',
            import: '导入',
            empty: {
                world: '还没有解析出世界',
                avatar: '还没有解析出模型',
                friend: '还没有解析出好友'
            }
        }
    }
};

export const favoritesEn = {
    favorites: {
        title: 'Favorites',
        kind_label: 'Favorite kind',
        kind: {
            world: 'Worlds',
            avatar: 'Avatars',
            friend: 'Friends'
        },
        // Search / sort
        search_placeholder: 'Search favorites (3+ characters)',
        search_label: 'Search favorites',
        search_clear: 'Clear search',
        search_mode_name: 'By name',
        search_mode_tag: 'By tag',
        sort: {
            name: 'By name',
            date: 'By date',
            players: 'By players',
            custom: 'Custom order'
        },
        refresh: 'Refresh favorites',
        open_import: 'Import from pasted list',
        // States
        loading: 'Loading favorites…',
        loading_detail: 'Loading details…',
        empty: 'This group has no favorites yet',
        empty_search: 'No matching favorites',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Favorites come from the backend. Run the app inside the Android host to see them.',
        show_more: 'Load more',
        all_loaded: 'All shown ({count})',
        // Groups
        group: {
            remote_section: 'VRChat favorites',
            local_section: 'Local favorites',
            history_section: 'Local history',
            manage: 'Manage groups',
            empty: 'This account has no favorite groups yet',
            empty_remote: 'No VRChat favorite groups',
            empty_local: 'No local groups'
        },
        // Group management sheet
        manage: {
            title: 'Manage groups',
            new_local_group: 'New local group',
            new_group_placeholder: 'Group name',
            create: 'Create',
            rename: 'Rename',
            save: 'Save',
            delete: 'Delete',
            clear: 'Clear',
            move_up: 'Move up',
            move_down: 'Move down',
            visibility: 'Change visibility',
            visibility_public: 'Public',
            visibility_friends: 'Friends',
            visibility_private: 'Private',
            group_count: '{count} favorites',
            group_count_capacity: '{count}/{capacity}'
        },
        // Items
        item: {
            actions: 'More actions',
            open_detail: 'Open details',
            move: 'Move to another group',
            remove: 'Remove from favorites',
            move_to_top: 'Move to top',
            move_to_bottom: 'Move to bottom'
        },
        badge: {
            private: 'Private',
            deleted: 'Deleted',
            unavailable: 'Details unavailable',
            players: '{count} playing'
        },
        friend: {
            not_friend: 'Not a friend'
        },
        history: {
            group: 'Local history'
        },
        detail: {
            world_deleted: 'This world was deleted',
            world_unavailable: 'World details unavailable',
            avatar_unavailable: 'Avatar details unavailable'
        },
        fallback: {
            user: 'Unknown user',
            world: 'Unknown world',
            avatar: 'Unknown avatar',
            group: 'Favorites'
        },
        // Multi-select
        selection: {
            enter: 'Select',
            exit: 'Exit selection',
            count: '{count} selected',
            select_all: 'Select all',
            deselect_all: 'Deselect all',
            move: 'Move',
            copy: 'Copy',
            bulk_remove: 'Remove'
        },
        transfer: {
            title_move: 'Move to',
            title_copy: 'Copy to',
            empty: 'No target groups available'
        },
        // Confirmations
        confirm: {
            cannot_undo: 'This action cannot be undone.',
            bulk_remove_title: 'Remove {count} favorites',
            remove_local_title: 'Remove local favorite',
            remove_remote_title: 'Remove VRChat favorite',
            remove_description: 'Remove “{name}” from “{group}”.',
            delete_group_title: 'Delete local group',
            delete_group_description:
                'Delete the group “{name}” and the favorites in it.',
            clear_group_title: 'Clear favorite group',
            clear_group_description: 'Remove every favorite from this group.',
            clear_history_title: 'Clear local history',
            clear_history_description:
                'Clear the avatar history of this account.'
        },
        action: {
            remove: 'Remove',
            delete: 'Delete',
            clear: 'Clear'
        },
        // Action results
        notice: {
            dismiss: 'Got it',
            refreshed: 'Favorites refreshed',
            local_removed: 'Removed from local favorites',
            remote_removed: 'VRChat favorite removed',
            bulk_removed: 'Removed {count} favorites',
            bulk_removed_partial: '{succeeded} succeeded, {failed} failed',
            moved: 'Moved {count} favorites',
            copied: 'Copied {count} favorites',
            transfer_partial: '{succeeded} succeeded, {failed} failed',
            transfer_restored:
                '{count} could not be moved and were restored to the source group',
            transfer_local_fallback:
                '{count} were saved to the local fallback group',
            transfer_source_delete_failed:
                '{count} were added to the target but not removed from the source',
            transfer_skipped: '{count} were already in the target group',
            group_created: 'Local group created',
            group_renamed: 'Group renamed',
            group_deleted: 'Local group deleted',
            group_order_saved: 'Group order saved',
            remote_group_renamed: 'VRChat group renamed',
            remote_group_visibility: 'Group visibility updated',
            remote_group_cleared: 'Group cleared',
            avatar_history_cleared: 'Local history cleared',
            order_saved: 'Order saved'
        },
        error: {
            load_failed: 'Failed to load favorites',
            remove_failed: 'Failed to remove favorite',
            group_name_exists: 'Group “{name}” already exists',
            group_create_failed: 'Failed to create the local group',
            group_rename_failed: 'Failed to rename the group',
            group_delete_failed: 'Failed to delete the local group',
            group_order_failed: 'Failed to save the group order',
            remote_group_rename_failed: 'Failed to rename the VRChat group',
            remote_group_visibility_failed:
                'Failed to change the group visibility',
            remote_group_clear_failed: 'Failed to clear the group',
            avatar_history_clear_failed: 'Failed to clear the local history',
            order_failed: 'Failed to save the order'
        },
        // Reusable "add to favorites" button
        toggle: {
            favorite: 'Favorite',
            favorited: 'Favorited',
            sheet_title: 'Add to favorites',
            unavailable: 'Favorite state is not available right now',
            remote_section: 'VRChat favorites',
            local_section: 'Local favorites',
            new_local_group: 'New group',
            remove_all: 'Remove from all favorites',
            added: 'Added to favorites',
            removed: 'Removed from favorites',
            moved: 'Moved to the new group',
            local_added: 'Added to local favorites',
            local_removed: 'Removed from local favorites',
            failed: 'Favorite action failed',
            add_failed: 'Failed to add to favorites',
            remove_failed: 'Failed to remove from favorites',
            local_add_failed: 'Failed to add to local favorites',
            local_remove_failed: 'Failed to remove from local favorites',
            move_failed_restored: 'Move failed; restored to the previous group',
            move_failed_not_restored:
                'Move failed and could not be restored to the previous group'
        },
        // Paste-list import
        import: {
            description:
                'Paste an exported id list, process it into a table, then import it into a VRChat or local favorite group.',
            placeholder: 'Paste the id list here',
            detected_count: '{count} new ids detected',
            process: 'Process list',
            status_processing: 'Processing',
            status_importing: 'Importing',
            errors: 'Some entries failed',
            clear_errors: 'Clear errors',
            open: 'Open details',
            exclude: 'Exclude from the list',
            import_to: 'Import to',
            vrchat: 'VRChat',
            local: 'Local',
            no_groups: 'This account has no groups to choose from',
            clear_table: 'Clear table',
            import: 'Import',
            empty: {
                world: 'No worlds parsed yet',
                avatar: 'No avatars parsed yet',
                friend: 'No friends parsed yet'
            }
        }
    }
};
