// 向导步骤的内容块渲染（每种 block 一行，数据在 `mobileOnboardingSteps.ts`）。
//
// 版式沿用桌面 `OnboardingBlocks.tsx` 的分工（卡片 / 编号步骤 / 说明 / 琥珀色警告 /
// 完成区），差别只有一处：手机端一律**单列**，卡片改成「图标在左、文字在右」的
// 横排行，触控与窄屏下更好读。

import {
    AlertTriangleIcon,
    CheckIcon,
    InfoIcon,
    SparklesIcon,
    type LucideIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import { MobileOnboardingIllustration } from './MobileOnboardingIllustrations';
import type {
    MobileOnboardingBlock,
    MobileOnboardingCardItem,
    MobileOnboardingPointItem,
    MobileOnboardingStepItem
} from './mobileOnboardingSteps';

/** 开场的应用标记：内联 SVG，不引用桌面那张品牌位图。 */
function OnboardingMark() {
    return (
        <svg viewBox="0 0 64 64" className="size-20" focusable="false">
            <rect
                x="2"
                y="2"
                width="60"
                height="60"
                rx="16"
                fill="currentColor"
                className="text-primary"
            />
            <circle
                cx="27"
                cy="32"
                r="11"
                fill="none"
                stroke="currentColor"
                strokeWidth="4"
                className="text-primary-foreground"
            />
            <circle
                cx="44"
                cy="32"
                r="5"
                fill="currentColor"
                className="text-primary-foreground"
            />
        </svg>
    );
}

function HeroBlock({
    badgeKey,
    detailKey
}: {
    badgeKey: string;
    detailKey: string;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col items-center justify-center gap-4 py-4 text-center">
            <OnboardingMark />
            <span className="border-primary/25 bg-primary/8 text-primary inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium">
                <SparklesIcon className="size-3.5" />
                {t(badgeKey)}
            </span>
            <p className="text-muted-foreground text-sm leading-7">
                {t(detailKey)}
            </p>
        </div>
    );
}

function CardsBlock({ items }: { items: readonly MobileOnboardingCardItem[] }) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col gap-2.5">
            {items.map((item) => {
                const Icon = item.icon;
                return (
                    <div
                        key={item.titleKey}
                        className="border-border/70 bg-muted/35 flex items-start gap-3 rounded-xl border p-3.5"
                    >
                        <div className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-lg">
                            <Icon className="size-4" />
                        </div>
                        <div className="min-w-0">
                            <h3 className="text-sm font-semibold">
                                {t(item.titleKey)}
                            </h3>
                            <p className="text-muted-foreground mt-1 text-xs leading-5">
                                {t(item.descriptionKey)}
                            </p>
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function StepsBlock({ items }: { items: readonly MobileOnboardingStepItem[] }) {
    const { t } = useTranslation('mobile');

    return (
        <ol className="border-border/70 bg-muted/35 space-y-4 rounded-xl border p-4">
            {items.map((item, index) => (
                <li key={item.titleKey} className="flex items-start gap-3">
                    <span className="bg-primary/10 text-primary flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                        {index + 1}
                    </span>
                    <div className="min-w-0">
                        <h3 className="text-sm font-semibold">
                            {t(item.titleKey)}
                        </h3>
                        <p className="text-muted-foreground mt-1 text-xs leading-5">
                            {t(item.descriptionKey)}
                        </p>
                    </div>
                </li>
            ))}
        </ol>
    );
}

function CalloutBlock({
    tone,
    icon: Icon,
    titleKey,
    descriptionKey,
    points
}: {
    tone: 'default' | 'warning';
    icon: LucideIcon;
    titleKey: string;
    descriptionKey: string;
    points: readonly MobileOnboardingPointItem[];
}) {
    const { t } = useTranslation('mobile');
    const warning = tone === 'warning';

    return (
        <div
            className={cn(
                'rounded-xl border p-4',
                warning
                    ? 'border-amber-500/30 bg-amber-500/5'
                    : 'border-border/70 bg-muted/35'
            )}
        >
            <div className="mb-3 flex items-start gap-3">
                <div
                    className={cn(
                        'flex size-10 shrink-0 items-center justify-center rounded-xl',
                        warning
                            ? 'bg-amber-500/10 text-amber-500'
                            : 'bg-primary/10 text-primary'
                    )}
                >
                    <Icon className="size-5" />
                </div>
                <div className="min-w-0">
                    <h3 className="text-sm font-semibold">{t(titleKey)}</h3>
                    <p className="text-muted-foreground mt-1 text-xs leading-5">
                        {t(descriptionKey)}
                    </p>
                </div>
            </div>
            <ul className="space-y-2.5 text-xs">
                {points.map((point) => {
                    const PointIcon = point.icon ?? CheckIcon;
                    return (
                        <li
                            key={point.key}
                            className="flex items-start gap-2.5"
                        >
                            <PointIcon
                                className={cn(
                                    'mt-0.5 size-4 shrink-0',
                                    warning ? 'text-amber-500' : 'text-primary'
                                )}
                            />
                            <span className="text-muted-foreground leading-5">
                                {t(point.key)}
                            </span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

function NoteBlock({
    tone,
    noteKey
}: {
    tone: 'info' | 'warning';
    noteKey: string;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="bg-muted/35 flex items-start gap-2.5 rounded-lg p-3 text-xs">
            {tone === 'warning' ? (
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-500" />
            ) : (
                <InfoIcon className="text-primary mt-0.5 size-4 shrink-0" />
            )}
            <span className="text-muted-foreground leading-5">
                {t(noteKey)}
            </span>
        </div>
    );
}

function DoneBlock({
    titleKey,
    detailKey
}: {
    titleKey: string;
    detailKey: string;
}) {
    const { t } = useTranslation('mobile');

    return (
        <div className="flex flex-col items-center justify-center gap-2 py-4 text-center">
            <div className="bg-primary/10 text-primary mb-1 flex size-12 items-center justify-center rounded-full">
                <CheckIcon className="size-6" />
            </div>
            <h3 className="text-base font-semibold">{t(titleKey)}</h3>
            <p className="text-muted-foreground max-w-sm text-sm leading-6">
                {t(detailKey)}
            </p>
        </div>
    );
}

export function MobileOnboardingBlockView({
    block
}: {
    block: MobileOnboardingBlock;
}) {
    switch (block.kind) {
        case 'hero':
            return (
                <HeroBlock
                    badgeKey={block.badgeKey}
                    detailKey={block.detailKey}
                />
            );
        case 'cards':
            return <CardsBlock items={block.items} />;
        case 'steps':
            return <StepsBlock items={block.items} />;
        case 'callout':
            return (
                <CalloutBlock
                    tone={block.tone}
                    icon={block.icon}
                    titleKey={block.titleKey}
                    descriptionKey={block.descriptionKey}
                    points={block.points}
                />
            );
        case 'note':
            return <NoteBlock tone={block.tone} noteKey={block.key} />;
        case 'illustration':
            return <MobileOnboardingIllustration variant={block.variant} />;
        case 'done':
            return (
                <DoneBlock
                    titleKey={block.titleKey}
                    detailKey={block.detailKey}
                />
            );
        default:
            return null;
    }
}
