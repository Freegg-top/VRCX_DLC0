import { create } from 'zustand';

/**
 * 手机端新手向导的开关状态。
 *
 * 与桌面 `features/onboarding/onboardingStore.ts` 同一分工：首次自动弹出与
 * 「重播向导」共用同一份 `open`；打开 / 关闭的副作用（记「已看过」）统一在
 * `MobileOnboardingDialog` 里处理，这里只管开关本身。
 */
type MobileOnboardingState = {
    open: boolean;
    openGuide(): void;
    closeGuide(): void;
};

export const useMobileOnboardingStore = create<MobileOnboardingState>(
    (set) => ({
        open: false,
        openGuide: () => set({ open: true }),
        closeGuide: () => set({ open: false })
    })
);

/** 命令式打开（设置页「重播向导」等非 React 场景）。 */
export function openMobileOnboardingGuide(): void {
    useMobileOnboardingStore.getState().openGuide();
}

export function closeMobileOnboardingGuide(): void {
    useMobileOnboardingStore.getState().closeGuide();
}

/** 测试用：复位开关状态。 */
export function resetMobileOnboardingStoreForTests(): void {
    useMobileOnboardingStore.setState({ open: false });
}
