import { create } from 'zustand';

import {
    MOBILE_NOTHING_OWNED,
    type MobileOwnedEconomyIds,
    type MobileStoreLicensedAvatarRow,
    type MobileStorePurchaseRow,
    type MobileStoreShelf,
    type MobileStoreTransactionRow,
    type MobileVrcPlusStatus
} from '../components/store/storeModel';

/**
 * 商城页的渲染镜像。
 *
 * 事实仍然在后端（货架 / 购买记录 / 余额 / 交易 / 已授权模型都是命令取回来的），
 * 这里只保存「当前视角账号的这份窗口」：
 *
 * - `shelves` / `owned` / `balance` / `vrcPlus`：商店页签要的事实（与桌面
 *   `useVrchatStore` 的状态一一对应）；
 * - `purchases` / `transactions` / `licensed`：三个记录页签各自的行 + 客户端分页；
 * - `pendingPurchase`：购买确认抽屉（发起确认那一刻固化的身份与成交价，
 *   提交前必须复核仍然成立）；
 * - `feedback`：购买结果提示（手机端没有桌面那套 toast 服务）。
 *
 * 换账号 / 登出 / 换视角时整份 `reset`（控制器负责调用）。
 */

/** 客户端分页：每次「加载更多」多渲染的 listing 条数。 */
export const MOBILE_STORE_LISTING_PAGE_STEP = 24;

/** 客户端分页：记录页签每次「加载更多」多渲染的行数。 */
export const MOBILE_STORE_ROW_PAGE_STEP = 30;

export type MobileStoreStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileStoreListStatus = 'idle' | 'loading' | 'ready' | 'error';

/** 记录页签的镜像（行 + 状态 + 客户端分页）。 */
export type MobileStoreListSlice<T> = {
    status: MobileStoreListStatus;
    /** 原始错误文案（只给「查看详情」用，界面不直接显示）。 */
    error: string | null;
    rows: T[];
    visibleCount: number;
};

/** 购买确认：发起确认那一刻固化的身份与成交价。 */
export type MobileStorePendingPurchase = {
    listingId: string;
    /** 发起确认时的成交价（VRC+ 折扣后）；提交前复核必须一致。 */
    price: number;
    ownerUserId: string;
    actingUserId: string | null;
};

/** 购买结果提示（替代桌面 toast）。 */
export type MobileStoreFeedback = {
    tone: 'success' | 'error';
    /** `mobile` 命名空间里的文案 key。 */
    messageKey: string;
    /** 后端原始错误串（只在「查看详情」里显示）。 */
    detail: string | null;
    /** 递增序号：同一份文案重复出现时界面也能重新提示。 */
    seq: number;
};

function emptySlice<T>(): MobileStoreListSlice<T> {
    return {
        status: 'idle',
        error: null,
        rows: [],
        visibleCount: MOBILE_STORE_ROW_PAGE_STEP
    };
}

type MobileStoreState = {
    status: MobileStoreStatus;
    /** 原始错误文案（只给「查看详情」用）。 */
    error: string | null;
    /** 当前数据所属的视角账号（换账号后旧数据作废）。 */
    ownerUserId: string;
    /** 当前视角账号的远端动作身份；`null` = 主会话。 */
    actingUserId: string | null;
    shelves: MobileStoreShelf[];
    owned: MobileOwnedEconomyIds;
    balance: number | null;
    /** `null` = 未知（禁止购买）。 */
    vrcPlus: MobileVrcPlusStatus;
    purchasingListingId: string;
    pendingPurchase: MobileStorePendingPurchase | null;
    feedback: MobileStoreFeedback | null;
    /** 商店页签已渲染的 listing 条数（客户端分页）。 */
    visibleListingCount: number;
    purchases: MobileStoreListSlice<MobileStorePurchaseRow>;
    transactions: MobileStoreListSlice<MobileStoreTransactionRow>;
    licensed: MobileStoreListSlice<MobileStoreLicensedAvatarRow>;
    setStatus: (status: MobileStoreStatus, error?: string | null) => void;
    setAccount: (ownerUserId: string, actingUserId: string | null) => void;
    setShelves: (shelves: MobileStoreShelf[]) => void;
    setOwned: (owned: MobileOwnedEconomyIds) => void;
    setBalance: (balance: number | null) => void;
    setVrcPlus: (vrcPlus: MobileVrcPlusStatus) => void;
    setPurchasingListingId: (listingId: string) => void;
    setPendingPurchase: (pending: MobileStorePendingPurchase | null) => void;
    setFeedback: (feedback: Omit<MobileStoreFeedback, 'seq'> | null) => void;
    showMoreListings: () => void;
    setPurchases: (
        status: MobileStoreListStatus,
        rows?: MobileStorePurchaseRow[],
        error?: string | null
    ) => void;
    setTransactions: (
        status: MobileStoreListStatus,
        rows?: MobileStoreTransactionRow[],
        error?: string | null
    ) => void;
    setLicensed: (
        status: MobileStoreListStatus,
        rows?: MobileStoreLicensedAvatarRow[],
        error?: string | null
    ) => void;
    showMorePurchases: () => void;
    showMoreTransactions: () => void;
    showMoreLicensed: () => void;
    reset: () => void;
};

const initialState = {
    status: 'idle' as MobileStoreStatus,
    error: null as string | null,
    ownerUserId: '',
    actingUserId: null as string | null,
    shelves: [] as MobileStoreShelf[],
    owned: MOBILE_NOTHING_OWNED as MobileOwnedEconomyIds,
    balance: null as number | null,
    vrcPlus: null as MobileVrcPlusStatus,
    purchasingListingId: '',
    pendingPurchase: null as MobileStorePendingPurchase | null,
    feedback: null as MobileStoreFeedback | null,
    visibleListingCount: MOBILE_STORE_LISTING_PAGE_STEP,
    purchases: emptySlice<MobileStorePurchaseRow>(),
    transactions: emptySlice<MobileStoreTransactionRow>(),
    licensed: emptySlice<MobileStoreLicensedAvatarRow>()
};

let feedbackSeq = 0;

export const useMobileStoreStore = create<MobileStoreState>((set) => ({
    ...initialState,
    setStatus(status, error = null) {
        set({ status, error });
    },
    setAccount(ownerUserId, actingUserId) {
        set({ ownerUserId, actingUserId });
    },
    setShelves(shelves) {
        set({ shelves });
    },
    setOwned(owned) {
        set({ owned });
    },
    setBalance(balance) {
        set({ balance });
    },
    setVrcPlus(vrcPlus) {
        set({ vrcPlus });
    },
    setPurchasingListingId(purchasingListingId) {
        set({ purchasingListingId });
    },
    setPendingPurchase(pendingPurchase) {
        set({ pendingPurchase });
    },
    setFeedback(feedback) {
        if (!feedback) {
            set({ feedback: null });
            return;
        }
        feedbackSeq += 1;
        set({ feedback: { ...feedback, seq: feedbackSeq } });
    },
    showMoreListings() {
        set((state) => ({
            visibleListingCount:
                state.visibleListingCount + MOBILE_STORE_LISTING_PAGE_STEP
        }));
    },
    setPurchases(status, rows, error = null) {
        set((state) => ({
            purchases: {
                status,
                error,
                rows: rows ?? state.purchases.rows,
                visibleCount: state.purchases.visibleCount
            }
        }));
    },
    setTransactions(status, rows, error = null) {
        set((state) => ({
            transactions: {
                status,
                error,
                rows: rows ?? state.transactions.rows,
                visibleCount: state.transactions.visibleCount
            }
        }));
    },
    setLicensed(status, rows, error = null) {
        set((state) => ({
            licensed: {
                status,
                error,
                rows: rows ?? state.licensed.rows,
                visibleCount: state.licensed.visibleCount
            }
        }));
    },
    showMorePurchases() {
        set((state) => ({
            purchases: {
                ...state.purchases,
                visibleCount:
                    state.purchases.visibleCount + MOBILE_STORE_ROW_PAGE_STEP
            }
        }));
    },
    showMoreTransactions() {
        set((state) => ({
            transactions: {
                ...state.transactions,
                visibleCount:
                    state.transactions.visibleCount + MOBILE_STORE_ROW_PAGE_STEP
            }
        }));
    },
    showMoreLicensed() {
        set((state) => ({
            licensed: {
                ...state.licensed,
                visibleCount:
                    state.licensed.visibleCount + MOBILE_STORE_ROW_PAGE_STEP
            }
        }));
    },
    reset() {
        set({ ...initialState });
    }
}));
