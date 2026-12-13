import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { useRuntimeStore } from '@/state/runtimeStore';

import { commands } from '../bindings';
import { readMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import {
    MOBILE_FREE_STORE_CHECK_INTERVAL_MS,
    MOBILE_FREE_STORE_FIRST_CHECK_DELAY_MS,
    MOBILE_FREE_STORE_NOTIFICATIONS_CONFIG_KEY,
    mergeFreeStoreListings,
    normalizeFreeStoreListing,
    type MobileFreeStoreListing
} from '../components/store/storeModel';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import {
    MOBILE_FREE_STORE_CLOSED_DIALOG,
    useMobileFreeStoreStore,
    type MobileFreeStoreDialog
} from '../state/mobileFreeStoreStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';
import {
    describeMobileActionError,
    refreshMobileStorePurchasesForOwner
} from './mobileStoreController';

/**
 * 免费商店物品提示控制器（桌面 `free-store/useFreeStoreNotice.ts` 的手机端落点）。
 *
 * 触发节奏（照旧版 `updateLoop` 的 `nextBundleCheck`）：
 * - 登录后约 60 秒首次检查，之后每 3 小时一次；
 * - 设置 `VRCX_freeStoreItemNotifications` 由 false 变 true 时立即检查；
 * - 为 false 时**不调用**检查命令，并隐藏已打开的对话框；
 * - 会话账号变了（登出，或 S1 → S2 的非登出轮换）时清空对话框并重置计时；
 * - 首次定时检查之后，账号视角切到**还没查过**的聚焦账号时立刻补查一次
 *   （否则「登录时在聚合态 → 60 秒那次被挡掉 → 要等 3 小时」）。
 *
 * 展示：仅应用内提示 —— 不写数据库通知、不发系统通知。检查命令 reject 时静默
 * （只打日志），与旧版一致。
 *
 * 多账号：账号维度 —— 聚合态不检查、对话框隐藏；聚焦态以聚焦账号身份检查 / 领取，
 * 对话框只在该账号在视角内时显示（后端返回的 `ownerUserId` 归账号）。领取前复核
 * 动作身份，与检查时固化的值不一致（聚焦 / 会话在检查之后变过）就关掉对话框、
 * 一条命令都不发。
 */

let timer: ReturnType<typeof setTimeout> | undefined;
let activeStarts = 0;
let unsubscribeRuntime: (() => void) | null = null;
let unsubscribeScope: (() => void) | null = null;
let lastSessionUserId = '';
let hydratePromise: Promise<void> | null = null;
/** 第一次定时检查是否已经跑过（之前不响应视角变化，保留登录后 60 秒的首次节奏）。 */
let firstTickDone = false;
/** 本次会话里已经检查过的取数账号（换聚焦账号时据此决定要不要立刻补查）。 */
let lastCheckedOwnerUserId = '';
/**
 * 上一次生效的开关值（用于识别「翻转」）。
 *
 * 初始值 = 界面默认值 `true`：桌面 `useConfigBoolPreference` 首次渲染就是默认 true，
 * 之后任何变化（包括从配置水合出 false）都算翻转 —— 关 → 隐藏并清空对话框。
 */
let enabledRef = true;

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

function currentSessionUserId(): string {
    const auth = useRuntimeStore.getState().auth;
    return normalizeUserId(auth.currentUserId || auth.currentUserSnapshot?.id);
}

/** `VRCX_xxx` → 后端 configs 表里的 `config:vrcx_xxx`（全小写，与 `configRepository` 同口径）。 */
function toConfigDbKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

function stopTimers(): void {
    if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
    }
}

function restartTimers(): void {
    stopTimers();
    if (!lastSessionUserId) {
        return;
    }
    timer = setTimeout(function tick() {
        firstTickDone = true;
        void runMobileFreeStoreCheck();
        timer = setTimeout(tick, MOBILE_FREE_STORE_CHECK_INTERVAL_MS);
    }, MOBILE_FREE_STORE_FIRST_CHECK_DELAY_MS);
}

/**
 * 账号视角变了：聚焦到某个还没查过的账号时立刻补查一次。
 *
 * 没有这一步的话「登录时在聚合态 → 60 秒那一次被聚合态挡掉 → 之后要等 3 小时」
 * （模拟器走查实测：聚焦后一直没有免费物品提示）。首次定时检查之前不响应，
 * 保留登录后 60 秒的节奏。
 */
function handleScopeChange(): void {
    if (!firstTickDone) {
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked || !owner.ownerUserId) {
        return;
    }
    if (lastCheckedOwnerUserId === owner.ownerUserId) {
        return;
    }
    void runMobileFreeStoreCheck();
}

/**
 * 应用开关值（桌面 `enabled` effect 的口径：只认「翻转」）。
 *
 * 关 → 隐藏并清空；开 → 立即检查。
 */
function applyEnabled(next: boolean, hydrated: boolean): void {
    const previous = enabledRef;
    enabledRef = next;
    useMobileFreeStoreStore.getState().setEnabled(next, hydrated);
    if (previous === next) {
        return;
    }
    if (!next) {
        useMobileFreeStoreStore
            .getState()
            .setDialog(MOBILE_FREE_STORE_CLOSED_DIALOG);
        return;
    }
    void runMobileFreeStoreCheck();
}

/**
 * 读取设置开关（`VRCX_freeStoreItemNotifications`，默认 true）。
 *
 * 幂等：提示宿主与设置页开关共用这一份水合，不会重复读。
 */
export function loadMobileFreeStoreNoticeEnabled(): Promise<void> {
    hydratePromise ??= (async () => {
        if (!isMobileHostAvailable()) {
            applyEnabled(true, false);
            return;
        }
        try {
            const rows = await commands.appConfigListValues();
            const dbKey = toConfigDbKey(
                MOBILE_FREE_STORE_NOTIFICATIONS_CONFIG_KEY
            );
            const entry = (rows ?? []).find(
                (row) => String(row?.key) === dbKey
            );
            const value =
                entry === undefined || entry.value === 'undefined'
                    ? true
                    : entry.value === 'true';
            applyEnabled(value, true);
        } catch (error) {
            console.debug(
                '[mobile-free-store] read preference failed:',
                describeMobileCommandError(error)
            );
            applyEnabled(true, false);
        }
    })();
    return hydratePromise;
}

/**
 * 写设置开关（设置页开关 / 提示里的「不再显示」都走这里）。
 *
 * 写入失败时回滚镜像，保证界面与后端一致。
 */
export async function setMobileFreeStoreNoticeEnabled(
    value: boolean
): Promise<void> {
    const previous = useMobileFreeStoreStore.getState().enabled;
    applyEnabled(value, true);
    if (!isMobileHostAvailable()) {
        return;
    }
    try {
        await commands.appConfigSetValues([
            {
                key: toConfigDbKey(MOBILE_FREE_STORE_NOTIFICATIONS_CONFIG_KEY),
                value: value ? 'true' : 'false'
            }
        ]);
    } catch (error) {
        console.debug(
            '[mobile-free-store] save preference failed:',
            describeMobileCommandError(error)
        );
        applyEnabled(previous, true);
        throw error;
    }
}

/**
 * 免费商店物品检查。
 *
 * 开关关 / 聚合态 / 未登录：一律不调用检查命令。过滤全在后端；命令 reject 时静默。
 */
export async function runMobileFreeStoreCheck(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const state = useMobileFreeStoreStore.getState();
    const sessionUserId = currentSessionUserId();
    if (!state.enabled || !sessionUserId) {
        return;
    }
    const owner = readMobileAccountBoundOwner();
    if (owner.locked) {
        return;
    }
    lastCheckedOwnerUserId = owner.ownerUserId;
    const actingUserId = owner.actingUserId;
    try {
        const result =
            await commands.appVrchatEconomyFreeStoreListingsCheck(actingUserId);
        const listings: MobileFreeStoreListing[] = [];
        for (const rawListing of result.listings ?? []) {
            const listing = normalizeFreeStoreListing(rawListing);
            if (listing) {
                listings.push(listing);
            }
        }
        if (listings.length === 0) {
            return;
        }
        useMobileFreeStoreStore.getState().setDialog(
            mergeDialog({
                current: useMobileFreeStoreStore.getState().dialog,
                incoming: listings,
                ownerUserId: String(result.ownerUserId ?? ''),
                actingUserId
            })
        );
    } catch (error) {
        // 旧版：检查失败只打日志，不弹窗。
        console.error('Failed to check free store items:', error);
    }
}

function mergeDialog({
    current,
    incoming,
    ownerUserId,
    actingUserId
}: {
    current: MobileFreeStoreDialog;
    incoming: readonly MobileFreeStoreListing[];
    ownerUserId: string;
    actingUserId: string | null;
}): MobileFreeStoreDialog {
    // 对话框已开（且属于同一账号）→ append；否则替换（旧版口径）。
    const dialogOpen = current.visible && current.ownerUserId === ownerUserId;
    return {
        visible: true,
        ownerUserId,
        actingUserId,
        listings: mergeFreeStoreListings({
            current: dialogOpen ? current.listings : [],
            incoming,
            dialogOpen
        })
    };
}

/** 「不再显示」复选框（勾上后关闭 = 整个功能关掉）。 */
export function setMobileFreeStoreDontShowAgain(value: boolean): void {
    useMobileFreeStoreStore.getState().setDontShowAgain(value);
}

/** 关闭提示；勾了「不再显示」= 关闭整个功能（桌面 `closeDialog`）。 */
export function closeMobileFreeStoreNotice(): void {
    const state = useMobileFreeStoreStore.getState();
    state.setDialog(MOBILE_FREE_STORE_CLOSED_DIALOG);
    if (state.dontShowAgain && state.enabled) {
        void setMobileFreeStoreNoticeEnabled(false).catch(() => undefined);
    }
    state.setDontShowAgain(false);
}

/**
 * 逐条领取免费物品（桌面 `claimFreeStoreListings`）：
 * 每条 `purchaseListing({ listingId, totalPrice: 0, quantity: 1 })`，
 * 单条失败只记录 id，不中断整批；失败 id 写入持久化失败列表（之后永不提示）。
 */
export async function claimMobileFreeStoreListings(): Promise<void> {
    const state = useMobileFreeStoreStore.getState();
    const dialog = state.dialog;
    if (state.isClaiming || !dialog.visible || dialog.listings.length === 0) {
        return;
    }
    // 领取前复核动作身份：检查之后聚焦 / 会话变过，固化下来的 `actingUserId`
    // 就不能再拿去发命令（`null` 会被后端解析成当前会话 —— 那是另一个账号的凭据）。
    // 身份对不上：直接关掉对话框，一条命令都不发。
    const owner = readMobileAccountBoundOwner();
    if (
        owner.locked ||
        owner.actingUserId !== dialog.actingUserId ||
        dialog.ownerUserId !== (owner.ownerUserId || currentSessionUserId())
    ) {
        state.setDialog(MOBILE_FREE_STORE_CLOSED_DIALOG);
        return;
    }
    const actingUserId = dialog.actingUserId;
    state.setIsClaiming(true);
    try {
        let claimed = 0;
        const failedListingIds: string[] = [];
        for (const listing of dialog.listings) {
            try {
                unwrapVrchatResponse(
                    await commands.appVrchatEconomyPurchaseListingPost(
                        { listingId: listing.id, totalPrice: 0, quantity: 1 },
                        actingUserId
                    ),
                    'economy/purchase/listing'
                );
                claimed += 1;
            } catch (error) {
                console.error('Error claiming free store item:', error);
                failedListingIds.push(listing.id);
            }
        }
        // 失败的 id 写入持久化失败列表（空数组不写，桌面同口径）。
        if (failedListingIds.length > 0) {
            await commands.appVrchatEconomyFreeStoreListingFailuresAdd(
                { listingIds: [...failedListingIds] },
                actingUserId
            );
        }
        if (claimed > 0) {
            useMobileFreeStoreStore.getState().setFeedback({
                tone: 'success',
                messageKey: 'freestore.claim_success',
                detail: null,
                count: claimed
            });
        }
    } catch (error) {
        console.error('Failed to claim free store items:', error);
        useMobileFreeStoreStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'freestore.claim_failed',
            detail: describeMobileActionError(error, actingUserId),
            count: null
        });
    } finally {
        useMobileFreeStoreStore.getState().setIsClaiming(false);
        closeMobileFreeStoreNotice();
        // 旧版 `userStore.getAllProductPurchases()`：领取结束后刷新全量购买记录。
        refreshMobileStorePurchasesForOwner(dialog.ownerUserId);
    }
}

/**
 * 启动免费物品提示（提示宿主常驻挂载时调一次）。
 *
 * 登录后就要开始计时（60 秒首次、之后每 3 小时），所以它常驻挂载，不走
 * 「首次打开才挂」的对话框宿主。返回清理函数（引用计数：最后一个宿主卸载才停）。
 */
export function startMobileFreeStoreNotice(): () => void {
    activeStarts += 1;
    if (activeStarts === 1) {
        lastSessionUserId = currentSessionUserId();
        void loadMobileFreeStoreNoticeEnabled();
        unsubscribeRuntime = useRuntimeStore.subscribe((state) => {
            const next = normalizeUserId(
                state.auth.currentUserId || state.auth.currentUserSnapshot?.id
            );
            if (next === lastSessionUserId) {
                return;
            }
            lastSessionUserId = next;
            // 会话账号换了（含 S1 → S2 的非登出轮换）：对话框里的 `ownerUserId` /
            // `actingUserId` 属于**旧**会话，留着会用新会话的凭据去领旧账号的物品。
            useMobileFreeStoreStore
                .getState()
                .setDialog(MOBILE_FREE_STORE_CLOSED_DIALOG);
            lastCheckedOwnerUserId = '';
            firstTickDone = false;
            restartTimers();
        });
        unsubscribeScope = useMobileAccountScopeStore.subscribe(() => {
            handleScopeChange();
        });
        restartTimers();
    }
    return () => {
        activeStarts = Math.max(0, activeStarts - 1);
        if (activeStarts > 0) {
            return;
        }
        stopTimers();
        unsubscribeRuntime?.();
        unsubscribeRuntime = null;
        unsubscribeScope?.();
        unsubscribeScope = null;
    };
}

/** 测试 / 登出时复位（计时器 + 镜像 + 水合记忆）。 */
export function resetMobileFreeStoreNotice(): void {
    stopTimers();
    activeStarts = 0;
    unsubscribeRuntime?.();
    unsubscribeRuntime = null;
    unsubscribeScope?.();
    unsubscribeScope = null;
    lastSessionUserId = '';
    lastCheckedOwnerUserId = '';
    firstTickDone = false;
    hydratePromise = null;
    enabledRef = true;
    useMobileFreeStoreStore.getState().reset();
}
