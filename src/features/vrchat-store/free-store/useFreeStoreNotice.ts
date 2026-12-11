import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useConfigBoolPreference } from '@/lib/useConfigPreference';
import {
    actionErrorTitle,
    resolveActingUserId
} from '@/services/actingIdentityService';
import { toast } from '@/services/toastService';
import { useAccountBoundActionsLocked } from '@/state/aggregateActionPolicy';
import { useOwnerDataScope } from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    FREE_STORE_CHECK_INTERVAL_MS,
    FREE_STORE_FIRST_CHECK_DELAY_MS,
    FREE_STORE_I18N,
    FREE_STORE_NOTIFICATIONS_CONFIG_KEY
} from '../vrchatStoreConstants';
import {
    mergeFreeStoreListings,
    type FreeStoreListing
} from '../vrchatStoreModel';
import {
    addFreeStoreListingFailures,
    checkFreeStoreListings,
    claimFreeStoreListings,
    refreshPurchasesCache
} from '../vrchatStoreService';

/**
 * 免费商店物品提示（旧版 `notification/index.js` 的 `checkFreeStoreItems` +
 * `components/dialogs/FreeStoreItemDialog.vue`）。
 *
 * 触发节奏（照旧版 `updateLoop` 的 `nextBundleCheck`）：
 * - 登录后约 60 秒首次检查，之后每 3 小时一次；
 * - 设置 `VRCX_freeStoreItemNotifications` 由 false 变 true 时立即检查；
 * - 为 false 时**不调用**检查命令，并隐藏已打开的对话框；
 * - 会话账号变了（登出，或 S1 → S2 的非登出轮换）时清空对话框。
 *
 * 展示：仅应用内对话框 —— 不写数据库通知、不发系统通知。
 * 检查命令 reject 时静默（只打日志），与旧版一致。
 *
 * 多账号：账号维度 —— 聚合态不检查、对话框隐藏；聚焦态以聚焦账号身份检查 / 领取，
 * 对话框只在该账号在视角内时显示（后端返回的 `ownerUserId` 归账号）。
 * 领取前用 `resolveActingUserId()` 复核一次动作身份，与检查时固化的值不一致
 * （聚焦 / 会话在检查之后变过）就关掉对话框、一条命令都不发。
 */
export type FreeStoreNoticeDialog = {
    visible: boolean;
    listings: FreeStoreListing[];
    ownerUserId: string;
    /** 检查时的动作身份；领取 / 写失败列表沿用它，领取前会再复核一次。 */
    actingUserId: string | null;
};

const CLOSED_DIALOG: FreeStoreNoticeDialog = Object.freeze({
    visible: false,
    listings: [],
    ownerUserId: '',
    actingUserId: null
});

export type FreeStoreNoticeController = {
    dialog: FreeStoreNoticeDialog;
    isClaiming: boolean;
    dontShowAgain: boolean;
    setDontShowAgain: (value: boolean) => void;
    closeDialog: () => void;
    claim: () => Promise<void>;
};

export function useFreeStoreNotice(): FreeStoreNoticeController {
    const { t } = useTranslation();
    const sessionUserId = useRuntimeStore(
        (state) =>
            state.auth.currentUserId || state.auth.currentUserSnapshot?.id || ''
    );
    const locked = useAccountBoundActionsLocked();
    const ownerScope = useOwnerDataScope();
    const viewingUserId =
        (ownerScope?.length === 1 ? ownerScope[0] : '') || sessionUserId;

    const [enabled, setEnabled] = useConfigBoolPreference(
        FREE_STORE_NOTIFICATIONS_CONFIG_KEY,
        true
    );
    const [dialogState, setDialogState] =
        useState<FreeStoreNoticeDialog>(CLOSED_DIALOG);
    const [isClaiming, setIsClaiming] = useState(false);
    const [dontShowAgain, setDontShowAgain] = useState(false);

    const runCheck = useCallback(async () => {
        // 开关关 / 聚合态 / 未登录：一律不调用检查命令。
        if (!enabled || locked || !sessionUserId) {
            return;
        }
        const actingUserId = resolveActingUserId() ?? null;
        try {
            const result = await checkFreeStoreListings(actingUserId);
            if (result.listings.length === 0) {
                return;
            }
            setDialogState((current) => {
                // 对话框已开（且属于同一账号）→ append；否则替换（旧版口径）。
                const dialogOpen =
                    current.visible &&
                    current.ownerUserId === result.ownerUserId;
                return {
                    visible: true,
                    ownerUserId: result.ownerUserId,
                    actingUserId,
                    listings: mergeFreeStoreListings({
                        current: dialogOpen ? current.listings : [],
                        incoming: result.listings,
                        dialogOpen
                    })
                };
            });
        } catch (error) {
            // 旧版：检查失败只打日志，不弹窗。
            console.error('Failed to check free store items:', error);
        }
    }, [enabled, locked, sessionUserId]);

    const runCheckRef = useRef(runCheck);
    useEffect(() => {
        runCheckRef.current = runCheck;
    }, [runCheck]);

    const sessionUserIdRef = useRef(sessionUserId);

    // 登录后 60 秒首次检查，之后每 3 小时一次；登出 / 换会话账号时重置。
    useEffect(() => {
        if (sessionUserIdRef.current !== sessionUserId) {
            sessionUserIdRef.current = sessionUserId;
            // 会话账号换了（含 S1 → S2 的非登出轮换）：对话框里的
            // `ownerUserId` / `actingUserId` 属于**旧**会话。留着的话，
            // 用户聚焦旧 owner 时对话框会重新可见，领取命令却以 `null`
            // 发出去 → 后端把 null 解析成**当前**会话，用新会话的凭据去领
            // 旧账号的物品，失败列表还会写进新会话的去重键。
            setDialogState(CLOSED_DIALOG);
        }
        if (!sessionUserId) {
            return undefined;
        }
        let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(
            function tick() {
                void runCheckRef.current();
                timer = setTimeout(tick, FREE_STORE_CHECK_INTERVAL_MS);
            },
            FREE_STORE_FIRST_CHECK_DELAY_MS
        );
        return () => {
            if (timer !== undefined) {
                clearTimeout(timer);
            }
        };
    }, [sessionUserId]);

    // 开关翻转（跳过首次水合）：关 → 隐藏并清空；开 → 立即检查。
    const enabledRef = useRef<boolean | null>(null);
    useEffect(() => {
        const previous = enabledRef.current;
        enabledRef.current = enabled;
        if (previous === null || previous === enabled) {
            return;
        }
        if (!enabled) {
            setDialogState(CLOSED_DIALOG);
            return;
        }
        void runCheckRef.current();
    }, [enabled]);

    // 聚合态 / 视角账号不是检查时的账号：整窗不显示（状态保留，回到该账号时再显示）。
    const dialog = useMemo<FreeStoreNoticeDialog>(() => {
        if (
            !dialogState.visible ||
            locked ||
            dialogState.ownerUserId !== viewingUserId
        ) {
            return CLOSED_DIALOG;
        }
        return dialogState;
    }, [dialogState, locked, viewingUserId]);

    const closeDialog = useCallback(() => {
        setDialogState(CLOSED_DIALOG);
        if (dontShowAgain && enabled) {
            // 「不再显示」= 整个功能关掉（旧版 `setFreeStoreItemNotifications()` 翻转）。
            setEnabled(false);
        }
        setDontShowAgain(false);
    }, [dontShowAgain, enabled, setEnabled]);

    const claim = useCallback(async () => {
        if (isClaiming || !dialog.visible || dialog.listings.length === 0) {
            return;
        }
        // 领取前用**与检查时同一个解析函数**复核动作身份：检查之后聚焦 /
        // 会话变过，固化下来的 `actingUserId` 就不能再拿去发命令
        // （`null` 会被后端解析成当前会话 —— 那是另一个账号的凭据）。
        // 身份对不上：直接关掉对话框，一条命令都不发。
        const actingUserId = resolveActingUserId() ?? null;
        if (actingUserId !== dialog.actingUserId) {
            setDialogState(CLOSED_DIALOG);
            return;
        }
        setIsClaiming(true);
        try {
            const { claimed, failedListingIds } = await claimFreeStoreListings(
                dialog.listings,
                actingUserId
            );
            // 失败的 id 写入持久化失败列表（之后永不提示）。
            await addFreeStoreListingFailures(failedListingIds, actingUserId);
            if (claimed > 0) {
                toast.add({
                    type: 'success',
                    title: t(`${FREE_STORE_I18N}.claim_success`, {
                        count: claimed,
                        defaultValue: 'Claimed {count} free item(s)'
                    })
                });
            }
        } catch (error) {
            console.error('Failed to claim free store items:', error);
            toast.add({
                type: 'error',
                title: actionErrorTitle(
                    error,
                    t(`${FREE_STORE_I18N}.claim_failed`, {
                        defaultValue: "Couldn't claim the free items"
                    }),
                    actingUserId ?? undefined
                )
            });
        } finally {
            setIsClaiming(false);
            closeDialog();
            // 旧版 `userStore.getAllProductPurchases()`：领取结束后刷新全量购买记录。
            void refreshPurchasesCache(dialog.ownerUserId, actingUserId).catch(
                (refreshError: unknown) => {
                    console.error(refreshError);
                }
            );
        }
    }, [closeDialog, dialog, isClaiming, t]);

    return {
        dialog,
        isClaiming,
        dontShowAgain,
        setDontShowAgain,
        closeDialog,
        claim
    };
}
