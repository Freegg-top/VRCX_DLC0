import { create } from 'zustand';

/**
 * 设置页「云端 DLCX」区块的镜像。
 *
 * 配置键与旧版 / 桌面完全一致（configs 表 `VRCX_oversee_*`），默认值也照抄桌面
 * `dlcxSettingsStore`：观测历史 / 关注提醒 / 黑名单提醒默认开，数据上报默认关。
 */

export type MobileDlcxLicenseStatus =
    | 'unknown'
    | 'checking'
    | 'ok'
    | 'invalid'
    | 'expired'
    | 'offline';

export type MobileDlcxWatchState =
    | 'off'
    | 'connecting'
    | 'live'
    | 'error'
    | 'closed'
    | 'invalid'
    | 'expired';

export type MobileDlcxFeatureKey =
    | 'enableTrace'
    | 'enableWatchPush'
    | 'enableBlockAlerts'
    | 'ingestEnabled'
    | 'discoveryEnabled';

export type MobileDlcxFeatures = Record<MobileDlcxFeatureKey, boolean>;

type MobileDlcxState = {
    status: 'idle' | 'loading' | 'ready' | 'error';
    error: string | null;
    licenseKey: string;
    apiBase: string;
    licenseStatus: MobileDlcxLicenseStatus;
    features: MobileDlcxFeatures;
    watchState: MobileDlcxWatchState;
    watchMessage: string | null;
    setLoading: () => void;
    setError: (error: string) => void;
    setSettings: (settings: {
        licenseKey: string;
        apiBase: string;
        features: MobileDlcxFeatures;
    }) => void;
    setLicenseKey: (licenseKey: string) => void;
    setApiBase: (apiBase: string) => void;
    setLicenseStatus: (licenseStatus: MobileDlcxLicenseStatus) => void;
    setFeature: (key: MobileDlcxFeatureKey, enabled: boolean) => void;
    setWatchState: (
        watchState: MobileDlcxWatchState,
        watchMessage?: string | null
    ) => void;
};

export const MOBILE_DLCX_DEFAULT_API_BASE = 'https://api.freegg.top';

export const MOBILE_DLCX_FEATURE_DEFAULTS: MobileDlcxFeatures = {
    enableTrace: true,
    enableWatchPush: true,
    enableBlockAlerts: true,
    ingestEnabled: false,
    discoveryEnabled: false
};

const initialState = {
    status: 'idle' as const,
    error: null as string | null,
    licenseKey: '',
    apiBase: MOBILE_DLCX_DEFAULT_API_BASE,
    licenseStatus: 'unknown' as MobileDlcxLicenseStatus,
    features: { ...MOBILE_DLCX_FEATURE_DEFAULTS },
    watchState: 'off' as MobileDlcxWatchState,
    watchMessage: null as string | null
};

export const useMobileDlcxStore = create<MobileDlcxState>((set) => ({
    ...initialState,
    setLoading() {
        set({ status: 'loading', error: null });
    },
    setError(error) {
        set({ status: 'error', error });
    },
    setSettings(settings) {
        set({ status: 'ready', error: null, ...settings });
    },
    setLicenseKey(licenseKey) {
        set({ licenseKey, licenseStatus: 'unknown' });
    },
    setApiBase(apiBase) {
        set({ apiBase, licenseStatus: 'unknown' });
    },
    setLicenseStatus(licenseStatus) {
        set({ licenseStatus });
    },
    setFeature(key, enabled) {
        set((state) => ({
            features: { ...state.features, [key]: enabled }
        }));
    },
    setWatchState(watchState, watchMessage = null) {
        set({ watchState, watchMessage });
    }
}));
