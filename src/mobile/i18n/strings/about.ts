/**
 * 「关于」区块文案（移动端）。
 *
 * 口径与桌面「关于」对话框一致：标明 VRCX_DLC0 是 Map1en 的 **VRCX-0** 的改版、沿用同一份
 * GPL-3.0 许可证；功能链接一律指向我们自己的仓库，上游那条只作为署名。
 * 中英两份的键必须一一对应（`mobileStrings.ts` 按中文那份做类型）。
 */
export const aboutZhCN = {
    about: {
        fork_notice:
            'VRCX_DLC0 是 Map1en 的 VRCX-0 的改版，沿用同一份 GPL-3.0 许可证。',
        upstream_link: 'VRCX-0 项目主页',
        repository: '本项目仓库',
        issues: '问题反馈',
        releases: '版本发布',
        license: '许可证（GPL-3.0）',
        bundled_licenses: '第三方许可清单随安装包附带。',
        replay_onboarding: '重播新手向导'
    }
};

export const aboutEn = {
    about: {
        fork_notice:
            'VRCX_DLC0 is a modified edition of VRCX-0 by Map1en, released under the same GPL-3.0 license.',
        upstream_link: 'VRCX-0 on GitHub',
        repository: 'This project on GitHub',
        issues: 'Issues',
        releases: 'Releases',
        license: 'License (GPL-3.0)',
        bundled_licenses: 'Third-party notices ship with the app.',
        replay_onboarding: 'Replay the onboarding guide'
    }
};
