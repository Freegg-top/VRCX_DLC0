// 新手向导的步骤数据 (纯数据, 不含渲染逻辑)。
//
// 结构沿用旧版 DLCXOnboardingDialog.vue 的六步骨架 (欢迎 → 功能 → 关注 → DLC →
// 数据共享 → 后台运行 + 完成), 内容按当前版本的实际功能重做, 并把 VRCX-0 原版
// 欢迎向导的四条 (玩家资料 / 右键菜单 / 自定义仪表板 / 快速搜索) 整体纳入第 2 步。
//
// 所有文案都走 dlcxOnboarding 命名空间 (onboardingI18n.ts), key 只在这里定义一次,
// 由 onboardingSteps.test.ts 校验三份 locale 全部命中。
//
// 另有一张条件步骤「从旧版导入数据」(LEGACY_IMPORT_STEP): 只有后端报
// detected && available (本机有可导入的旧版 VRCX 数据) 时才由 buildOnboardingSteps
// 插到最后一步之前; 没有旧数据的人看到的仍是原来的 11 步。

import {
    AlertTriangleIcon,
    BellIcon,
    BlocksIcon,
    CloudIcon,
    CompassIcon,
    FlameIcon,
    HistoryIcon,
    KeyRoundIcon,
    LayoutDashboardIcon,
    MousePointerClickIcon,
    NetworkIcon,
    ScanEyeIcon,
    SearchIcon,
    ShieldCheckIcon,
    UserRoundIcon,
    WaypointsIcon,
    type LucideIcon
} from 'lucide-react';

/** 示意配图种类 (纯装饰, 见 OnboardingIllustrations.tsx)。 */
export type OnboardingIllustrationVariant =
    | 'accountCluster'
    | 'focusAggregate'
    | 'cloudStatus'
    | 'watchSources'
    | 'reportingSwitches'
    | 'pageList';

export type OnboardingCardItem = {
    icon: LucideIcon;
    titleKey: string;
    descriptionKey: string;
};

export type OnboardingStepItem = {
    titleKey: string;
    descriptionKey: string;
};

export type OnboardingPointItem = {
    key: string;
    icon?: LucideIcon;
};

export type OnboardingBlock =
    | { kind: 'hero'; badgeKey: string; detailKey: string }
    | {
          kind: 'cards';
          items: readonly OnboardingCardItem[];
          /** 宽屏下的列数 (窄屏一律单列)。 */
          columns?: 2 | 3;
      }
    | { kind: 'steps'; items: readonly OnboardingStepItem[] }
    | {
          kind: 'callout';
          tone: 'default' | 'warning';
          icon: LucideIcon;
          titleKey: string;
          descriptionKey: string;
          points: readonly OnboardingPointItem[];
      }
    | { kind: 'note'; tone: 'info' | 'warning'; key: string }
    | { kind: 'illustration'; variant: OnboardingIllustrationVariant }
    | { kind: 'done'; titleKey: string; detailKey: string }
    /** 交互卡: 检测结果 + 导入按钮 + 「以后再说」(由 OnboardingDialog 直接渲染)。 */
    | { kind: 'legacyImport' };

export type OnboardingStep = {
    id: string;
    titleKey: string;
    descriptionKey: string;
    blocks: readonly OnboardingBlock[];
};

export const ONBOARDING_STEPS: readonly OnboardingStep[] = [
    {
        id: 'welcome',
        titleKey: 'welcome.title',
        descriptionKey: 'welcome.description',
        blocks: [
            {
                kind: 'hero',
                badgeKey: 'welcome.badge',
                detailKey: 'welcome.detail'
            }
        ]
    },
    {
        id: 'basics',
        titleKey: 'basics.title',
        descriptionKey: 'basics.description',
        blocks: [
            {
                kind: 'cards',
                items: [
                    {
                        icon: UserRoundIcon,
                        titleKey: 'basics.profile_title',
                        descriptionKey: 'basics.profile_description'
                    },
                    {
                        icon: MousePointerClickIcon,
                        titleKey: 'basics.context_menu_title',
                        descriptionKey: 'basics.context_menu_description'
                    },
                    {
                        icon: LayoutDashboardIcon,
                        titleKey: 'basics.dashboard_title',
                        descriptionKey: 'basics.dashboard_description'
                    },
                    {
                        icon: SearchIcon,
                        titleKey: 'basics.quick_search_title',
                        descriptionKey: 'basics.quick_search_description'
                    }
                ]
            }
        ]
    },
    {
        id: 'accounts',
        titleKey: 'accounts.title',
        descriptionKey: 'accounts.description',
        blocks: [
            { kind: 'illustration', variant: 'accountCluster' },
            {
                kind: 'cards',
                items: [
                    {
                        icon: UserRoundIcon,
                        titleKey: 'accounts.add_title',
                        descriptionKey: 'accounts.add_description'
                    },
                    {
                        icon: BellIcon,
                        titleKey: 'accounts.realtime_title',
                        descriptionKey: 'accounts.realtime_description'
                    },
                    {
                        icon: BlocksIcon,
                        titleKey: 'accounts.cluster_title',
                        descriptionKey: 'accounts.cluster_description'
                    },
                    {
                        icon: KeyRoundIcon,
                        titleKey: 'accounts.mode_title',
                        descriptionKey: 'accounts.mode_description'
                    }
                ]
            }
        ]
    },
    {
        id: 'focus',
        titleKey: 'focus.title',
        descriptionKey: 'focus.description',
        blocks: [
            { kind: 'illustration', variant: 'focusAggregate' },
            {
                kind: 'steps',
                items: [
                    {
                        titleKey: 'focus.step_focus_title',
                        descriptionKey: 'focus.step_focus_description'
                    },
                    {
                        titleKey: 'focus.step_merged_title',
                        descriptionKey: 'focus.step_merged_description'
                    },
                    {
                        titleKey: 'focus.step_card_title',
                        descriptionKey: 'focus.step_card_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'focus.note' }
        ]
    },
    {
        id: 'cloud',
        titleKey: 'cloud.title',
        descriptionKey: 'cloud.description',
        blocks: [
            { kind: 'illustration', variant: 'cloudStatus' },
            {
                kind: 'steps',
                items: [
                    {
                        titleKey: 'cloud.step_settings_title',
                        descriptionKey: 'cloud.step_settings_description'
                    },
                    {
                        titleKey: 'cloud.step_key_title',
                        descriptionKey: 'cloud.step_key_description'
                    },
                    {
                        titleKey: 'cloud.step_status_title',
                        descriptionKey: 'cloud.step_status_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'cloud.note' }
        ]
    },
    {
        id: 'push',
        titleKey: 'push.title',
        descriptionKey: 'push.description',
        blocks: [
            {
                kind: 'cards',
                columns: 3,
                items: [
                    {
                        icon: BellIcon,
                        titleKey: 'push.watch_title',
                        descriptionKey: 'push.watch_description'
                    },
                    {
                        icon: ShieldCheckIcon,
                        titleKey: 'push.block_title',
                        descriptionKey: 'push.block_description'
                    },
                    {
                        icon: ScanEyeIcon,
                        titleKey: 'push.trace_title',
                        descriptionKey: 'push.trace_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'push.note' }
        ]
    },
    {
        id: 'watch',
        titleKey: 'watch.title',
        descriptionKey: 'watch.description',
        blocks: [
            { kind: 'illustration', variant: 'watchSources' },
            {
                kind: 'steps',
                items: [
                    {
                        titleKey: 'watch.step_profile_title',
                        descriptionKey: 'watch.step_profile_description'
                    },
                    {
                        titleKey: 'watch.step_form_title',
                        descriptionKey: 'watch.step_form_description'
                    },
                    {
                        titleKey: 'watch.step_source_title',
                        descriptionKey: 'watch.step_source_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'watch.note' }
        ]
    },
    {
        id: 'lookup',
        titleKey: 'lookup.title',
        descriptionKey: 'lookup.description',
        blocks: [
            {
                kind: 'cards',
                columns: 3,
                items: [
                    {
                        icon: SearchIcon,
                        titleKey: 'lookup.targets_title',
                        descriptionKey: 'lookup.targets_description'
                    },
                    {
                        icon: CloudIcon,
                        titleKey: 'lookup.history_title',
                        descriptionKey: 'lookup.history_description'
                    },
                    {
                        icon: HistoryIcon,
                        titleKey: 'lookup.backfill_title',
                        descriptionKey: 'lookup.backfill_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'lookup.note' }
        ]
    },
    {
        id: 'sharing',
        titleKey: 'sharing.title',
        descriptionKey: 'sharing.description',
        blocks: [
            { kind: 'illustration', variant: 'reportingSwitches' },
            {
                kind: 'callout',
                tone: 'default',
                icon: ShieldCheckIcon,
                titleKey: 'sharing.off_title',
                descriptionKey: 'sharing.off_description',
                points: [
                    { key: 'sharing.point_default' },
                    { key: 'sharing.point_public' },
                    { key: 'sharing.point_discovery' },
                    { key: 'sharing.point_hidden' },
                    { key: 'sharing.point_settings' }
                ]
            }
        ]
    },
    {
        id: 'pages',
        titleKey: 'pages.title',
        descriptionKey: 'pages.description',
        blocks: [
            { kind: 'illustration', variant: 'pageList' },
            {
                kind: 'cards',
                items: [
                    {
                        icon: CompassIcon,
                        titleKey: 'pages.explore_title',
                        descriptionKey: 'pages.explore_description'
                    },
                    {
                        icon: FlameIcon,
                        titleKey: 'pages.hot_worlds_title',
                        descriptionKey: 'pages.hot_worlds_description'
                    },
                    {
                        icon: NetworkIcon,
                        titleKey: 'pages.friend_network_title',
                        descriptionKey: 'pages.friend_network_description'
                    },
                    {
                        icon: WaypointsIcon,
                        titleKey: 'pages.mutual_title',
                        descriptionKey: 'pages.mutual_description'
                    },
                    {
                        icon: LayoutDashboardIcon,
                        titleKey: 'pages.friend_worlds_title',
                        descriptionKey: 'pages.friend_worlds_description'
                    }
                ]
            }
        ]
    },
    {
        id: 'background',
        titleKey: 'background.title',
        descriptionKey: 'background.description',
        blocks: [
            {
                kind: 'callout',
                tone: 'warning',
                icon: AlertTriangleIcon,
                titleKey: 'background.warning_title',
                descriptionKey: 'background.warning_description',
                points: [
                    { key: 'background.point_local' },
                    { key: 'background.point_cloud', icon: CloudIcon }
                ]
            },
            {
                kind: 'done',
                titleKey: 'background.done_title',
                detailKey: 'background.done_detail'
            }
        ]
    }
];

/** 进度点 / 计数器 / 翻页都用这一份长度 (不含可选的旧版导入步骤)。 */
export const ONBOARDING_STEP_COUNT = ONBOARDING_STEPS.length;

/** 步骤 id → 下标 (测试与深链用)。 */
export function getOnboardingStepIndex(id: string): number {
    return ONBOARDING_STEPS.findIndex((step) => step.id === id);
}

/** 条件步骤「从旧版导入数据」的 id。 */
export const LEGACY_IMPORT_STEP_ID = 'legacyImport';

/**
 * 「从旧版导入数据」: 只在检测到可导入的旧版 VRCX 数据时出现。
 *
 * 三件必须说清的事各占一条编号说明: 两版可并存 / 导入是拷贝 / 先导入再卸载旧版。
 */
export const LEGACY_IMPORT_STEP: OnboardingStep = {
    id: LEGACY_IMPORT_STEP_ID,
    titleKey: 'legacy_import.title',
    descriptionKey: 'legacy_import.description',
    blocks: [
        { kind: 'legacyImport' },
        {
            kind: 'steps',
            items: [
                {
                    titleKey: 'legacy_import.point_coexist_title',
                    descriptionKey: 'legacy_import.point_coexist_description'
                },
                {
                    titleKey: 'legacy_import.point_copy_title',
                    descriptionKey: 'legacy_import.point_copy_description'
                },
                {
                    titleKey: 'legacy_import.point_order_title',
                    descriptionKey: 'legacy_import.point_order_description'
                }
            ]
        },
        { kind: 'note', tone: 'info', key: 'legacy_import.note' }
    ]
};

/**
 * 实际渲染用的步骤表: 有旧数据时把导入步骤插到最后一步 (收尾的「开始使用」) 之前,
 * 没有旧数据就是原来的 11 步 —— 不给所有人多一步。
 */
export function buildOnboardingSteps(
    includeLegacyImport: boolean
): readonly OnboardingStep[] {
    if (!includeLegacyImport) {
        return ONBOARDING_STEPS;
    }
    const lastIndex = ONBOARDING_STEPS.length - 1;
    return [
        ...ONBOARDING_STEPS.slice(0, lastIndex),
        LEGACY_IMPORT_STEP,
        ONBOARDING_STEPS[lastIndex]
    ];
}
