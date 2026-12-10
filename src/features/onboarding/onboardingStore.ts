// 向导的开关状态: 设置页「重播向导」与首次自动弹出共用同一份 open。
// 打开/关闭的副作用 (记「已看过」) 在 OnboardingDialog 里统一处理。

import { create } from 'zustand';

type OnboardingState = {
    open: boolean;
    openGuide(): void;
    closeGuide(): void;
};

export const useOnboardingStore = create<OnboardingState>((set) => ({
    open: false,
    openGuide: () => set({ open: true }),
    closeGuide: () => set({ open: false })
}));

/** 命令式打开 (设置页按钮等非 React 场景)。 */
export function openOnboardingGuide() {
    useOnboardingStore.getState().openGuide();
}

export function closeOnboardingGuide() {
    useOnboardingStore.getState().closeGuide();
}

/** 测试用: 复位开关状态。 */
export function resetOnboardingStoreForTests() {
    useOnboardingStore.setState({ open: false });
}
