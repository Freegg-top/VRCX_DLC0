import { create } from 'zustand';

import type { MobileFreeStoreListing } from '../components/store/storeModel';

/**
 * 免费商店物品提示的渲染镜像。
 *
 * 事实仍然在后端（`app__vrchat_economy_free_store_listings_check` 已经做过
 * 「非 active / 非免费 / 已拥有 / 本会话已提示 / 失败列表 / 更大 bundle 的子项」
 * 全部过滤），这里只保存「开关 + 当前对话框 + 领取中 + 结果提示」。
 *
 * `dialog` 是**原始**状态：聚合态 / 视角账号不是检查时的账号时整窗不显示由界面
 * 派生（状态保留，回到该账号时再显示），控制器领取前会再复核一次身份。
 */

/** 提示对话框（桌面 `FreeStoreNoticeDialog`）。 */
export type MobileFreeStoreDialog = {
    visible: boolean;
    listings: MobileFreeStoreListing[];
    ownerUserId: string;
    /** 检查时的动作身份；领取 / 写失败列表沿用它，领取前会再复核一次。 */
    actingUserId: string | null;
};

export const MOBILE_FREE_STORE_CLOSED_DIALOG: MobileFreeStoreDialog =
    Object.freeze({
        visible: false,
        listings: [] as MobileFreeStoreListing[],
        ownerUserId: '',
        actingUserId: null
    });

/** 领取结果提示（替代桌面 toast）。 */
export type MobileFreeStoreFeedback = {
    tone: 'success' | 'error';
    /** `mobile` 命名空间里的文案 key。 */
    messageKey: string;
    /** 后端原始错误串（只在「查看详情」里显示）。 */
    detail: string | null;
    /** 成功条数（`claim_success` 文案的插值）。 */
    count: number | null;
    /** 递增序号：同一份文案重复出现时界面也能重新提示。 */
    seq: number;
};

type MobileFreeStoreState = {
    /** 设置开关 `VRCX_freeStoreItemNotifications`（水合前按默认 true）。 */
    enabled: boolean;
    /** 配置是否已经从后端读过一次。 */
    hydrated: boolean;
    dialog: MobileFreeStoreDialog;
    isClaiming: boolean;
    dontShowAgain: boolean;
    feedback: MobileFreeStoreFeedback | null;
    setEnabled: (enabled: boolean, hydrated: boolean) => void;
    setDialog: (dialog: MobileFreeStoreDialog) => void;
    setIsClaiming: (isClaiming: boolean) => void;
    setDontShowAgain: (dontShowAgain: boolean) => void;
    setFeedback: (
        feedback: Omit<MobileFreeStoreFeedback, 'seq'> | null
    ) => void;
    reset: () => void;
};

const initialState = {
    enabled: true,
    hydrated: false,
    dialog: MOBILE_FREE_STORE_CLOSED_DIALOG as MobileFreeStoreDialog,
    isClaiming: false,
    dontShowAgain: false,
    feedback: null as MobileFreeStoreFeedback | null
};

let feedbackSeq = 0;

export const useMobileFreeStoreStore = create<MobileFreeStoreState>((set) => ({
    ...initialState,
    setEnabled(enabled, hydrated) {
        set({ enabled, hydrated });
    },
    setDialog(dialog) {
        set({ dialog });
    },
    setIsClaiming(isClaiming) {
        set({ isClaiming });
    },
    setDontShowAgain(dontShowAgain) {
        set({ dontShowAgain });
    },
    setFeedback(feedback) {
        if (!feedback) {
            set({ feedback: null });
            return;
        }
        feedbackSeq += 1;
        set({ feedback: { ...feedback, seq: feedbackSeq } });
    },
    reset() {
        set({ ...initialState });
    }
}));
