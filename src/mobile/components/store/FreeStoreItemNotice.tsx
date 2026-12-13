import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Checkbox } from '@/ui/shadcn/checkbox';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    claimMobileFreeStoreListings,
    closeMobileFreeStoreNotice,
    setMobileFreeStoreDontShowAgain,
    startMobileFreeStoreNotice
} from '../../runtime/mobileFreeStoreController';
import { useMobileFreeStoreStore } from '../../state/mobileFreeStoreStore';
import { resolveMobileAccountBoundOwner } from '../accounts/mobileAccountBoundOwner';
import { useMobileAccountScopeMode } from '../accounts/useMobileAccountScope';
import { BottomSheet } from '../feed/BottomSheet';
import { storeImageUrl } from './storeDisplay';
import { StoreFeedbackBanner } from './StoreFeedbackBanner';
import { StoreImage } from './StoreImage';

/** 结果提示自动消失时间（ms）。 */
const FEEDBACK_TIMEOUT_MS = 6000;

/**
 * 免费商店物品提示的**全局宿主**（主会话挂进外壳；桌面是 `FreeStoreItemNoticeHost`）。
 *
 * - 挂载即开始计时（登录后 60 秒首次检查，之后每 3 小时）；卸载时停表；
 * - 聚合态 / 视角账号不是检查时的账号：整窗不显示（原始状态保留，回到该账号时再显示）；
 * - 展示后进入领取流程（逐条 `purchaseListing({ totalPrice: 0, quantity: 1 })`）；
 * - 「不再显示」= 关闭整个功能（`VRCX_freeStoreItemNotifications` → false）；
 * - 领取结果用底部提示条显示（手机端没有桌面那套 toast 服务），6 秒后自动消失。
 *
 * 触发节奏、开关读写、身份复核都在 `runtime/mobileFreeStoreController.ts`。
 */
export function FreeStoreItemNotice() {
    const { t } = useTranslation('mobile');
    const { dialog, isClaiming, dontShowAgain, feedback } =
        useMobileFreeStoreStore(
            useShallow((state) => ({
                dialog: state.dialog,
                isClaiming: state.isClaiming,
                dontShowAgain: state.dontShowAgain,
                feedback: state.feedback
            }))
        );
    const { mode, focusedUserId, activeUserId } = useMobileAccountScopeMode();
    const sessionUserId = useRuntimeStore(
        (state) =>
            state.auth.currentUserId || state.auth.currentUserSnapshot?.id || ''
    );

    useEffect(() => startMobileFreeStoreNotice(), []);

    // 结果提示：出现后 6 秒自动消失（同一条提示重复出现也能重新计时）。
    useEffect(() => {
        if (!feedback) {
            return undefined;
        }
        const timer = window.setTimeout(() => {
            useMobileFreeStoreStore.getState().setFeedback(null);
        }, FEEDBACK_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [feedback]);

    const owner = useMemo(
        () =>
            resolveMobileAccountBoundOwner({
                mode,
                focusedUserId,
                activeUserId
            }),
        [activeUserId, focusedUserId, mode]
    );
    const viewingUserId = owner.ownerUserId || sessionUserId.trim();
    const visible =
        dialog.visible && !owner.locked && dialog.ownerUserId === viewingUserId;

    return (
        <>
            {visible ? (
                <BottomSheet
                    open
                    title={t('freestore.header')}
                    closeLabel={t('common.close')}
                    onClose={closeMobileFreeStoreNotice}
                >
                    <div className="flex flex-col gap-3 px-2 pt-1">
                        <p className="text-muted-foreground text-sm leading-relaxed">
                            {t('freestore.description')}
                        </p>
                        <ul className="flex max-h-[45vh] flex-col gap-2 overflow-y-auto">
                            {dialog.listings.map((listing) => (
                                <li
                                    key={listing.id}
                                    className="flex items-center gap-3"
                                >
                                    <StoreImage
                                        src={storeImageUrl(
                                            listing.imageUrl,
                                            listing.imageId,
                                            128
                                        )}
                                        alt=""
                                        className="size-12 shrink-0 rounded-md"
                                    />
                                    <div className="min-w-0">
                                        <div className="truncate text-sm">
                                            {listing.displayName}
                                        </div>
                                        {listing.subtitle ? (
                                            <div className="text-muted-foreground truncate text-xs">
                                                {listing.subtitle}
                                            </div>
                                        ) : null}
                                    </div>
                                </li>
                            ))}
                        </ul>
                        <label className="flex min-h-11 items-center gap-3 text-sm">
                            <Checkbox
                                checked={dontShowAgain}
                                onCheckedChange={(checked) =>
                                    setMobileFreeStoreDontShowAgain(
                                        checked === true
                                    )
                                }
                            />
                            <span>{t('freestore.dont_show_again')}</span>
                        </label>
                        <div className="flex gap-2">
                            <Button
                                type="button"
                                variant="secondary"
                                className="h-11 flex-1 rounded-xl"
                                onClick={closeMobileFreeStoreNotice}
                            >
                                {t('freestore.close')}
                            </Button>
                            <Button
                                type="button"
                                className="h-11 flex-1 rounded-xl"
                                disabled={isClaiming}
                                onClick={() => {
                                    void claimMobileFreeStoreListings();
                                }}
                            >
                                {isClaiming ? (
                                    <Spinner
                                        className="size-4"
                                        aria-hidden="true"
                                    />
                                ) : null}
                                {t('freestore.claim')}
                            </Button>
                        </div>
                    </div>
                </BottomSheet>
            ) : null}
            {feedback ? (
                <div
                    className="pointer-events-none fixed inset-x-3 z-50"
                    style={{
                        bottom: 'calc(var(--mobile-tabbar-height) + var(--mobile-safe-bottom) + 0.75rem)'
                    }}
                >
                    <StoreFeedbackBanner
                        tone={feedback.tone}
                        message={t(
                            feedback.messageKey,
                            feedback.count === null
                                ? undefined
                                : { count: feedback.count }
                        )}
                        detail={feedback.detail}
                        dismissLabel={t('common.close')}
                        onDismiss={() =>
                            useMobileFreeStoreStore.getState().setFeedback(null)
                        }
                        className="pointer-events-auto shadow-lg"
                    />
                </div>
            ) : null}
        </>
    );
}
