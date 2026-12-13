import { create } from 'zustand';

import {
    MOBILE_INTERFACE_PREFERENCE_DEFAULTS,
    MOBILE_INTERFACE_PREFERENCE_KEYS,
    type MobileInterfacePreferenceKey,
    type MobileInterfacePreferences
} from './interfacePreferencesModel';

/**
 * 设置页「界面与显示」区块的镜像。
 *
 * 事实（落库的配置）留在后端，这里只镜像界面要画的值：
 *
 * - `status`：`host-unavailable` = 浏览器预览 / 没有 Tauri 宿主（不画假开关）；
 * - `saving`：按项记录在途写入，写失败时由控制器回滚该项；
 * - `saveError`：最近一次写失败的项 + 后端原始串（界面给「本地化文案 + 可展开详情」）。
 *
 * 这些是机器级偏好（不随账号变），所以没有账号维度的 `reset` 需求；
 * `reset()` 只给测试用。
 */
export type MobileInterfacePreferencesStatus =
    | 'idle'
    | 'loading'
    | 'ready'
    | 'error'
    | 'host-unavailable';

export type MobileInterfacePreferenceSaveError = {
    key: MobileInterfacePreferenceKey;
    detail: string;
};

type MobileInterfacePreferencesState = {
    status: MobileInterfacePreferencesStatus;
    error: string | null;
    preferences: MobileInterfacePreferences;
    saving: Record<MobileInterfacePreferenceKey, boolean>;
    saveError: MobileInterfacePreferenceSaveError | null;
    setLoading: () => void;
    setHostUnavailable: () => void;
    setLoadError: (error: string) => void;
    setPreferences: (preferences: MobileInterfacePreferences) => void;
    setSaving: (key: MobileInterfacePreferenceKey, saving: boolean) => void;
    setSaveError: (
        saveError: MobileInterfacePreferenceSaveError | null
    ) => void;
    reset: () => void;
};

function createSavingState(): Record<MobileInterfacePreferenceKey, boolean> {
    const saving = {} as Record<MobileInterfacePreferenceKey, boolean>;
    for (const key of MOBILE_INTERFACE_PREFERENCE_KEYS) {
        saving[key] = false;
    }
    return saving;
}

export const useMobileInterfacePreferencesStore =
    create<MobileInterfacePreferencesState>((set) => ({
        status: 'idle',
        error: null,
        preferences: { ...MOBILE_INTERFACE_PREFERENCE_DEFAULTS },
        saving: createSavingState(),
        saveError: null,
        setLoading() {
            set({ status: 'loading', error: null });
        },
        setHostUnavailable() {
            set({ status: 'host-unavailable', error: null });
        },
        setLoadError(error) {
            set({ status: 'error', error });
        },
        setPreferences(preferences) {
            set({ status: 'ready', error: null, preferences });
        },
        setSaving(key, saving) {
            set((state) => ({ saving: { ...state.saving, [key]: saving } }));
        },
        setSaveError(saveError) {
            set({ saveError });
        },
        reset() {
            set({
                status: 'idle',
                error: null,
                preferences: { ...MOBILE_INTERFACE_PREFERENCE_DEFAULTS },
                saving: createSavingState(),
                saveError: null
            });
        }
    }));
