import { create } from 'zustand';

import type { AnnualRecapView } from '@/platform/tauri/bindings';

type AnnualRecapStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

type AnnualRecapStoreState = {
    status: AnnualRecapStatus;
    data: AnnualRecapView | null;
    /**
     * 这份数据属于哪个账号（预热 / 重新生成时盖章）。
     *
     * 与 `data` 同生共死：切换聚焦时 `reset()` 一起清空，
     * 界面上的「这是谁的回顾」只认这个章，不现算聚焦态。
     */
    ownerUserId: string;
    assetsReady: boolean;
    notified: boolean;
    promptOpen: boolean;
    overlayOpen: boolean;
    regenerating: boolean;
    startLoading(ownerUserId: string): void;
    finishLoading(ownerUserId: string, data: AnnualRecapView | null): void;
    failLoading(): void;
    reset(): void;
    setAssetsReady(ready: boolean): void;
    markNotified(): void;
    setPromptOpen(open: boolean): void;
    setOverlayOpen(open: boolean): void;
    setRegenerating(regenerating: boolean): void;
};

export const useAnnualRecapStore = create<AnnualRecapStoreState>(
    (set, get) => ({
        status: 'idle',
        data: null,
        ownerUserId: '',
        assetsReady: false,
        notified: false,
        promptOpen: false,
        overlayOpen: false,
        regenerating: false,
        startLoading(ownerUserId) {
            set({
                status: get().data ? 'ready' : 'loading',
                ownerUserId
            });
        },
        finishLoading(ownerUserId, data) {
            set({
                status: data ? 'ready' : 'empty',
                data,
                ownerUserId,
                assetsReady: false,
                notified: data?.notified ?? false
            });
        },
        failLoading() {
            set({ status: get().data ? 'ready' : 'error' });
        },
        reset() {
            set({
                status: 'idle',
                data: null,
                ownerUserId: '',
                assetsReady: false,
                notified: false,
                promptOpen: false,
                overlayOpen: false,
                regenerating: false
            });
        },
        setAssetsReady(assetsReady) {
            set({ assetsReady });
        },
        markNotified() {
            set({ notified: true });
        },
        setPromptOpen(promptOpen) {
            set({ promptOpen });
        },
        setOverlayOpen(overlayOpen) {
            set({ overlayOpen });
        },
        setRegenerating(regenerating) {
            set({ regenerating });
        }
    })
);
