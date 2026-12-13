/**
 * 设置 · 界面页签（外观 / 显示 / 资料外观 / 用户颜色 / 用户弹窗）文案（第 5 波）。
 *
 * 由负责该页的代理在**自己的地盘内**填充；中英两份的键必须一一对应
 * （`mobileStrings.ts` 按中文那份做类型，漏键 / 多键都会在类型检查时暴露）。
 *
 * 插值用**单花括号** `{name}`：共用的 i18next 实例把插值定成单花括号
 * （`src/services/i18nService.ts`），写 `{{name}}` 会在界面上原样显示出来。
 *
 * 只写手机端真正生效的项：没有配置键 / 手机端不渲染的东西不画开关，也就没有文案
 * （主题入口、减少特效、无障碍版状态指示器、时间格式、ISO 日期格式）。
 */
export const settingsinterfaceZhCN = {
    settingsinterface: {
        title: '界面与显示',
        footer: '这些设置与桌面端共用同一份配置，修改后立即生效。',
        themes_title: '主题',
        themes_desc: '打开主题页，调整配色与外观。',
        reduced_motion_title: '减少特效',
        reduced_motion_desc:
            '关闭动画、过渡和背景模糊效果，改善低配置设备的性能。',
        accessible_status_title: '无障碍版状态指示器',
        accessible_status_desc: '除了使用颜色之外，也使用形状来区分状态。',
        time_format_title: '时间格式',
        time_format_desc: '影响动态、通知与资料页里时间的显示方式。',
        time_format_12: '12 小时制',
        time_format_24: '24 小时制',
        iso_date_title: '强制使用 ISO 时间格式',
        iso_date_desc: '日期统一按 ISO 8601 显示。',
        loading: '正在读取界面设置…',
        load_failed: '界面设置读取失败，请重试',
        save_failed: '保存失败，已恢复原值',
        host_unavailable: '未连接宿主，界面设置暂不可用。',
        retry: '重试'
    }
};

export const settingsinterfaceEn = {
    settingsinterface: {
        title: 'Interface & Display',
        footer: 'These settings share the same configuration as the desktop app and apply immediately.',
        themes_title: 'Themes',
        themes_desc: 'Open the themes page to adjust colors and appearance.',
        reduced_motion_title: 'Reduce Effects',
        reduced_motion_desc:
            'Turn off animations, transitions, and background blur for better performance on lower-end devices.',
        accessible_status_title: 'Accessible Status Indicators',
        accessible_status_desc:
            'Use shapes in addition to color to distinguish statuses.',
        time_format_title: 'Time Format',
        time_format_desc:
            'Applies to how times are shown in the feed, notifications, and profiles.',
        time_format_12: '12 Hour',
        time_format_24: '24 Hour',
        iso_date_title: 'Force ISO Date Format',
        iso_date_desc: 'Always show dates in ISO 8601 format.',
        loading: 'Loading interface settings…',
        load_failed: 'Failed to load interface settings. Please retry.',
        save_failed: 'Save failed. The previous value has been restored.',
        host_unavailable:
            'Host unavailable. Interface settings are not available.',
        retry: 'Retry'
    }
};
