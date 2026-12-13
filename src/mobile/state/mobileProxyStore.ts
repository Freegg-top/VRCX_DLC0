import { create } from 'zustand';

/**
 * 设置页「显式代理」区块的镜像。
 *
 * 键名与桌面 `preferencesService` 一致（storage 表 `VRCX_ProxyServer` /
 * `VRCX_ProxyEnabled`，不是 configs 表）。`enabled` 的缺省口径照抄桌面
 * `resolveProxyEnabled`：没写过开关但填了地址 = 视为开启。
 */
type MobileProxyState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string | null;
    enabled: boolean;
    server: string;
    saving: boolean;
    testing: boolean;
    /** 最近一次「测试连接」的结果文案键与 HTTP 状态。 */
    testResult: { ok: boolean; status: number } | null;
    setLoading: () => void;
    setError: (error: string) => void;
    setSettings: (settings: { enabled: boolean; server: string }) => void;
    setSaving: (saving: boolean) => void;
    setTesting: (testing: boolean) => void;
    setTestResult: (testResult: { ok: boolean; status: number } | null) => void;
};

export const useMobileProxyStore = create<MobileProxyState>((set) => ({
    status: 'idle',
    error: null,
    enabled: false,
    server: '',
    saving: false,
    testing: false,
    testResult: null,
    setLoading() {
        set({ status: 'loading', error: null });
    },
    setError(error) {
        set({ status: 'error', error, saving: false, testing: false });
    },
    setSettings({ enabled, server }) {
        set({
            status: 'ready',
            error: null,
            enabled,
            server,
            testResult: null
        });
    },
    setSaving(saving) {
        set({ saving });
    },
    setTesting(testing) {
        set({ testing });
    },
    setTestResult(testResult) {
        set({ testResult });
    }
}));
