// 手机端新手向导的步骤数据（纯数据，不含渲染逻辑）。
//
// 与桌面 `features/onboarding/onboardingSteps.ts` 的关系：**机制照搬，内容重写**。
// 桌面的步骤讲的是托盘 / 窗口 / 右键菜单 / 旧版 VRCX 导入 / VR 叠加层 / 云端卡密，
// 这些在安卓上都不成立；这里只写 `src/mobile` 里真实存在的页面与区块：
// 底部五个标签、只在打开时同步、登录与多账号、聚合与聚焦、设置里的同步方式 /
// 应用更新 / 导入桌面数据。
//
// 所有文案都走 `mobile` 命名空间的 `onboarding.*`（`i18n/strings/onboarding.ts`），
// key 只在这里定义一次，由 `mobileOnboardingSteps.test.ts` 校验中英两份全部命中。

import {
    AlertTriangleIcon,
    BellIcon,
    BlocksIcon,
    DatabaseIcon,
    DownloadIcon,
    KeyRoundIcon,
    RefreshCwIcon,
    RssIcon,
    SearchIcon,
    SmartphoneIcon,
    UserRoundPlusIcon,
    UsersIcon,
    type LucideIcon
} from 'lucide-react';

/** 示意配图种类（纯装饰，见 `MobileOnboardingIllustrations.tsx`）。 */
export type MobileOnboardingIllustrationVariant =
    | 'phoneTabs'
    | 'syncPause'
    | 'accountCluster'
    | 'focusAggregate';

export type MobileOnboardingCardItem = {
    icon: LucideIcon;
    titleKey: string;
    descriptionKey: string;
};

export type MobileOnboardingStepItem = {
    titleKey: string;
    descriptionKey: string;
};

export type MobileOnboardingPointItem = {
    key: string;
    icon?: LucideIcon;
};

export type MobileOnboardingBlock =
    | { kind: 'hero'; badgeKey: string; detailKey: string }
    | { kind: 'cards'; items: readonly MobileOnboardingCardItem[] }
    | { kind: 'steps'; items: readonly MobileOnboardingStepItem[] }
    | {
          kind: 'callout';
          tone: 'default' | 'warning';
          icon: LucideIcon;
          titleKey: string;
          descriptionKey: string;
          points: readonly MobileOnboardingPointItem[];
      }
    | { kind: 'note'; tone: 'info' | 'warning'; key: string }
    | { kind: 'illustration'; variant: MobileOnboardingIllustrationVariant }
    | { kind: 'done'; titleKey: string; detailKey: string };

/** 「带我去看看」的落点：点一下关掉向导并跳到对应路由。 */
export type MobileOnboardingJump = {
    to: string;
    labelKey: string;
};

export type MobileOnboardingStep = {
    id: string;
    titleKey: string;
    descriptionKey: string;
    blocks: readonly MobileOnboardingBlock[];
    /** 没有落点的步骤（开场 / 收尾）不给这个按钮。 */
    jump?: MobileOnboardingJump;
};

export const MOBILE_ONBOARDING_STEPS: readonly MobileOnboardingStep[] = [
    {
        id: 'welcome',
        titleKey: 'onboarding.welcome.title',
        descriptionKey: 'onboarding.welcome.description',
        blocks: [
            {
                kind: 'hero',
                badgeKey: 'onboarding.welcome.badge',
                detailKey: 'onboarding.welcome.detail'
            }
        ]
    },
    {
        id: 'tabs',
        titleKey: 'onboarding.tabs.title',
        descriptionKey: 'onboarding.tabs.description',
        blocks: [
            { kind: 'illustration', variant: 'phoneTabs' },
            {
                kind: 'cards',
                items: [
                    {
                        icon: UsersIcon,
                        titleKey: 'onboarding.tabs.friends_title',
                        descriptionKey: 'onboarding.tabs.friends_description'
                    },
                    {
                        icon: RssIcon,
                        titleKey: 'onboarding.tabs.feed_title',
                        descriptionKey: 'onboarding.tabs.feed_description'
                    },
                    {
                        icon: BellIcon,
                        titleKey: 'onboarding.tabs.notifications_title',
                        descriptionKey:
                            'onboarding.tabs.notifications_description'
                    },
                    {
                        icon: SearchIcon,
                        titleKey: 'onboarding.tabs.search_title',
                        descriptionKey: 'onboarding.tabs.search_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'onboarding.tabs.note' }
        ],
        jump: { to: '/friends', labelKey: 'onboarding.tabs.jump' }
    },
    {
        id: 'sync',
        titleKey: 'onboarding.sync.title',
        descriptionKey: 'onboarding.sync.description',
        blocks: [
            { kind: 'illustration', variant: 'syncPause' },
            {
                kind: 'steps',
                items: [
                    {
                        titleKey: 'onboarding.sync.step_pause_title',
                        descriptionKey: 'onboarding.sync.step_pause_description'
                    },
                    {
                        titleKey: 'onboarding.sync.step_resume_title',
                        descriptionKey:
                            'onboarding.sync.step_resume_description'
                    },
                    {
                        titleKey: 'onboarding.sync.step_status_title',
                        descriptionKey:
                            'onboarding.sync.step_status_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'onboarding.sync.note' }
        ],
        jump: { to: '/feed', labelKey: 'onboarding.sync.jump' }
    },
    {
        id: 'accounts',
        titleKey: 'onboarding.accounts.title',
        descriptionKey: 'onboarding.accounts.description',
        blocks: [
            { kind: 'illustration', variant: 'accountCluster' },
            {
                kind: 'cards',
                items: [
                    {
                        icon: KeyRoundIcon,
                        titleKey: 'onboarding.accounts.password_title',
                        descriptionKey:
                            'onboarding.accounts.password_description'
                    },
                    {
                        icon: SmartphoneIcon,
                        titleKey: 'onboarding.accounts.device_title',
                        descriptionKey: 'onboarding.accounts.device_description'
                    },
                    {
                        icon: UserRoundPlusIcon,
                        titleKey: 'onboarding.accounts.add_title',
                        descriptionKey: 'onboarding.accounts.add_description'
                    },
                    {
                        icon: BlocksIcon,
                        titleKey: 'onboarding.accounts.mode_title',
                        descriptionKey: 'onboarding.accounts.mode_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'onboarding.accounts.note' }
        ],
        jump: { to: '/settings', labelKey: 'onboarding.accounts.jump' }
    },
    {
        id: 'scope',
        titleKey: 'onboarding.scope.title',
        descriptionKey: 'onboarding.scope.description',
        blocks: [
            { kind: 'illustration', variant: 'focusAggregate' },
            {
                kind: 'steps',
                items: [
                    {
                        titleKey: 'onboarding.scope.step_aggregate_title',
                        descriptionKey:
                            'onboarding.scope.step_aggregate_description'
                    },
                    {
                        titleKey: 'onboarding.scope.step_focus_title',
                        descriptionKey:
                            'onboarding.scope.step_focus_description'
                    },
                    {
                        titleKey: 'onboarding.scope.step_back_title',
                        descriptionKey: 'onboarding.scope.step_back_description'
                    }
                ]
            },
            { kind: 'note', tone: 'info', key: 'onboarding.scope.note' }
        ],
        jump: { to: '/more', labelKey: 'onboarding.scope.jump' }
    },
    {
        id: 'settings',
        titleKey: 'onboarding.settings.title',
        descriptionKey: 'onboarding.settings.description',
        blocks: [
            {
                kind: 'cards',
                items: [
                    {
                        icon: RefreshCwIcon,
                        titleKey: 'onboarding.settings.sync_title',
                        descriptionKey: 'onboarding.settings.sync_description'
                    },
                    {
                        icon: DownloadIcon,
                        titleKey: 'onboarding.settings.update_title',
                        descriptionKey: 'onboarding.settings.update_description'
                    },
                    {
                        icon: DatabaseIcon,
                        titleKey: 'onboarding.settings.import_title',
                        descriptionKey: 'onboarding.settings.import_description'
                    }
                ]
            },
            {
                kind: 'callout',
                tone: 'warning',
                icon: AlertTriangleIcon,
                titleKey: 'onboarding.settings.import_callout_title',
                descriptionKey:
                    'onboarding.settings.import_callout_description',
                points: [
                    { key: 'onboarding.settings.import_point_logout' },
                    { key: 'onboarding.settings.import_point_restart' },
                    { key: 'onboarding.settings.import_point_relogin' }
                ]
            }
        ],
        jump: { to: '/settings', labelKey: 'onboarding.settings.jump' }
    },
    {
        id: 'ready',
        titleKey: 'onboarding.ready.title',
        descriptionKey: 'onboarding.ready.description',
        blocks: [
            {
                kind: 'done',
                titleKey: 'onboarding.ready.done_title',
                detailKey: 'onboarding.ready.done_detail'
            }
        ]
    }
];

/** 进度点 / 计数器 / 翻页都用这一份长度。 */
export const MOBILE_ONBOARDING_STEP_COUNT = MOBILE_ONBOARDING_STEPS.length;

/** 步骤 id → 下标（测试与深链用）。 */
export function getMobileOnboardingStepIndex(id: string): number {
    return MOBILE_ONBOARDING_STEPS.findIndex((step) => step.id === id);
}
