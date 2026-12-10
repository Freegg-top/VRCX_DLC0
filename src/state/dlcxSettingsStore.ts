import { create } from 'zustand';

import configRepository from '@/repositories/configRepository';

// DLCX 云端查询配置: 键名沿用旧版 configs 表 (VRCX_oversee_*)，
// 旧版安装升级后配置无缝继承。
export const DLCX_API_BASE = 'https://api.freegg.top';

export const DLCX_CONFIG_KEYS = Object.freeze({
    licenseKey: 'VRCX_oversee_licenseKey',
    apiBase: 'VRCX_oversee_apiBase',
    watchlist: 'VRCX_oversee_watchlist',
    cloudLookupTargets: 'VRCX_oversee_cloudLookupTargets'
});

// license 校验状态机取值 (非持久化, 由 dlcxApiService 探测/回写)。
export type DLCXLicenseStatus =
    | 'unknown'
    | 'checking'
    | 'ok'
    | 'invalid'
    | 'expired'
    | 'offline';

const DLCX_LICENSE_STATUSES: readonly DLCXLicenseStatus[] = [
    'unknown',
    'checking',
    'ok',
    'invalid',
    'expired',
    'offline'
];

/**
 * 校验并规范化云端查询目标 ID: trim + 转小写 + usr_ 前缀。
 * 与旧版 normalizeWatchId 一致，非法值返回空串。
 */
function normalizeCloudLookupId(id: unknown): string {
    const userId = String(id ?? '')
        .trim()
        .toLowerCase();
    return /^usr_[a-z0-9-]+$/.test(userId) ? userId : '';
}

/** 解析 targets 存储值: 非法 JSON / 非数组回退空列表，逐项校验去重。 */
function parseUserIds(raw: string): string[] {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return [];
    }
    if (!Array.isArray(parsed)) {
        return [];
    }
    return Array.from(
        new Set(parsed.map((id) => normalizeCloudLookupId(id)).filter(Boolean))
    );
}

export type DLCXSettingsStoreState = {
    status: 'idle' | 'loading' | 'ready';
    licenseKey: string;
    apiBase: string;
    licenseStatus: DLCXLicenseStatus;
    cloudLookupTargets: string[];
    ensureLoaded: () => Promise<void>;
    saveLicenseKey: (value: string) => Promise<void>;
    saveApiBase: (value: string) => Promise<void>;
    setLicenseStatus: (status: DLCXLicenseStatus) => void;
    addCloudLookupTarget: (userId: string) => Promise<boolean>;
    removeCloudLookupTarget: (userId: string) => Promise<void>;
};

const initialState: Pick<
    DLCXSettingsStoreState,
    'status' | 'licenseKey' | 'apiBase' | 'licenseStatus' | 'cloudLookupTargets'
> = {
    status: 'idle',
    licenseKey: '',
    apiBase: DLCX_API_BASE,
    licenseStatus: 'unknown',
    cloudLookupTargets: []
};

export const useDLCXSettingsStore = create<DLCXSettingsStoreState>()(
    (set, get) => ({
        ...initialState,
        async ensureLoaded() {
            if (get().status !== 'idle') {
                return;
            }
            set({ status: 'loading' });
            const [licenseKey, apiBase, cloudLookupTargets] = await Promise.all(
                [
                    configRepository.getString(DLCX_CONFIG_KEYS.licenseKey, ''),
                    configRepository.getString(
                        DLCX_CONFIG_KEYS.apiBase,
                        DLCX_API_BASE
                    ),
                    configRepository.getString(
                        DLCX_CONFIG_KEYS.cloudLookupTargets,
                        '[]'
                    )
                ]
            );
            set({
                licenseKey: String(licenseKey || '').trim(),
                apiBase: String(apiBase || '').trim() || DLCX_API_BASE,
                cloudLookupTargets: parseUserIds(cloudLookupTargets),
                status: 'ready'
            });
        },
        async saveLicenseKey(value) {
            const licenseKey = String(value || '').trim();
            set({ licenseKey, licenseStatus: 'unknown' });
            await configRepository.setString(
                DLCX_CONFIG_KEYS.licenseKey,
                licenseKey
            );
        },
        async saveApiBase(value) {
            const apiBase = String(value || '').trim() || DLCX_API_BASE;
            set({ apiBase, licenseStatus: 'unknown' });
            await configRepository.setString(DLCX_CONFIG_KEYS.apiBase, apiBase);
        },
        setLicenseStatus(status) {
            if (!DLCX_LICENSE_STATUSES.includes(status)) {
                return;
            }
            set({ licenseStatus: status });
        },
        async addCloudLookupTarget(userId) {
            const id = normalizeCloudLookupId(userId);
            if (!id) {
                return false;
            }
            const { cloudLookupTargets } = get();
            if (cloudLookupTargets.includes(id)) {
                return false;
            }
            const next = [...cloudLookupTargets, id];
            set({ cloudLookupTargets: next });
            await configRepository.setString(
                DLCX_CONFIG_KEYS.cloudLookupTargets,
                JSON.stringify(next)
            );
            return true;
        },
        async removeCloudLookupTarget(userId) {
            const id = normalizeCloudLookupId(userId);
            const { cloudLookupTargets } = get();
            if (!id || !cloudLookupTargets.includes(id)) {
                return;
            }
            const next = cloudLookupTargets.filter((entry) => entry !== id);
            set({ cloudLookupTargets: next });
            await configRepository.setString(
                DLCX_CONFIG_KEYS.cloudLookupTargets,
                JSON.stringify(next)
            );
        }
    })
);

const AVAILABLE_LICENSE_STATUSES = new Set<DLCXLicenseStatus>([
    'ok',
    'unknown',
    'checking'
]);

/**
 * License 门控: 未填 key 或已知不可用 (invalid/expired/offline) 时，
 * 所有云端数据区块保持不加载。unknown/checking 允许尝试请求。
 */
export function selectDLCXAvailable(state: {
    licenseKey: string;
    licenseStatus: DLCXLicenseStatus;
}): boolean {
    return (
        Boolean(state.licenseKey.trim()) &&
        AVAILABLE_LICENSE_STATUSES.has(state.licenseStatus)
    );
}

/** 重置 store (测试用)。 */
export function resetDLCXSettingsStoreForTests() {
    useDLCXSettingsStore.setState(initialState);
}
