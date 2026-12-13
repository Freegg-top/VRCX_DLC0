// 手机端新手向导对话框（结构沿用桌面 `OnboardingDialog.tsx`：进度点 + 标题/说明 +
// 内容区 + 跳过/上一步/下一步/完成），版式按触屏重做：
//
// - 整屏铺满（不是居中弹窗），顶部安全区 / 底部安全区自己留白；
// - 内容区单列滚动，翻页后把滚动位置拉回顶部；
// - 每一步的「带我去看看」：关掉向导并跳到对应路由（路由与路由无关的常驻宿主，
//   所以跳完向导就没了，回来时不会挡在页面上）；
// - 打开即记「已看过」（`mobile_onboarding_dlcx_guide_seen`），之后不会再自动弹；
//   「重播向导」走同一个 store，照样能打开。
//
// 开关状态在 `mobileOnboardingStore`；命令与调度在 `runtime/mobileOnboardingController.ts`。

import {
    ArrowLeftIcon,
    ArrowRightIcon,
    CheckIcon,
    CompassIcon
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';

import { markMobileOnboardingGuideSeen } from '../../runtime/mobileOnboardingController';
import { useMobileOnboardingStore } from '../../state/mobileOnboardingStore';
import { MobileOnboardingBlockView } from './MobileOnboardingBlocks';
import { MOBILE_ONBOARDING_STEPS } from './mobileOnboardingSteps';

export function MobileOnboardingDialog() {
    const { t } = useTranslation('mobile');
    const open = useMobileOnboardingStore((state) => state.open);
    const closeGuide = useMobileOnboardingStore((state) => state.closeGuide);
    const navigate = useNavigate();
    const [stepIndex, setStepIndex] = useState(0);
    const contentRef = useRef<HTMLDivElement | null>(null);

    const totalSteps = MOBILE_ONBOARDING_STEPS.length;
    const step =
        MOBILE_ONBOARDING_STEPS[stepIndex] ?? MOBILE_ONBOARDING_STEPS[0];
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === totalSteps - 1;

    const rememberSeen = useCallback(() => {
        void markMobileOnboardingGuideSeen().catch((error: unknown) => {
            console.warn(
                '[mobile-onboarding] failed to record the guide as seen:',
                error
            );
        });
    }, []);

    const close = useCallback(() => {
        closeGuide();
        rememberSeen();
    }, [closeGuide, rememberSeen]);

    // 每次打开都回到第一步，并立刻记「已看过」—— 之后不会再自动弹。
    useEffect(() => {
        if (!open) {
            return;
        }
        setStepIndex(0);
        rememberSeen();
    }, [open, rememberSeen]);

    // 翻页后把内容区滚回顶部，否则新一步的标题会被滚出视野。
    useEffect(() => {
        if (contentRef.current) {
            contentRef.current.scrollTop = 0;
        }
    }, [stepIndex, open]);

    // 硬件键盘 / 外接键盘的 Esc 关闭（手机端没有桌面那套对话框服务）。
    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                close();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open, close]);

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

    const handleJump = useCallback(() => {
        const to = step.jump?.to;
        if (!to) {
            return;
        }
        closeGuide();
        rememberSeen();
        navigate(to);
    }, [closeGuide, navigate, rememberSeen, step]);

    if (!open) {
        return null;
    }

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-label={t('onboarding.dialog_label')}
            data-mobile-onboarding=""
            className="bg-background fixed inset-0 z-50 flex flex-col"
            style={{
                paddingTop: 'var(--mobile-safe-top)',
                paddingBottom: 'var(--mobile-safe-bottom)'
            }}
        >
            <header className="flex shrink-0 items-center justify-between gap-3 px-4 pt-3 pb-2">
                <div
                    className="flex min-w-0 items-center gap-1.5"
                    aria-hidden="true"
                >
                    {MOBILE_ONBOARDING_STEPS.map((item, index) => (
                        <span
                            key={item.id}
                            className={cn(
                                'h-1.5 rounded-full transition-all duration-200 motion-reduce:transition-none',
                                index === stepIndex
                                    ? 'bg-primary w-6'
                                    : 'bg-muted w-2.5'
                            )}
                        />
                    ))}
                </div>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                    {stepIndex + 1} / {totalSteps}
                </span>
            </header>
            <p className="sr-only" aria-live="polite">
                {t('onboarding.progress', {
                    current: stepIndex + 1,
                    total: totalSteps
                })}
            </p>

            <div
                ref={contentRef}
                className="mobile-scroll min-h-0 flex-1 px-4 pb-4"
            >
                <div className="flex flex-col gap-3">
                    <div className="flex flex-col gap-1.5">
                        <h1 className="text-xl font-semibold">
                            {t(step.titleKey)}
                        </h1>
                        <p className="text-muted-foreground text-sm leading-relaxed">
                            {t(step.descriptionKey)}
                        </p>
                    </div>
                    {step.blocks.map((block, index) => (
                        <MobileOnboardingBlockView
                            key={`${step.id}-${index}`}
                            block={block}
                        />
                    ))}
                    {step.jump ? (
                        <Button
                            type="button"
                            variant="outline"
                            className="h-11 w-full rounded-xl"
                            onClick={handleJump}
                        >
                            <CompassIcon
                                className="size-4"
                                data-icon="inline-start"
                            />
                            {t(step.jump.labelKey)}
                        </Button>
                    ) : null}
                </div>
            </div>

            <footer className="border-border flex shrink-0 items-center justify-between gap-2 border-t px-4 py-3">
                {isLast ? (
                    <span />
                ) : (
                    <Button
                        type="button"
                        variant="ghost"
                        className="h-11 rounded-xl px-4"
                        onClick={close}
                    >
                        {t('onboarding.actions.skip')}
                    </Button>
                )}
                <div className="flex items-center gap-2">
                    {isFirst ? null : (
                        <Button
                            type="button"
                            variant="outline"
                            className="h-11 rounded-xl px-4"
                            onClick={goBack}
                        >
                            <ArrowLeftIcon
                                className="size-4"
                                data-icon="inline-start"
                            />
                            {t('onboarding.actions.back')}
                        </Button>
                    )}
                    <Button
                        type="button"
                        className="h-11 rounded-xl px-5"
                        onClick={goNext}
                    >
                        {t(
                            isLast
                                ? 'onboarding.actions.finish'
                                : 'onboarding.actions.next'
                        )}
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
            </footer>
        </div>
    );
}
