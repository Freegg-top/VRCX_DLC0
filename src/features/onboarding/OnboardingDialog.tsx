// 新手向导对话框 (结构沿用旧版 DLCXOnboardingDialog.vue: 进度点 + 标题/说明 +
// 内容区 + 跳过/上一步/下一步/完成)。
//
// 开关状态在 onboardingStore (设置页「重播向导」与首次自动弹出共用),
// 每次打开都从第一步开始, 打开即记「已看过」(onboarding_dlcx_guide_seen)。
//
// 步骤表按「本机有没有可导入的旧版 VRCX 数据」决定: 有就多一张「从旧版导入数据」
// (useLegacyVrcxImport), 没有就是原来的 11 步。

import { ArrowLeftIcon, ArrowRightIcon, CheckIcon } from 'lucide-react';
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type KeyboardEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle
} from '@/ui/shadcn/dialog';

import { OnboardingBlockView } from './OnboardingBlocks';
import { ONBOARDING_NS } from './onboardingI18n';
import { OnboardingLegacyImportCard } from './OnboardingLegacyImportCard';
import { markOnboardingGuideSeen } from './onboardingSeen';
import { buildOnboardingSteps } from './onboardingSteps';
import { useOnboardingStore } from './onboardingStore';
import { useLegacyVrcxImport } from './useLegacyVrcxImport';

const TEXT_ENTRY_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export function OnboardingDialog() {
    const { t } = useTranslation(ONBOARDING_NS);
    const open = useOnboardingStore((state) => state.open);
    const closeGuide = useOnboardingStore((state) => state.closeGuide);
    const legacy = useLegacyVrcxImport();
    const steps = useMemo(
        () => buildOnboardingSteps(legacy.importable),
        [legacy.importable]
    );
    const totalSteps = steps.length;
    const [stepIndex, setStepIndex] = useState(0);
    const contentRef = useRef<HTMLDivElement | null>(null);

    const step = steps[stepIndex] ?? steps[0];
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === totalSteps - 1;

    const rememberSeen = useCallback(() => {
        void markOnboardingGuideSeen().catch((error: unknown) => {
            console.warn(
                '[onboarding] failed to record the guide as seen:',
                error
            );
        });
    }, []);

    // 每次打开都回到第一步, 并立刻记「已看过」—— 之后不会再自动弹。
    useEffect(() => {
        if (!open) {
            return;
        }
        setStepIndex(0);
        rememberSeen();
    }, [open, rememberSeen]);

    // 窄屏下对话框内部会滚动: 翻页后把滚动位置拉回顶部, 否则新一步的标题会被滚出视野
    // (点底部「下一步」时浏览器会把焦点按钮滚进可见区)。
    useEffect(() => {
        if (contentRef.current) {
            contentRef.current.scrollTop = 0;
        }
    }, [stepIndex]);

    const close = useCallback(() => {
        closeGuide();
        rememberSeen();
    }, [closeGuide, rememberSeen]);

    const goNext = useCallback(() => {
        if (stepIndex >= totalSteps - 1) {
            close();
            return;
        }
        setStepIndex((current) => Math.min(current + 1, totalSteps - 1));
    }, [close, stepIndex, totalSteps]);

    const goBack = useCallback(() => {
        setStepIndex((current) => Math.max(current - 1, 0));
    }, []);

    // 方向键翻页: 带修饰键 (Alt+← 之类) 与文本输入焦点下不拦截; Esc 由 Dialog 处理。
    function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
            return;
        }
        const target = event.target;
        if (
            target instanceof HTMLElement &&
            (target.isContentEditable || TEXT_ENTRY_TAGS.has(target.tagName))
        ) {
            return;
        }
        if (event.key === 'ArrowRight') {
            event.preventDefault();
            goNext();
            return;
        }
        if (event.key === 'ArrowLeft') {
            event.preventDefault();
            goBack();
        }
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(nextOpen) => {
                if (!nextOpen) {
                    close();
                }
            }}
        >
            <DialogContent
                ref={contentRef}
                data-onboarding-guide=""
                className="gap-4 motion-reduce:animate-none sm:max-w-2xl"
                onKeyDown={handleKeyDown}
            >
                <DialogHeader className="text-left">
                    <div className="flex items-center justify-between gap-4 pr-6">
                        <div
                            aria-hidden="true"
                            className="flex items-center gap-1.5"
                        >
                            {steps.map((item, index) => (
                                <span
                                    key={item.id}
                                    aria-current={
                                        index === stepIndex ? 'step' : undefined
                                    }
                                    className={cn(
                                        'h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none',
                                        index === stepIndex
                                            ? 'bg-primary w-7'
                                            : 'bg-muted w-3'
                                    )}
                                />
                            ))}
                        </div>
                        <span className="text-muted-foreground text-xs tabular-nums">
                            {stepIndex + 1} / {totalSteps}
                        </span>
                    </div>
                    <p className="sr-only" aria-live="polite">
                        {t('progress', {
                            current: stepIndex + 1,
                            total: totalSteps
                        })}
                    </p>
                    <DialogTitle className="text-xl">
                        {t(step.titleKey)}
                    </DialogTitle>
                    <DialogDescription className="leading-relaxed">
                        {t(step.descriptionKey)}
                    </DialogDescription>
                </DialogHeader>

                <div className="flex min-h-56 flex-col gap-3">
                    {step.blocks.map((block, index) =>
                        block.kind === 'legacyImport' ? (
                            <OnboardingLegacyImportCard
                                key={`${step.id}-${index}`}
                                legacy={legacy}
                                onLater={goNext}
                            />
                        ) : (
                            <OnboardingBlockView
                                key={`${step.id}-${index}`}
                                block={block}
                            />
                        )
                    )}
                </div>

                <DialogFooter className="flex-row flex-wrap items-center justify-between gap-2 sm:justify-between">
                    {isLast ? (
                        <span />
                    ) : (
                        <Button type="button" variant="ghost" onClick={close}>
                            {t('actions.skip')}
                        </Button>
                    )}
                    <div className="flex items-center gap-2">
                        {isFirst ? null : (
                            <Button
                                type="button"
                                variant="outline"
                                onClick={goBack}
                            >
                                <ArrowLeftIcon
                                    className="size-4"
                                    data-icon="inline-start"
                                />
                                {t('actions.back')}
                            </Button>
                        )}
                        <Button type="button" onClick={goNext}>
                            {t(isLast ? 'actions.finish' : 'actions.next')}
                            {isLast ? (
                                <CheckIcon
                                    className="size-4"
                                    data-icon="inline-end"
                                />
                            ) : (
                                <ArrowRightIcon
                                    className="size-4"
                                    data-icon="inline-end"
                                />
                            )}
                        </Button>
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
