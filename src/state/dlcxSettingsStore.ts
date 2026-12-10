import { create } from 'zustand';

import configRepository from '@/repositories/configRepository';

// DLCX 云端查询配置: 键名沿用旧版 configs 表 (VRCX_oversee_*)，
// 旧版安装升级后配置无缝继承。
export const DLCX_API_BASE = 'https://api.freegg.top';

export const DLCX_CONFIG_KEYS = Object.freeze({
    licenseKey: 'VRCX_oversee_licenseKey',
    apiBase: 'VRCX_oversee_apiBase',
    watchlist: 'VRCX_oversee_watchlist',
    cloudLookupTargets: 'VRCX_oversee_cloudLookupTargets',
    enableTrace: 'VRCX_oversee_enableTrace',
    enableWatchPush: 'VRCX_oversee_enableWatchPush',
    enableBlockAlerts: 'VRCX_oversee_enableBlockAlerts',
    ingestEnabled: 'VRCX_oversee_ingestEnabled',
    discoveryEnabled: 'VRCX_oversee_discoveryEnabled'
});

// 功能开关默认值沿用旧版 dlcx.js: 观测历史/关注提醒/黑名单提醒默认开启，
// 数据上报 (房间名单上传 / 匿名世界发现) 涉及隐私, 仅用户显式开启后工作。
const DLCX_FEATURE_DEFAULTS = Object.freeze({
    enableTrace: true,
    enableWatchPush: true,
    enableBlockAlerts: true,
    ingestEnabled: false,
    discoveryEnabled: false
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

type DLCXCloudCacheInvalidator = () => void;

const cloudCacheInvalidators = new Set<DLCXCloudCacheInvalidator>();

/**
 * 登记额外的云端缓存失效回调, 返回注销函数。
 *
 * store 不允许依赖 feature 模块 (.oxlintrc.json: services/state 不得 import
 * `@/features/**`), 所以 feature 层自带的缓存 (如 cloud-lookup 的隔离名单) 由
 * 上层模块自行登记, 授权/地址变更时统一回调。
 */
export function registerDLCXCloudCacheInvalidator(
    invalidator: DLCXCloudCacheInvalidator
): () => void {
    cloudCacheInvalidators.add(invalidator);
    return () => {
        cloudCacheInvalidators.delete(invalidator);
    };
}

/**
 * 授权/云端地址变更后清空云端缓存 (照旧版 dlcx.js 的 invalidateCloudUserDataCaches)。
 *
 * 服务层缓存 (dlcxUserCardData: 云端观测摘要 + 隔离名单) 走动态 import, 保持
 * store → service 单向依赖: dlcxApiService 反向引用本 store, 静态引入会形成模块环。
 * 模块尚未落地时静默跳过, 不影响保存本身。
 */
function invalidateCloudCaches() {
    void import('@/services/dlcxUserCardData')
        .then((module) => {
            module.clearCloudObservationCache();
        })
        .catch((error: unknown) => {
            console.error(
                '[dlcx] failed to invalidate cloud user data caches:',
                error
            );
        });
    for (const invalidate of cloudCacheInvalidators) {
        try {
            invalidate();
        } catch (error: unknown) {
            console.error(
                '[dlcx] cloud cache invalidator threw an error:',
                error
            );
        }
    }
}

export type DLCXSettingsStoreState = {
    status: 'idle' | 'loading' | 'ready';
    licenseKey: string;
    apiBase: string;
    licenseStatus: DLCXLicenseStatus;
    cloudLookupTargets: string[];
    /** 观测历史 (用户卡云端观测信息)。 */
    enableTrace: boolean;
    /** 关注提醒 (关注名单用户被观测到时推送)。 */
    enableWatchPush: boolean;
    /** 黑名单提醒 (被拉黑用户出现在附近时提醒)。 */
    enableBlockAlerts: boolean;
    /** 上报公开房间名单 (内测), 默认关闭。 */
    ingestEnabled: boolean;
    /** 匿名发现世界, 默认关闭。 */
    discoveryEnabled: boolean;
    ensureLoaded: () => Promise<void>;
    saveLicenseKey: (value: string) => Promise<void>;
    saveApiBase: (value: string) => Promise<void>;
    setLicenseStatus: (status: DLCXLicenseStatus) => void;
    saveEnableTrace: (enabled: boolean) => Promise<void>;
    saveEnableWatchPush: (enabled: boolean) => Promise<void>;
    saveEnableBlockAlerts: (enabled: boolean) => Promise<void>;
    saveIngestEnabled: (enabled: boolean) => Promise<void>;
    saveDiscoveryEnabled: (enabled: boolean) => Promise<void>;
    addCloudLookupTarget: (userId: string) => Promise<boolean>;
    removeCloudLookupTarget: (userId: string) => Promise<void>;
};

const initialState: Pick<
    DLCXSettingsStoreState,
    | 'status'
    | 'licenseKey'
    | 'apiBase'
    | 'licenseStatus'
    | 'cloudLookupTargets'
    | 'enableTrace'
    | 'enableWatchPush'
    | 'enableBlockAlerts'
    | 'ingestEnabled'
    | 'discoveryEnabled'
> = {
    status: 'idle',
    licenseKey: '',
    apiBase: DLCX_API_BASE,
    licenseStatus: 'unknown',
    cloudLookupTargets: [],
    enableTrace: DLCX_FEATURE_DEFAULTS.enableTrace,
    enableWatchPush: DLCX_FEATURE_DEFAULTS.enableWatchPush,
    enableBlockAlerts: DLCX_FEATURE_DEFAULTS.enableBlockAlerts,
    ingestEnabled: DLCX_FEATURE_DEFAULTS.ingestEnabled,
    discoveryEnabled: DLCX_FEATURE_DEFAULTS.discoveryEnabled
};

export const useDLCXSettingsStore = create<DLCXSettingsStoreState>()(
    (set, get) => ({
        ...initialState,
        async ensureLoaded() {
            if (get().status !== 'idle') {
                return;
            }
            set({ status: 'loading' });
            const [
                licenseKey,
                apiBase,
                cloudLookupTargets,
                enableTrace,
                enableWatchPush,
                enableBlockAlerts,
                ingestEnabled,
                discoveryEnabled
            ] = await Promise.all([
                configRepository.getString(DLCX_CONFIG_KEYS.licenseKey, ''),
                configRepository.getString(
                    DLCX_CONFIG_KEYS.apiBase,
                    DLCX_API_BASE
                ),
                configRepository.getString(
                    DLCX_CONFIG_KEYS.cloudLookupTargets,
                    '[]'
                ),
                configRepository.getBool(
                    DLCX_CONFIG_KEYS.enableTrace,
                    DLCX_FEATURE_DEFAULTS.enableTrace
                ),
                configRepository.getBool(
                    DLCX_CONFIG_KEYS.enableWatchPush,
                    DLCX_FEATURE_DEFAULTS.enableWatchPush
                ),
                configRepository.getBool(
                    DLCX_CONFIG_KEYS.enableBlockAlerts,
                    DLCX_FEATURE_DEFAULTS.enableBlockAlerts
                ),
                configRepository.getBool(
                    DLCX_CONFIG_KEYS.ingestEnabled,
                    DLCX_FEATURE_DEFAULTS.ingestEnabled
                ),
                configRepository.getBool(
                    DLCX_CONFIG_KEYS.discoveryEnabled,
                    DLCX_FEATURE_DEFAULTS.discoveryEnabled
                )
            ]);
            set({
                licenseKey: String(licenseKey || '').trim(),
                apiBase: String(apiBase || '').trim() || DLCX_API_BASE,
                cloudLookupTargets: parseUserIds(cloudLookupTargets),
                enableTrace: Boolean(enableTrace),
                enableWatchPush: Boolean(enableWatchPush),
                enableBlockAlerts: Boolean(enableBlockAlerts),
                ingestEnabled: Boolean(ingestEnabled),
                discoveryEnabled: Boolean(discoveryEnabled),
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
            invalidateCloudCaches();
        },
        async saveApiBase(value) {
            const apiBase = String(value || '').trim() || DLCX_API_BASE;
            set({ apiBase, licenseStatus: 'unknown' });
            await configRepository.setString(DLCX_CONFIG_KEYS.apiBase, apiBase);
            invalidateCloudCaches();
        },
        setLicenseStatus(status) {
            if (!DLCX_LICENSE_STATUSES.includes(status)) {
                return;
            }
            set({ licenseStatus: status });
        },
        async saveEnableTrace(enabled) {
            set({ enableTrace: Boolean(enabled) });
            await configRepository.setBool(
                DLCX_CONFIG_KEYS.enableTrace,
                Boolean(enabled)
            );
        },
        async saveEnableWatchPush(enabled) {
            set({ enableWatchPush: Boolean(enabled) });
            await configRepository.setBool(
                DLCX_CONFIG_KEYS.enableWatchPush,
                Boolean(enabled)
            );
        },
        async saveEnableBlockAlerts(enabled) {
            set({ enableBlockAlerts: Boolean(enabled) });
            await configRepository.setBool(
                DLCX_CONFIG_KEYS.enableBlockAlerts,
                Boolean(enabled)
            );
        },
        async saveIngestEnabled(enabled) {
            set({ ingestEnabled: Boolean(enabled) });
            await configRepository.setBool(
                DLCX_CONFIG_KEYS.ingestEnabled,
                Boolean(enabled)
            );
        },
        async saveDiscoveryEnabled(enabled) {
            set({ discoveryEnabled: Boolean(enabled) });
            await configRepository.setBool(
                DLCX_CONFIG_KEYS.discoveryEnabled,
                Boolean(enabled)
            );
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
