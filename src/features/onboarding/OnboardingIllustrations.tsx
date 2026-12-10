// 向导里的示意配图: 全部是纯装饰的小模型 (aria-hidden + pointer-events-none),
// 用语义色 token 跟随主题, 不引用任何截图资源, 窄屏下自动换行。

import { ArrowRightIcon, PlusIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import type { OnboardingIllustrationVariant } from './onboardingSteps';

function IllustrationFrame({ children }: { children: ReactNode }) {
    return (
        <div
            aria-hidden="true"
            className="border-border/70 bg-muted/20 pointer-events-none flex items-center justify-center gap-4 rounded-xl border px-4 py-3 select-none"
        >
            {children}
        </div>
    );
}

/** 右侧栏账号头像簇: 竖排头像 + 「+」添加按钮。 */
function AccountClusterIllustration() {
    return (
        <IllustrationFrame>
            <div className="flex flex-col items-center gap-2">
                <span className="border-primary bg-primary/15 size-6 rounded-full border-2" />
                <span className="border-border bg-muted size-6 rounded-full border" />
                <span className="border-border bg-muted size-6 rounded-full border" />
                <span className="border-border text-muted-foreground flex size-6 items-center justify-center rounded-full border border-dashed">
                    <PlusIcon className="size-3" />
                </span>
            </div>
            <div className="flex flex-col gap-2">
                <span className="bg-muted h-2 w-28 rounded-full" />
                <span className="bg-muted/70 h-2 w-20 rounded-full" />
                <span className="bg-muted/70 h-2 w-24 rounded-full" />
                <span className="bg-muted/50 h-2 w-16 rounded-full" />
            </div>
        </IllustrationFrame>
    );
}

/** 聚焦 (单个头像带焦点环) → 聚合 (合流成一个)。 */
function FocusAggregateIllustration() {
    return (
        <IllustrationFrame>
            <div className="flex items-center gap-1.5">
                <span className="border-primary bg-primary/15 size-6 rounded-full border-2" />
                <span className="border-border bg-muted size-6 rounded-full border" />
                <span className="border-border bg-muted size-6 rounded-full border" />
            </div>
            <ArrowRightIcon className="text-muted-foreground size-4" />
            <div className="flex flex-col items-center gap-1.5">
                <span className="border-primary bg-primary/10 flex size-9 items-center justify-center gap-0.5 rounded-full border-2">
                    <span className="bg-primary/60 size-1.5 rounded-full" />
                    <span className="bg-primary/40 size-1.5 rounded-full" />
                    <span className="bg-primary/25 size-1.5 rounded-full" />
                </span>
                <span className="bg-muted h-1.5 w-10 rounded-full" />
            </div>
        </IllustrationFrame>
    );
}

/** 底栏「云端」状态指示的几种状态点。 */
function CloudStatusIllustration() {
    const dots = [
        'bg-[var(--status-online)]',
        'bg-[var(--status-askme)]',
        'bg-muted-foreground/40',
        'bg-destructive'
    ];

    return (
        <IllustrationFrame>
            <div className="flex flex-wrap items-center justify-center gap-2">
                {dots.map((dot) => (
                    <span
                        key={dot}
                        className="border-border/70 bg-background/60 flex items-center gap-1.5 rounded-full border px-2.5 py-1"
                    >
                        <span className={cn('size-2 rounded-full', dot)} />
                        <span className="bg-muted h-1.5 w-10 rounded-full" />
                    </span>
                ))}
            </div>
        </IllustrationFrame>
    );
}

/** 关注名单的两类来源: 云端 / 本地。 */
function WatchSourcesIllustration() {
    return (
        <IllustrationFrame>
            <div className="flex w-full max-w-xs flex-col gap-2">
                {[0, 1].map((row) => (
                    <span
                        key={row}
                        className="border-border/60 bg-background/60 flex items-center gap-2 rounded-lg border px-2.5 py-1.5"
                    >
                        <span className="bg-muted size-5 rounded-full" />
                        <span className="bg-muted h-2 flex-1 rounded-full" />
                        <span
                            className={cn(
                                'h-4 w-9 rounded-full',
                                row === 0 ? 'bg-primary/20' : 'bg-muted'
                            )}
                        />
                    </span>
                ))}
            </div>
        </IllustrationFrame>
    );
}

/** 数据上报的两个开关, 都是关闭状态。 */
function ReportingSwitchesIllustration() {
    return (
        <IllustrationFrame>
            <div className="flex w-full max-w-xs flex-col gap-2">
                {[0, 1].map((row) => (
                    <span
                        key={row}
                        className="border-border/60 bg-background/60 flex items-center justify-between gap-3 rounded-lg border px-2.5 py-1.5"
                    >
                        <span className="bg-muted h-2 w-24 rounded-full" />
                        <span className="bg-muted flex h-4 w-7 items-center rounded-full p-0.5">
                            <span className="bg-background size-3 rounded-full shadow-xs" />
                        </span>
                    </span>
                ))}
            </div>
        </IllustrationFrame>
    );
}

/** 侧栏常用页面列表。 */
function PageListIllustration() {
    const widths = ['w-24', 'w-20', 'w-28'];

    return (
        <IllustrationFrame>
            <div className="flex w-full max-w-xs flex-col gap-1.5">
                {widths.map((width) => (
                    <span
                        key={width}
                        className="flex items-center gap-2 rounded-md px-1.5 py-1"
                    >
                        <span className="bg-primary/15 size-4 rounded-sm" />
                        <span
                            className={cn('bg-muted h-2 rounded-full', width)}
                        />
                    </span>
                ))}
            </div>
        </IllustrationFrame>
    );
}

export function OnboardingIllustration({
    variant
}: {
    variant: OnboardingIllustrationVariant;
}) {
    switch (variant) {
        case 'accountCluster':
            return <AccountClusterIllustration />;
        case 'focusAggregate':
            return <FocusAggregateIllustration />;
        case 'cloudStatus':
            return <CloudStatusIllustration />;
        case 'watchSources':
            return <WatchSourcesIllustration />;
        case 'reportingSwitches':
            return <ReportingSwitchesIllustration />;
        case 'pageList':
            return <PageListIllustration />;
        default:
            return null;
    }
}
