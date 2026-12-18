/**
 * 「解析链接」弹窗的开关：任何页面都能用 `useLinkParseStore.getState().openDialog()`
 * 打开它（弹窗本体挂在 `src/app/GlobalHosts.tsx`，全局只挂一次）。
 */

import { create } from 'zustand';

type LinkParseState = {
    open: boolean;
    /** 打开时预填的链接；带预填值打开会直接解析一次。 */
    prefill: string | null;
    openDialog: (prefill?: string) => void;
    closeDialog: () => void;
};

export const useLinkParseStore = create<LinkParseState>((set) => ({
    open: false,
    prefill: null,
    openDialog: (prefill) => {
        const text = prefill?.trim();
        set({ open: true, prefill: text ? text : null });
    },
    closeDialog: () => {
        set({ open: false, prefill: null });
    }
}));
