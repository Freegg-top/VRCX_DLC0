// 向导步骤的内容块渲染 (每种 block 一行, 数据在 onboardingSteps.ts)。
// 版式沿用旧版 DLCXOnboardingDialog.vue: 卡片网格 / 编号步骤 / 默认关闭说明 /
// 琥珀色警告 / 完成区, 窄屏下卡片自动退回单列。

import {
    AlertTriangleIcon,
    CheckIcon,
    InfoIcon,
    SparklesIcon,
    type LucideIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import logoUrl from '../../../images/brand/VRCX_DLC0.png?url';
import { ONBOARDING_NS } from './onboardingI18n';
import { OnboardingIllustration } from './OnboardingIllustrations';
import type {
    OnboardingBlock,
    OnboardingCardItem,
    OnboardingPointItem,
    OnboardingStepItem
} from './onboardingSteps';

function HeroBlock({
    badgeKey,
    detailKey
}: {
    badgeKey: string;
    detailKey: string;
}) {
    const { t } = useTranslation(ONBOARDING_NS);

    return (
        <div className="flex flex-col items-center justify-center gap-4 py-4 text-center">
            <img
                src={logoUrl}
                alt=""
                aria-hidden="true"
                className="size-20 rounded-2xl shadow-md"
            />
            <span className="border-primary/25 bg-primary/8 text-primary inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium">
                <SparklesIcon className="size-3.5" />
                {t(badgeKey)}
            </span>
            <p className="text-muted-foreground max-w-md text-sm leading-7">
                {t(detailKey)}
            </p>
        </div>
    );
}

function CardsBlock({
    items,
    columns = 2
}: {
    items: readonly OnboardingCardItem[];
    columns?: 2 | 3;
}) {
    const { t } = useTranslation(ONBOARDING_NS);
    // 两列排布时落单的最后一张卡横跨整行, 免得右侧留一块空白。
    const orphan = columns === 2 && items.length % 2 === 1;

    return (
        <div
            className={cn(
                'grid gap-3',
                columns === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'
            )}
        >
            {items.map((item, index) => {
                const Icon = item.icon;
                return (
                    <div
                        key={item.titleKey}
                        className={cn(
                            'border-border/70 bg-muted/35 rounded-xl border p-4',
                            orphan &&
                                index === items.length - 1 &&
                                'sm:col-span-2'
                        )}
                    >
                        <div className="bg-primary/10 text-primary mb-3 flex size-9 items-center justify-center rounded-lg">
                            <Icon className="size-4" />
                        </div>
                        <h3 className="mb-1.5 text-sm font-semibold">
                            {t(item.titleKey)}
                        </h3>
                        <p className="text-muted-foreground text-xs leading-5">
                            {t(item.descriptionKey)}
                        </p>
                    </div>
                );
            })}
        </div>
    );
}

function StepsBlock({ items }: { items: readonly OnboardingStepItem[] }) {
    const { t } = useTranslation(ONBOARDING_NS);

    return (
        <ol className="border-border/70 bg-muted/35 space-y-4 rounded-xl border p-5">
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
    points: readonly OnboardingPointItem[];
}) {
    const { t } = useTranslation(ONBOARDING_NS);
    const warning = tone === 'warning';

    return (
        <div
            className={cn(
                'rounded-xl border p-5',
                warning
                    ? 'border-amber-500/30 bg-amber-500/5'
                    : 'border-border/70 bg-muted/35'
            )}
        >
            <div className="mb-4 flex items-start gap-4">
                <div
                    className={cn(
                        'flex size-11 shrink-0 items-center justify-center rounded-xl',
                        warning
                            ? 'bg-amber-500/10 text-amber-500'
                            : 'bg-primary/10 text-primary'
                    )}
                >
                    <Icon className="size-5" />
                </div>
                <div className="min-w-0">
                    <h3 className="font-semibold">{t(titleKey)}</h3>
                    <p className="text-muted-foreground mt-1 text-sm leading-6">
                        {t(descriptionKey)}
                    </p>
                </div>
            </div>
            <ul className="space-y-3 text-sm">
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
    const { t } = useTranslation(ONBOARDING_NS);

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
    const { t } = useTranslation(ONBOARDING_NS);

    return (
        <div className="flex flex-col items-center justify-center gap-2 py-2 text-center">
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

export function OnboardingBlockView({ block }: { block: OnboardingBlock }) {
    switch (block.kind) {
        case 'hero':
            return (
                <HeroBlock
                    badgeKey={block.badgeKey}
                    detailKey={block.detailKey}
                />
            );
        case 'cards':
            return <CardsBlock items={block.items} columns={block.columns} />;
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
            return <OnboardingIllustration variant={block.variant} />;
        case 'legacyImport':
            // 交互卡 (要导入按钮与「以后再说」的回调) 由 OnboardingDialog 直接渲染。
            return null;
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
