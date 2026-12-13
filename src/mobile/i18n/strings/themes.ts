/**
 * 主题页文案（第 5 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 文案口径照桌面 `view.themes.*` / `view.community_themes.*`；手机端新增的只有
 * 「背景图片只在桌面可用」的说明与「加载更多」这类触屏行。
 */
export const themesZhCN = {
    themes: {
        title: '主题',
        loading: '正在加载主题…',
        load_failed: '主题加载失败',
        catalog_failed: '社区主题列表加载失败',
        host_unavailable: '未连接宿主',
        host_unavailable_hint: '请确认应用在安卓宿主内运行后重试。',
        summary: {
            header: '当前主题',
            custom_css_on: '自定义 CSS 开启'
        },
        source: {
            built_in: '默认主题',
            built_in_description: '使用 VRCX_DLC0 默认亮色 / 暗色主题。',
            community: '社区主题',
            background_note: '背景图片主题需要选择本地文件夹，只在桌面端可用。'
        },
        mode: {
            label: '明暗模式',
            system: '跟随系统',
            light: '浅色',
            dark: '深色'
        },
        accent: {
            header: '强调色',
            custom: '自定义',
            hex_label: '十六进制色号',
            hex_invalid: '请输入 #RRGGBB 形式的色号',
            override_theme: '覆盖主题强调色',
            provided_by_theme: '由社区主题「{name}」提供',
            override_hint: '可能与主题配色不协调'
        },
        color: {
            default: '默认',
            blue: '胖次蓝',
            green: '早苗绿',
            orange: '地狱火橙',
            red: '飞鹰红',
            rose: '玫瑰红',
            violet: '罗兰紫',
            yellow: '咸蛋黄'
        },
        custom_css: {
            header: '自定义 CSS',
            status_on: '开启',
            status_off: '关闭',
            edit: '编辑',
            hide_editor: '收起编辑器',
            placeholder:
                ':root {\n  --vrcx-0-main-content-surface: transparent;\n}',
            apply: '应用自定义 CSS',
            disable: '禁用自定义 CSS',
            clear: '清空自定义 CSS'
        },
        community: {
            tabs: {
                all: '全部',
                installed: '已安装',
                updates: '可更新'
            },
            search_placeholder: '搜索主题',
            search_label: '搜索主题',
            clear_search: '清除搜索',
            status: {
                active: '已启用',
                installed: '已安装',
                update_available: '有更新',
                tested_with: '测试于 {version}',
                mode_switch: '支持明暗'
            },
            field: {
                name: '名称',
                version: '版本',
                tested_with: '测试版本',
                downloads: '下载量',
                accent_mode: '是否可自定义强调色'
            },
            value: {
                yes: '是',
                no: '否'
            },
            action: {
                install: '安装并启用',
                update: '更新',
                update_all: '全部更新',
                check_updates: '检查更新',
                view_on_github: '在 GitHub 查看',
                enable_theme: '启用主题',
                disable_theme: '禁用主题',
                delete_theme: '删除主题',
                contribute: '制作并提交主题',
                more: '更多操作',
                open_detail: '查看主题详情'
            },
            browse: {
                no_results: '没有符合搜索条件的主题。'
            },
            empty: '暂时没有可用的主题',
            empty_hint: '检查更新后会在此显示社区主题目录。',
            show_more: '加载更多',
            all_loaded: '已全部加载'
        },
        confirm: {
            delete_theme_title: '删除这个主题？',
            delete_theme_description: '主题将从此设备上移除。',
            delete_theme_confirm: '删除',
            clear_override_title: '清空自定义 CSS？',
            clear_override_description:
                '已保存的自定义 CSS 会被删除，且无法恢复。',
            clear_override_confirm: '清空'
        },
        feedback: {
            theme_enabled: '社区主题已启用。',
            theme_disabled: '社区主题已禁用。',
            theme_deleted: '已删除安装的主题。',
            theme_failed: '启用社区主题失败。',
            theme_updated: '社区主题已更新到 {version}。',
            update_failed: '更新社区主题失败。',
            all_updated: '社区主题已全部更新。',
            check_failed: '无法检查主题更新。',
            override_saved: '自定义 CSS 已应用。',
            override_disabled: '自定义 CSS 已禁用。',
            override_cleared: '自定义 CSS 已清空。',
            disable_failed: '更新社区主题设置失败。',
            source_failed: '更新主题设置失败。'
        }
    }
};

export const themesEn = {
    themes: {
        title: 'Themes',
        loading: 'Loading themes…',
        load_failed: 'Failed to load themes',
        catalog_failed: 'Failed to load the community theme list',
        host_unavailable: 'Not connected to the host',
        host_unavailable_hint:
            'Make sure the app runs inside the Android host and retry.',
        summary: {
            header: 'Current theme',
            custom_css_on: 'Custom CSS on'
        },
        source: {
            built_in: 'Default',
            built_in_description:
                "Use VRCX_DLC0's default light and dark themes.",
            community: 'Community theme',
            background_note:
                'Background image themes need a local folder picker and are only available on desktop.'
        },
        mode: {
            label: 'Appearance',
            system: 'System',
            light: 'Light',
            dark: 'Dark'
        },
        accent: {
            header: 'Accent color',
            custom: 'Custom',
            hex_label: 'Hex color',
            hex_invalid: 'Enter a color as #RRGGBB',
            override_theme: 'Override theme accent',
            provided_by_theme: 'Provided by the community theme “{name}”',
            override_hint: "Your accent may clash with the theme's colors"
        },
        color: {
            default: 'Neutral',
            blue: 'Blue',
            green: 'Green',
            orange: 'Orange',
            red: 'Red',
            rose: 'Rose',
            violet: 'Violet',
            yellow: 'Yellow'
        },
        custom_css: {
            header: 'Custom CSS',
            status_on: 'On',
            status_off: 'Off',
            edit: 'Edit',
            hide_editor: 'Hide editor',
            placeholder:
                ':root {\n  --vrcx-0-main-content-surface: transparent;\n}',
            apply: 'Apply custom CSS',
            disable: 'Disable custom CSS',
            clear: 'Clear custom CSS'
        },
        community: {
            tabs: {
                all: 'All',
                installed: 'Installed',
                updates: 'Updates'
            },
            search_placeholder: 'Search themes',
            search_label: 'Search themes',
            clear_search: 'Clear search',
            status: {
                active: 'Active',
                installed: 'Installed',
                update_available: 'Update available',
                tested_with: 'Tested with {version}',
                mode_switch: 'Light and dark'
            },
            field: {
                name: 'Name',
                version: 'Version',
                tested_with: 'Tested with',
                downloads: 'Downloads',
                accent_mode: 'Accent color customizable'
            },
            value: {
                yes: 'Yes',
                no: 'No'
            },
            action: {
                install: 'Install and enable',
                update: 'Update',
                update_all: 'Update all',
                check_updates: 'Check for updates',
                view_on_github: 'View on GitHub',
                enable_theme: 'Enable theme',
                disable_theme: 'Disable theme',
                delete_theme: 'Delete theme',
                contribute: 'Create and submit theme',
                more: 'More actions',
                open_detail: 'Open theme details'
            },
            browse: {
                no_results: 'No themes match your search.'
            },
            empty: 'No themes are available right now',
            empty_hint:
                'Check for updates to load the community theme catalog.',
            show_more: 'Load more',
            all_loaded: 'All loaded'
        },
        confirm: {
            delete_theme_title: 'Delete this theme?',
            delete_theme_description:
                'The theme will be removed from this device.',
            delete_theme_confirm: 'Delete',
            clear_override_title: 'Clear custom CSS?',
            clear_override_description:
                "Your saved custom CSS will be deleted. This can't be undone.",
            clear_override_confirm: 'Clear'
        },
        feedback: {
            theme_enabled: 'Community theme enabled.',
            theme_disabled: 'Community theme disabled.',
            theme_deleted: 'Installed theme deleted.',
            theme_failed: 'Failed to enable community theme.',
            theme_updated: 'Community theme updated to {version}.',
            update_failed: 'Failed to update community theme.',
            all_updated: 'Community themes updated.',
            check_failed: "Couldn't check for theme updates.",
            override_saved: 'Custom CSS applied.',
            override_disabled: 'Custom CSS disabled.',
            override_cleared: 'Custom CSS cleared.',
            disable_failed: 'Failed to update community theme settings.',
            source_failed: 'Failed to update theme settings.'
        }
    }
};
