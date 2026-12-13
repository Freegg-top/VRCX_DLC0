// 向导里的示意配图：全部是纯装饰的内联 SVG 小模型（aria-hidden + pointer-events-none），
// 用语义色 token 跟随主题，**不引用任何桌面图片资源**（安卓端不打包那套位图）。

import type { ReactNode } from 'react';

import type { MobileOnboardingIllustrationVariant } from './mobileOnboardingSteps';

function IllustrationFrame({ children }: { children: ReactNode }) {
    return (
        <div
            aria-hidden="true"
            className="border-border/70 bg-muted/20 pointer-events-none flex items-center justify-center rounded-xl border px-4 py-3 select-none"
        >
            {children}
        </div>
    );
}

/** 底部标签栏：五个点，第一个高亮。 */
const TAB_DOT_CENTERS = [56, 68, 80, 92, 104] as const;

/** 一台手机 + 列表行 + 底部五个标签。 */
function PhoneTabsIllustration() {
    return (
        <IllustrationFrame>
            <svg viewBox="0 0 160 128" className="h-32 w-40" focusable="false">
                <rect
                    x="42"
                    y="4"
                    width="76"
                    height="120"
                    rx="12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <rect
                    x="52"
                    y="18"
                    width="56"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="52"
                    y="32"
                    width="40"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="52"
                    y="46"
                    width="48"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="52"
                    y="60"
                    width="32"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="48"
                    y="98"
                    width="64"
                    height="18"
                    rx="9"
                    fill="currentColor"
                    className="text-muted/70"
                />
                {TAB_DOT_CENTERS.map((cx, index) => (
                    <circle
                        key={cx}
                        cx={cx}
                        cy="107"
                        r="3.5"
                        fill="currentColor"
                        className={
                            index === 0
                                ? 'text-primary'
                                : 'text-muted-foreground/40'
                        }
                    />
                ))}
            </svg>
        </IllustrationFrame>
    );
}

/** 前台（在同步）→ 后台（暂停）。 */
function SyncPauseIllustration() {
    return (
        <IllustrationFrame>
            <svg viewBox="0 0 200 96" className="h-24 w-52" focusable="false">
                <rect
                    x="16"
                    y="8"
                    width="56"
                    height="80"
                    rx="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <circle
                    cx="30"
                    cy="24"
                    r="4"
                    fill="currentColor"
                    className="text-primary"
                />
                <rect
                    x="38"
                    y="21"
                    width="24"
                    height="6"
                    rx="3"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="24"
                    y="38"
                    width="40"
                    height="6"
                    rx="3"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="24"
                    y="50"
                    width="30"
                    height="6"
                    rx="3"
                    fill="currentColor"
                    className="text-muted"
                />
                <path
                    d="M84 48h24m0 0-8-8m8 8-8 8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-muted-foreground"
                />
                <rect
                    x="128"
                    y="8"
                    width="56"
                    height="80"
                    rx="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <rect
                    x="142"
                    y="28"
                    width="8"
                    height="28"
                    rx="3"
                    fill="currentColor"
                    className="text-muted-foreground/60"
                />
                <rect
                    x="158"
                    y="28"
                    width="8"
                    height="28"
                    rx="3"
                    fill="currentColor"
                    className="text-muted-foreground/60"
                />
                <rect
                    x="138"
                    y="66"
                    width="36"
                    height="6"
                    rx="3"
                    fill="currentColor"
                    className="text-muted"
                />
            </svg>
        </IllustrationFrame>
    );
}

/** 已保存的账号（头像列）+ 列表行 + 「+」添加。 */
function AccountClusterIllustration() {
    return (
        <IllustrationFrame>
            <svg viewBox="0 0 160 112" className="h-28 w-40" focusable="false">
                <circle
                    cx="36"
                    cy="18"
                    r="10"
                    fill="currentColor"
                    className="text-primary/20"
                />
                <circle
                    cx="36"
                    cy="18"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-primary"
                />
                <circle
                    cx="36"
                    cy="42"
                    r="10"
                    fill="currentColor"
                    className="text-muted"
                />
                <circle
                    cx="36"
                    cy="42"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <circle
                    cx="36"
                    cy="66"
                    r="10"
                    fill="currentColor"
                    className="text-muted"
                />
                <circle
                    cx="36"
                    cy="66"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <circle
                    cx="36"
                    cy="92"
                    r="10"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeDasharray="3 3"
                    className="text-border"
                />
                <rect
                    x="31"
                    y="91"
                    width="10"
                    height="2"
                    rx="1"
                    fill="currentColor"
                    className="text-muted-foreground"
                />
                <rect
                    x="35"
                    y="87"
                    width="2"
                    height="10"
                    rx="1"
                    fill="currentColor"
                    className="text-muted-foreground"
                />
                <rect
                    x="60"
                    y="14"
                    width="68"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted"
                />
                <rect
                    x="60"
                    y="38"
                    width="48"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted/70"
                />
                <rect
                    x="60"
                    y="62"
                    width="58"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted/70"
                />
                <rect
                    x="60"
                    y="88"
                    width="36"
                    height="8"
                    rx="4"
                    fill="currentColor"
                    className="text-muted/50"
                />
            </svg>
        </IllustrationFrame>
    );
}

/** 三个账号 → 合流成一个；聚焦的那一个带焦点环。 */
function FocusAggregateIllustration() {
    return (
        <IllustrationFrame>
            <svg viewBox="0 0 200 96" className="h-24 w-52" focusable="false">
                <circle
                    cx="28"
                    cy="48"
                    r="12"
                    fill="currentColor"
                    className="text-primary/20"
                />
                <circle
                    cx="28"
                    cy="48"
                    r="12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-primary"
                />
                <circle
                    cx="60"
                    cy="48"
                    r="12"
                    fill="currentColor"
                    className="text-muted"
                />
                <circle
                    cx="60"
                    cy="48"
                    r="12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <circle
                    cx="92"
                    cy="48"
                    r="12"
                    fill="currentColor"
                    className="text-muted"
                />
                <circle
                    cx="92"
                    cy="48"
                    r="12"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-border"
                />
                <path
                    d="M112 48h26m0 0-8-8m8 8-8 8"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="text-muted-foreground"
                />
                <circle
                    cx="168"
                    cy="48"
                    r="18"
                    fill="currentColor"
                    className="text-primary/15"
                />
                <circle
                    cx="168"
                    cy="48"
                    r="18"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-primary"
                />
                <circle
                    cx="160"
                    cy="48"
                    r="2.5"
                    fill="currentColor"
                    className="text-primary"
                />
                <circle
                    cx="168"
                    cy="48"
                    r="2.5"
                    fill="currentColor"
                    className="text-primary/70"
                />
                <circle
                    cx="176"
                    cy="48"
                    r="2.5"
                    fill="currentColor"
                    className="text-primary/40"
                />
            </svg>
        </IllustrationFrame>
    );
}

export function MobileOnboardingIllustration({
    variant
}: {
    variant: MobileOnboardingIllustrationVariant;
}) {
    switch (variant) {
        case 'phoneTabs':
            return <PhoneTabsIllustration />;
        case 'syncPause':
            return <SyncPauseIllustration />;
        case 'accountCluster':
            return <AccountClusterIllustration />;
        case 'focusAggregate':
            return <FocusAggregateIllustration />;
        default:
            return null;
    }
}
