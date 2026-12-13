import { create } from 'zustand';

import type { SavedAuthSnapshot } from '../bindings';

/**
 * 移动端登录交互态。
 *
 * 「是否已登录」这一事实仍然由后端会话投影决定（`src/state/sessionStore`），
 * 这里只保存移动端登录流程的交互态：表单忙碌、2FA 挑战、设备审批、错误文案。
 */
export type MobileTwoFactorChallenge = {
    attemptId: string;
    methods: string[];
    mode: string;
    error: string | null;
};

export type MobileDeviceApproval = {
    attemptId: string;
    verificationUrl: string;
    expiresAt: number;
};

type MobileAuthState = {
    /** 冷启动：正在向后端要一次运行时快照。 */
    booting: boolean;
    bootError: string | null;
    /** 本地视觉自检的假数据模式（不连后端）。 */
    previewMock: boolean;
    busy: boolean;
    error: string | null;
    challenge: MobileTwoFactorChallenge | null;
    deviceApproval: MobileDeviceApproval | null;
    savedSnapshot: SavedAuthSnapshot | null;
    setBooting: (booting: boolean, bootError?: string | null) => void;
    setPreviewMock: (previewMock: boolean) => void;
    setBusy: (busy: boolean) => void;
    setError: (error: string | null) => void;
    setChallenge: (challenge: MobileTwoFactorChallenge | null) => void;
    setDeviceApproval: (approval: MobileDeviceApproval | null) => void;
    setSavedSnapshot: (snapshot: SavedAuthSnapshot | null) => void;
    resetInteraction: () => void;
};

export const useMobileAuthStore = create<MobileAuthState>((set) => ({
    booting: true,
    bootError: null,
    previewMock: false,
    busy: false,
    error: null,
    challenge: null,
    deviceApproval: null,
    savedSnapshot: null,
    setBooting(booting, bootError = null) {
        set({ booting, bootError });
    },
    setPreviewMock(previewMock) {
        set({ previewMock });
    },
    setBusy(busy) {
        set({ busy });
    },
    setError(error) {
        set({ error });
    },
    setChallenge(challenge) {
        set({ challenge });
    },
    setDeviceApproval(deviceApproval) {
        set({ deviceApproval });
    },
    setSavedSnapshot(savedSnapshot) {
        set({ savedSnapshot });
    },
    resetInteraction() {
        set({
            busy: false,
            error: null,
            challenge: null,
            deviceApproval: null
        });
    }
}));
