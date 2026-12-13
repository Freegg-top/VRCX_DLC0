import { subscribeRuntimeEvent } from '@/services/runtime-event-bridge/subscription';

import { commands } from '../bindings';
import {
    MOBILE_DLCX_DEFAULT_API_BASE,
    MOBILE_DLCX_FEATURE_DEFAULTS,
    useMobileDlcxStore,
    type MobileDlcxFeatureKey,
    type MobileDlcxFeatures,
    type MobileDlcxLicenseStatus
} from '../state/mobileDlcxStore';

/**
 * 设置页「云端 DLCX」控制器。
 *
 * 口径照抄桌面：
 * - 配置键沿用旧版 configs 表 `VRCX_oversee_*`（`configRepository` 的键归一：
 *   `VRCX_xxx` → `config:vrcx_xxx`，全部小写）；
 * - 授权探测借一个不存在的观测 world 发轻量请求（`GET {base}/v1/instance/wrld_dlcx-probe:0?limit=1`），
 *   200 = 有效 / 401 = 卡密无效 / 403 = 已过期 / 其余与网络错误 = 无法连接；
 * - 观测流走 `app_dlcx_watch_start/stop`，状态由 `dlcx-watch-state` 事件给出
 *   （必须先订阅再调 start：后端在 start 返回前就会推 `connecting`）。
 */

/** 旧版配置键（与 `src/state/dlcxSettingsStore.ts` 的 `DLCX_CONFIG_KEYS` 一致）。 */
const CONFIG_KEYS: Record<
    MobileDlcxFeatureKey | 'licenseKey' | 'apiBase',
    string
> = {
    licenseKey: 'VRCX_oversee_licenseKey',
    apiBase: 'VRCX_oversee_apiBase',
    enableTrace: 'VRCX_oversee_enableTrace',
    enableWatchPush: 'VRCX_oversee_enableWatchPush',
    enableBlockAlerts: 'VRCX_oversee_enableBlockAlerts',
    ingestEnabled: 'VRCX_oversee_ingestEnabled',
    discoveryEnabled: 'VRCX_oversee_discoveryEnabled'
};

/** `VRCX_xxx` → 后端 configs 表里的 `config:vrcx_xxx`（全小写）。 */
function toConfigDbKey(key: string): string {
    const trimmed = key.trim();
    if (trimmed.startsWith('config:')) {
        return `config:${trimmed.slice(7).toLowerCase()}`;
    }
    const stripped = trimmed.startsWith('VRCX_') ? trimmed.slice(5) : trimmed;
    return `config:vrcx_${stripped.toLowerCase()}`;
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

function readBool(value: string | undefined, fallback: boolean): boolean {
    if (value === undefined || value === 'undefined') {
        return fallback;
    }
    return value === 'true';
}

async function writeConfig(key: string, value: string): Promise<void> {
    await commands.appConfigSetValues([{ key: toConfigDbKey(key), value }]);
}

export async function loadMobileDlcxSettings(): Promise<void> {
    const store = useMobileDlcxStore.getState();
    store.setLoading();
    try {
        const rows = await commands.appConfigListValues();
        const values = new Map(
            (rows ?? []).map((row) => [String(row.key), String(row.value)])
        );
        const read = (key: string) => values.get(toConfigDbKey(key));

        const features = {} as MobileDlcxFeatures;
        for (const feature of Object.keys(
            MOBILE_DLCX_FEATURE_DEFAULTS
        ) as MobileDlcxFeatureKey[]) {
            features[feature] = readBool(
                read(CONFIG_KEYS[feature]),
                MOBILE_DLCX_FEATURE_DEFAULTS[feature]
            );
        }

        useMobileDlcxStore.getState().setSettings({
            licenseKey: String(read(CONFIG_KEYS.licenseKey) ?? '').trim(),
            apiBase:
                String(read(CONFIG_KEYS.apiBase) ?? '').trim() ||
                MOBILE_DLCX_DEFAULT_API_BASE,
            features
        });
    } catch (error) {
        useMobileDlcxStore.getState().setError(errorMessage(error));
    }
}

export async function saveMobileDlcxLicenseKey(value: string): Promise<void> {
    const licenseKey = String(value ?? '').trim();
    await writeConfig(CONFIG_KEYS.licenseKey, licenseKey);
    useMobileDlcxStore.getState().setLicenseKey(licenseKey);
}

export async function saveMobileDlcxApiBase(value: string): Promise<void> {
    const apiBase = String(value ?? '').trim() || MOBILE_DLCX_DEFAULT_API_BASE;
    await writeConfig(CONFIG_KEYS.apiBase, apiBase);
    useMobileDlcxStore.getState().setApiBase(apiBase);
}

export async function saveMobileDlcxFeature(
    key: MobileDlcxFeatureKey,
    enabled: boolean
): Promise<void> {
    await writeConfig(CONFIG_KEYS[key], enabled ? 'true' : 'false');
    useMobileDlcxStore.getState().setFeature(key, enabled);
}

function mapProbeStatus(status: number): MobileDlcxLicenseStatus {
    if (status === 200) {
        return 'ok';
    }
    if (status === 401) {
        return 'invalid';
    }
    if (status === 403) {
        return 'expired';
    }
    return 'offline';
}

function probeUrl(apiBase: string): string {
    const base = (apiBase || MOBILE_DLCX_DEFAULT_API_BASE).replace(/\/+$/, '');
    const url = new URL(`${base}/v1/instance/wrld_dlcx-probe:0`);
    url.searchParams.set('limit', '1');
    return url.toString();
}

/** 探测已保存卡密的有效性；不抛错，状态写回 store。 */
export async function probeMobileDlcxLicense(): Promise<MobileDlcxLicenseStatus> {
    const store = useMobileDlcxStore.getState();
    const license = store.licenseKey.trim();
    if (!license) {
        store.setLicenseStatus('invalid');
        return 'invalid';
    }
    store.setLicenseStatus('checking');
    let result: MobileDlcxLicenseStatus;
    try {
        const response = await commands.appWebExecuteExternal({
            url: probeUrl(store.apiBase),
            method: 'GET',
            headers: { Authorization: `Bearer ${license}` }
        });
        result = mapProbeStatus(response.status);
    } catch (error) {
        console.debug('[mobile-settings] dlcx probe failed:', error);
        result = 'offline';
    }
    useMobileDlcxStore.getState().setLicenseStatus(result);
    return result;
}

let watchSubscription: Promise<() => void> | null = null;

function ensureWatchSubscription(): Promise<() => void> {
    watchSubscription ??= subscribeRuntimeEvent(
        'dlcx-watch-state',
        (payload) => {
            useMobileDlcxStore
                .getState()
                .setWatchState(payload.state, payload.message ?? null);
        }
    ).catch((error: unknown) => {
        console.debug(
            '[mobile-settings] dlcx watch subscription failed:',
            error
        );
        watchSubscription = null;
        return () => undefined;
    });
    return watchSubscription;
}

/** 连接观测流（先订阅状态事件再调 start；命令失败时把状态置为 error）。 */
export async function startMobileDlcxWatch(): Promise<void> {
    const store = useMobileDlcxStore.getState();
    const licenseKey = store.licenseKey.trim();
    if (!licenseKey) {
        throw new Error('DLCX license key is not configured');
    }
    await ensureWatchSubscription();
    store.setWatchState('connecting');
    try {
        await commands.appDlcxWatchStart(
            store.apiBase || MOBILE_DLCX_DEFAULT_API_BASE,
            licenseKey
        );
    } catch (error) {
        useMobileDlcxStore
            .getState()
            .setWatchState('error', errorMessage(error));
        throw error;
    }
}

/** 断开观测流（后端幂等，不发事件，状态由前端维护）。 */
export async function stopMobileDlcxWatch(): Promise<void> {
    try {
        await commands.appDlcxWatchStop();
    } finally {
        useMobileDlcxStore.getState().setWatchState('off');
    }
}
