import { PlatformCommandError } from '@/platform/tauri/errors';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { isRecord } from '@/shared/utils/record';
import {
    useRuntimeStore,
    type CurrentUserSnapshotState
} from '@/state/runtimeStore';

import { commands } from '../bindings';
import {
    readMobileAccountBoundOwner,
    type MobileAccountBoundOwner
} from '../components/accounts/mobileAccountBoundOwner';
import {
    MOBILE_STORE_LICENSED_MAX_PAGES,
    MOBILE_STORE_LICENSED_PAGE_SIZE,
    MOBILE_STORE_PURCHASE_MAX_PAGES,
    MOBILE_STORE_PURCHASE_PAGE_SIZE,
    MOBILE_STORE_TRANSACTION_LIMIT,
    MOBILE_VRCHAT_STORE_IDS,
    buildPurchaseInput,
    collectOwnedIds,
    dedupePurchasesById,
    listingPurchasePrice,
    mergeStoreShelves,
    normalizeLicensedAvatarRow,
    normalizePurchaseRow,
    normalizeTransactionRow,
    parseShelfArray,
    profileHasVrcPlus,
    type MobilePurchaseListingInput,
    type MobileStoreLicensedAvatarRow,
    type MobileStoreListing,
    type MobileStorePurchaseRow,
    type MobileStoreShelf,
    type MobileStoreTransactionRow
} from '../components/store/storeModel';
import { useMobileStoreStore } from '../state/mobileStoreStore';
import {
    describeMobileCommandError,
    isMobileHostAvailable
} from './mobileHost';

/**
 * 商城页控制器：命令 + 副作用，事实仍然在后端。
 *
 * 机制逐条照桌面 `useVrchatStore` / `vrchatStoreService`：
 * - 打开 / 刷新：三家店货架 + 全量购买记录 + 余额一起拉（`Promise.all`）；
 * - 购买：确认（展示价 = VRC+ 折扣后的成交价）→ `quantity: 1` → 成功提示 →
 *   刷新余额；无论成败都重新拉全量购买记录；
 * - 视角账号切换：清空上一账号的货架 / 已拥有 / 余额 / VRC+，避免串号显示；
 * - 购买后的两个刷新用**发起时的身份**，刷新前必须复核身份没变；
 * - VRC+ 三态：会话账号读快照（同步已知）；聚焦副号等它自己的资料请求 settle
 *   （失败按 false）之前保持「未知」，未知时禁止购买 —— 应用后端不校验
 *   `totalPrice`，按上一账号的 VRC+ 提交就是按错价格下单。
 *
 * 与桌面的差异（手机端口径）：
 * - 聚合态由外壳整页锁定；这里 `locked` 时**不发任何命令**，绝不回退到当前会话账号；
 * - 桌面把余额 / 购买记录写回共享实体缓存（`vrchatEconomyRepository` /
 *   `queryKeys.economyPurchases`），手机端没有那份共享缓存，只更新本页镜像；
 * - 桌面用 toast 反馈，手机端没有 toast 服务，改写进镜像的 `feedback` 由界面展示。
 */

/** 进行中的请求序号：迟到的结果直接丢弃。 */
let shelvesSeq = 0;
let purchasesSeq = 0;
let transactionsSeq = 0;
let licensedSeq = 0;
let vrcPlusSeq = 0;

function normalizeUserId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 会话账号的 VRC+（读实时快照），带身份一致性校验。
 *
 * `auth.currentUserId` 与 `auth.currentUserSnapshot` 是两份数据：会话轮换 /
 * 重新登录的瞬间，账号 id 可能已经换成新会话账号、快照却还是旧账号的那一份。
 * 这时快照里的 VRC+ 属于**另一个账号**，按它展示 / 提交就是按错价下单。
 * 所以快照 id 对不上会话账号 id（含快照没有 id、根本无从核对）时一律返回
 * `null`（未知）。
 */
function resolveSessionVrcPlus(
    snapshot: CurrentUserSnapshotState | null,
    sessionUserId: string
): boolean | null {
    if (!sessionUserId || normalizeUserId(snapshot?.id) !== sessionUserId) {
        return null;
    }
    return Boolean(
        snapshot?.$isVRCPlus ||
        snapshot?.tags?.includes?.('system_supporter') ||
        snapshot?.hasVrcPlus === true
    );
}

/** 商城页的「视角账号」（与桌面 `useVrchatStoreAccount` 同一口径）。 */
export type MobileStoreAccount = {
    /** 视角账号 id（余额 / 购买记录的 `buyerId`）。 */
    ownerUserId: string;
    /** 命令级尾参：`null` = 活跃会话。 */
    actingUserId: string | null;
    /** 聚合态：整页锁定，不发任何命令。 */
    locked: boolean;
    /** 会话账号 id（未登录为空串）。 */
    sessionUserId: string;
    /** 视角账号是否就是会话账号（是 → VRC+ 直接读快照）。 */
    isSessionAccount: boolean;
    /** 会话账号快照里的 VRC+ 标记；`null` = 未知。 */
    sessionVrcPlus: boolean | null;
};

export function readMobileStoreAccount(): MobileStoreAccount {
    const owner: MobileAccountBoundOwner = readMobileAccountBoundOwner();
    const auth = useRuntimeStore.getState().auth;
    const sessionUserId = normalizeUserId(
        auth.currentUserId || auth.currentUserSnapshot?.id
    );
    return {
        ownerUserId: owner.ownerUserId,
        actingUserId: owner.actingUserId,
        locked: owner.locked,
        sessionUserId,
        isSessionAccount: owner.actingUserId === null,
        sessionVrcPlus: resolveSessionVrcPlus(
            auth.currentUserSnapshot,
            sessionUserId
        )
    };
}

function identityMatches(account: MobileStoreAccount): boolean {
    const now = readMobileStoreAccount();
    return (
        !now.locked &&
        now.ownerUserId === account.ownerUserId &&
        now.actingUserId === account.actingUserId
    );
}

/** 三家店货架合并（桌面 `fetchStoreShelves`）。 */
async function fetchStoreShelves(
    actingUserId: string | null
): Promise<MobileStoreShelf[]> {
    const responses = await Promise.all(
        MOBILE_VRCHAT_STORE_IDS.map((storeId) =>
            commands.appVrchatEconomyStoreShelvesGet({ storeId }, actingUserId)
        )
    );
    const rawShelves = responses.flatMap((response) =>
        parseShelfArray(
            unwrapVrchatResponse<unknown>(response, 'economy/store/shelves')
                .json
        )
    );
    return mergeStoreShelves(rawShelves);
}

/**
 * 全量购买记录（桌面 `fetchAllPurchases`）。
 *
 * - 每页 `n = 50`；
 * - `offset` 按**本页返回条数**递增；
 * - 翻到不足一页（< 50，含空页）即停；
 * - 全部按 `purchaseId` 去重。
 */
async function fetchAllPurchases(
    userId: string,
    actingUserId: string | null
): Promise<MobileStorePurchaseRow[]> {
    const rows: MobileStorePurchaseRow[] = [];
    let offset = 0;
    for (let page = 0; page < MOBILE_STORE_PURCHASE_MAX_PAGES; page += 1) {
        const json = unwrapVrchatResponse<unknown>(
            await commands.appVrchatEconomyPurchasesGet(
                {
                    buyerId: userId,
                    n: MOBILE_STORE_PURCHASE_PAGE_SIZE,
                    offset
                },
                actingUserId
            ),
            'economy/purchases'
        ).json;
        const batch = Array.isArray(json)
            ? json
                  .filter(isRecord)
                  .map((row) => normalizePurchaseRow(row))
                  .filter((row): row is MobileStorePurchaseRow => row !== null)
            : [];
        rows.push(...batch);
        if (batch.length < MOBILE_STORE_PURCHASE_PAGE_SIZE) {
            break;
        }
        offset += batch.length;
    }
    return dedupePurchasesById(rows);
}

/** 余额（桌面 `fetchCreditBalance`）。 */
async function fetchCreditBalance(
    userId: string,
    actingUserId: string | null
): Promise<number | null> {
    const json = unwrapVrchatResponse<unknown>(
        await commands.appVrchatEconomyBalanceGet({ userId }, actingUserId),
        `user/${encodeURIComponent(userId)}/economy/balance`
    ).json;
    const balance = isRecord(json) ? Number(json.balance) : Number.NaN;
    return Number.isFinite(balance) ? balance : null;
}

/**
 * 视角账号的 VRC+ 状态。
 *
 * 会话账号直接读实时快照（见 `readMobileStoreAccount`）；聚焦**非会话**账号时用
 * `app__vrchat_user_profile_self_get`（`GET profile/{acting 账号}?asSelf=true`），
 * 按该账号自己的凭据读取。
 */
async function fetchVrcPlusStatus(
    actingUserId: string | null
): Promise<boolean> {
    const json = unwrapVrchatResponse<unknown>(
        await commands.appVrchatUserProfileSelfGet(actingUserId),
        'profile/self'
    ).json;
    return profileHasVrcPlus(json);
}

/** 交易记录（桌面仓储层 `getTransactions`；命令没有 acting 形参，照桌面传参）。 */
async function fetchTransactions(
    userId: string
): Promise<MobileStoreTransactionRow[]> {
    const json = unwrapVrchatResponse<unknown>(
        await commands.appVrchatEconomyTransactionsGet({
            userId,
            n: MOBILE_STORE_TRANSACTION_LIMIT
        }),
        `user/${encodeURIComponent(userId)}/economy/transactions`
    ).json;
    const rows = isRecord(json) ? json.transactions : json;
    return Array.isArray(rows)
        ? rows
              .filter(isRecord)
              .map((row) => normalizeTransactionRow(row))
              .filter((row): row is MobileStoreTransactionRow => row !== null)
        : [];
}

/** 已授权模型（桌面仓储层 `getLicensedAvatars`：每页 100，逐页翻到不足一页）。 */
async function fetchLicensedAvatars(
    actingUserId: string | null
): Promise<MobileStoreLicensedAvatarRow[]> {
    const rows: MobileStoreLicensedAvatarRow[] = [];
    for (let page = 0; page < MOBILE_STORE_LICENSED_MAX_PAGES; page += 1) {
        const json = unwrapVrchatResponse<unknown>(
            await commands.appVrchatEconomyLicensedAvatarsGet(
                {
                    n: MOBILE_STORE_LICENSED_PAGE_SIZE,
                    offset: page * MOBILE_STORE_LICENSED_PAGE_SIZE
                },
                actingUserId
            ),
            'avatars/licensed'
        ).json;
        const batch = Array.isArray(json)
            ? json
                  .filter(isRecord)
                  .map((row) => normalizeLicensedAvatarRow(row))
                  .filter(
                      (row): row is MobileStoreLicensedAvatarRow => row !== null
                  )
            : [];
        rows.push(...batch);
        if (batch.length < MOBILE_STORE_LICENSED_PAGE_SIZE) {
            break;
        }
    }
    return rows;
}

/** 购买一条 listing（写操作；聚合态绝不发）。 */
async function purchaseStoreListing(
    input: MobilePurchaseListingInput,
    actingUserId: string | null
): Promise<void> {
    const account = readMobileStoreAccount();
    if (account.locked) {
        throw new Error('Account-bound action is locked in aggregate mode');
    }
    unwrapVrchatResponse(
        await commands.appVrchatEconomyPurchaseListingPost(input, actingUserId),
        'economy/purchase/listing'
    );
}

/**
 * 动作失败的原始详情（桌面 `actionErrorTitle` 同口径）：
 * 切身份（聚焦副号）时原样透出后端文案（凭据过期等），否则取 `Error.message`。
 */
export function describeMobileActionError(
    error: unknown,
    actingUserId: string | null
): string {
    if (actingUserId && error instanceof PlatformCommandError) {
        const cause = error.cause;
        if (isRecord(cause) && typeof cause.message === 'string') {
            const text = cause.message.trim();
            if (text) {
                return text;
            }
        }
    }
    return describeMobileCommandError(error);
}

function findListing(
    shelves: readonly MobileStoreShelf[],
    listingId: string
): MobileStoreListing | null {
    for (const shelf of shelves) {
        for (const listing of shelf.listings) {
            if (listing.id === listingId) {
                return listing;
            }
        }
    }
    return null;
}

/**
 * 拉商店页签要的三份事实（货架 + 全量购买记录 + 余额）。
 *
 * 换账号时上一个视角的数据全部作废（桌面切账号 effect 同口径）。
 */
export async function loadMobileStore(): Promise<void> {
    const store = useMobileStoreStore.getState();
    if (!isMobileHostAvailable()) {
        store.setStatus('host-unavailable');
        return;
    }
    const account = readMobileStoreAccount();
    if (account.locked || !account.ownerUserId) {
        // 聚合态 / 未登录：没有确定的取数账号，不发命令。
        resetMobileStore();
        useMobileStoreStore.getState().setStatus('idle');
        return;
    }
    if (store.ownerUserId && store.ownerUserId !== account.ownerUserId) {
        resetMobileStore();
    }

    const current = useMobileStoreStore.getState();
    shelvesSeq += 1;
    purchasesSeq += 1;
    vrcPlusSeq += 1;
    const shelfSeq = shelvesSeq;
    const purchaseSeq = purchasesSeq;
    const vrcSeq = vrcPlusSeq;
    current.setAccount(account.ownerUserId, account.actingUserId);
    // 已有行时页面照样渲染（刷新期间不清空列表），状态仍然走 loading ——
    // 与桌面 `isLoading` 同口径（刷新按钮转圈），失败时保留已加载的行。
    current.setStatus('loading');
    current.setPurchases('loading');
    // VRC+：会话账号读快照（同步已知）；聚焦副号回到「未知」，等它自己的资料 settle。
    current.setVrcPlus(
        account.isSessionAccount ? account.sessionVrcPlus : null
    );

    if (!account.isSessionAccount) {
        void resolveSecondaryVrcPlus(account, vrcSeq);
    }

    try {
        const [shelves, purchases, balance] = await Promise.all([
            fetchStoreShelves(account.actingUserId),
            fetchAllPurchases(account.ownerUserId, account.actingUserId),
            fetchCreditBalance(account.ownerUserId, account.actingUserId)
        ]);
        if (shelfSeq !== shelvesSeq || purchaseSeq !== purchasesSeq) {
            return;
        }
        if (!identityMatches(account)) {
            return;
        }
        const next = useMobileStoreStore.getState();
        next.setShelves(shelves);
        next.setBalance(balance);
        next.setOwned(collectOwnedIds(purchases, account.ownerUserId));
        next.setPurchases('ready', purchases);
        next.setStatus('ready');
    } catch (error) {
        if (shelfSeq !== shelvesSeq) {
            return;
        }
        const message = describeMobileCommandError(error);
        const next = useMobileStoreStore.getState();
        // 失败只标记错误态：**保留已加载的行**。
        next.setStatus('error', message);
        next.setPurchases('error', undefined, message);
    }
}

/** 聚焦副号的 VRC+：settle（成功 / 失败都算）之前保持「未知」。 */
async function resolveSecondaryVrcPlus(
    account: MobileStoreAccount,
    seq: number
): Promise<void> {
    try {
        const next = await fetchVrcPlusStatus(account.actingUserId);
        if (seq !== vrcPlusSeq || !identityMatches(account)) {
            return;
        }
        useMobileStoreStore.getState().setVrcPlus(next);
    } catch (error) {
        console.error('[mobile-store] VRC+ status failed:', error);
        if (seq !== vrcPlusSeq || !identityMatches(account)) {
            return;
        }
        // 失败也算 settle：按非 VRC+ 处理（原价），不再卡在未知。
        useMobileStoreStore.getState().setVrcPlus(false);
    }
}

/**
 * 会话账号的 VRC+ 跟着实时快照走（桌面是 effect 依赖 `sessionVrcPlus`）。
 *
 * 手机端控制器不是 hook，所以由页面在快照变化时调一次；只改这一个派生值，不重取数据。
 */
export function syncMobileStoreSessionVrcPlus(): void {
    const state = useMobileStoreStore.getState();
    const account = readMobileStoreAccount();
    if (
        account.locked ||
        !account.ownerUserId ||
        state.ownerUserId !== account.ownerUserId ||
        !account.isSessionAccount
    ) {
        return;
    }
    if (state.vrcPlus === account.sessionVrcPlus) {
        return;
    }
    // 作废在途的副号资料请求（视角已经回到会话账号）。
    vrcPlusSeq += 1;
    state.setVrcPlus(account.sessionVrcPlus);
}

/** 重新拉全量购买记录（刷新按钮 / 购买后 / 免费领取后）。 */
export async function loadMobileStorePurchases(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const account = readMobileStoreAccount();
    if (account.locked || !account.ownerUserId) {
        return;
    }
    const state = useMobileStoreStore.getState();
    if (state.ownerUserId && state.ownerUserId !== account.ownerUserId) {
        resetMobileStore();
    }
    purchasesSeq += 1;
    const seq = purchasesSeq;
    useMobileStoreStore.getState().setPurchases('loading');
    try {
        const purchases = await fetchAllPurchases(
            account.ownerUserId,
            account.actingUserId
        );
        if (seq !== purchasesSeq || !identityMatches(account)) {
            return;
        }
        const next = useMobileStoreStore.getState();
        next.setPurchases('ready', purchases);
        next.setOwned(collectOwnedIds(purchases, account.ownerUserId));
    } catch (error) {
        if (seq !== purchasesSeq) {
            return;
        }
        useMobileStoreStore
            .getState()
            .setPurchases(
                'error',
                undefined,
                describeMobileCommandError(error)
            );
    }
}

/** 交易记录（进入页签 / 刷新按钮）。 */
export async function loadMobileStoreTransactions(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const account = readMobileStoreAccount();
    if (account.locked || !account.ownerUserId) {
        return;
    }
    const state = useMobileStoreStore.getState();
    if (state.ownerUserId && state.ownerUserId !== account.ownerUserId) {
        resetMobileStore();
    }
    transactionsSeq += 1;
    const seq = transactionsSeq;
    useMobileStoreStore.getState().setTransactions('loading');
    try {
        const rows = await fetchTransactions(account.ownerUserId);
        if (seq !== transactionsSeq || !identityMatches(account)) {
            return;
        }
        useMobileStoreStore.getState().setTransactions('ready', rows);
    } catch (error) {
        if (seq !== transactionsSeq) {
            return;
        }
        useMobileStoreStore
            .getState()
            .setTransactions(
                'error',
                undefined,
                describeMobileCommandError(error)
            );
    }
}

/** 已授权模型（进入页签 / 刷新按钮）。 */
export async function loadMobileStoreLicensedAvatars(): Promise<void> {
    if (!isMobileHostAvailable()) {
        return;
    }
    const account = readMobileStoreAccount();
    if (account.locked || !account.ownerUserId) {
        return;
    }
    const state = useMobileStoreStore.getState();
    if (state.ownerUserId && state.ownerUserId !== account.ownerUserId) {
        resetMobileStore();
    }
    licensedSeq += 1;
    const seq = licensedSeq;
    useMobileStoreStore.getState().setLicensed('loading');
    try {
        const rows = await fetchLicensedAvatars(account.actingUserId);
        if (seq !== licensedSeq || !identityMatches(account)) {
            return;
        }
        useMobileStoreStore.getState().setLicensed('ready', rows);
    } catch (error) {
        if (seq !== licensedSeq) {
            return;
        }
        useMobileStoreStore
            .getState()
            .setLicensed('error', undefined, describeMobileCommandError(error));
    }
}

/**
 * 发起购买确认：固化**此刻**的动作身份与成交价。
 *
 * VRC+ 未知时成交价不可信，确认框都不开（桌面 `purchase` 的第一道闸）。
 */
export function requestMobileStorePurchase(listing: MobileStoreListing): void {
    if (!isMobileHostAvailable()) {
        return;
    }
    const state = useMobileStoreStore.getState();
    if (state.purchasingListingId || state.pendingPurchase) {
        return;
    }
    const account = readMobileStoreAccount();
    if (
        account.locked ||
        !account.ownerUserId ||
        account.ownerUserId !== state.ownerUserId
    ) {
        return;
    }
    const price = listingPurchasePrice(listing, state.vrcPlus);
    if (price === null) {
        return;
    }
    state.setPendingPurchase({
        listingId: listing.id,
        price,
        ownerUserId: account.ownerUserId,
        actingUserId: account.actingUserId
    });
}

/** 取消购买确认（不提交）。 */
export function cancelMobileStorePurchase(): void {
    useMobileStoreStore.getState().setPendingPurchase(null);
}

/**
 * 确认购买：复核身份 → 提交 → 成功提示 → 刷新余额；无论成败都重新拉购买记录。
 *
 * 点「确认」之后、发命令之前必须复核：确认期间切了聚焦 / 会话轮换 / VRC+ 变未知
 * 或价格变了，一律放弃 —— 绝不用旧闭包里的身份与价格提交（应用后端不校验
 * `totalPrice`，提交什么价由前端说了算）。
 */
export async function confirmMobileStorePurchase(): Promise<void> {
    const state = useMobileStoreStore.getState();
    const pending = state.pendingPurchase;
    if (!pending || state.purchasingListingId) {
        return;
    }
    const listing = findListing(state.shelves, pending.listingId);
    if (!listing) {
        state.setPendingPurchase(null);
        return;
    }
    const identityStillCurrent = () => {
        const now = readMobileStoreAccount();
        return (
            !now.locked &&
            now.ownerUserId === pending.ownerUserId &&
            now.actingUserId === pending.actingUserId
        );
    };
    const input = buildPurchaseInput(listing, state.vrcPlus);
    if (
        !identityStillCurrent() ||
        input === null ||
        input.totalPrice !== pending.price
    ) {
        state.setPendingPurchase(null);
        state.setFeedback({
            tone: 'error',
            messageKey: 'store.purchase_failed',
            detail: null
        });
        return;
    }

    state.setPendingPurchase(null);
    state.setPurchasingListingId(listing.id);
    try {
        await purchaseStoreListing(input, pending.actingUserId);
        useMobileStoreStore.getState().setFeedback({
            tone: 'success',
            messageKey: 'store.purchase_success',
            detail: null
        });
        // 请求在途期间切了聚焦 / 会话轮换：视图已经是另一个账号的了，这次刷新整次跳过。
        if (identityStillCurrent()) {
            await refreshMobileStoreBalance(identityStillCurrent);
        }
    } catch (error) {
        console.error('Failed to purchase listing', error);
        useMobileStoreStore.getState().setFeedback({
            tone: 'error',
            messageKey: 'store.purchase_failed',
            detail: describeMobileActionError(error, pending.actingUserId)
        });
    } finally {
        useMobileStoreStore.getState().setPurchasingListingId('');
        if (identityStillCurrent()) {
            void loadMobileStorePurchases();
        }
    }
}

async function refreshMobileStoreBalance(
    stillCurrent: () => boolean
): Promise<void> {
    const account = readMobileStoreAccount();
    try {
        const balance = await fetchCreditBalance(
            account.ownerUserId,
            account.actingUserId
        );
        if (!stillCurrent()) {
            return;
        }
        useMobileStoreStore.getState().setBalance(balance);
    } catch (error) {
        console.error('[mobile-store] balance refresh failed:', error);
    }
}

/** 免费领取结束后刷新购买记录（桌面 `refreshPurchasesCache` 的手机端落点）。 */
export function refreshMobileStorePurchasesForOwner(ownerUserId: string): void {
    const state = useMobileStoreStore.getState();
    if (!state.ownerUserId || state.ownerUserId !== ownerUserId) {
        return;
    }
    void loadMobileStorePurchases();
}

/** 登出 / 换账号 / 换视角时清空镜像。 */
export function resetMobileStore(): void {
    shelvesSeq += 1;
    purchasesSeq += 1;
    transactionsSeq += 1;
    licensedSeq += 1;
    vrcPlusSeq += 1;
    useMobileStoreStore.getState().reset();
}
