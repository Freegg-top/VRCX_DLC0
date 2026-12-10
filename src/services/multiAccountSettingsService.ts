import {
    commands,
    type AccountMultiAccountSettings
} from '@/platform/tauri/bindings';
import { useMultiAccountStore } from '@/state/multiAccountStore';

/**
 * 「多账号模式」总开关。
 *
 * 读写都直调 B 线命令 `appAccountMultiAccountSettingsGet/Set`
 * （后端落在 configs `multiAccountEnabled`，默认开）；
 * 关闭后第二实时通道与温备 worker 都跳过，全应用退回单账号样式。
 */

/** 默认开：保持现有行为零回归。 */
const DEFAULT_ENABLED = true;

function readEnabled(
    settings: AccountMultiAccountSettings | null | undefined
): boolean {
    return settings?.enabled !== false;
}

let loadPromise: Promise<void> | null = null;

/** 读取总开关；命令抛错时交给调用方（ensure 里按默认开兜底）。 */
export async function readMultiAccountEnabled(): Promise<boolean> {
    return readEnabled(await commands.appAccountMultiAccountSettingsGet());
}

/** 写入总开关并返回落库后的值；失败时抛给调用方回滚 UI。 */
export async function writeMultiAccountEnabled(
    enabled: boolean
): Promise<boolean> {
    return readEnabled(
        await commands.appAccountMultiAccountSettingsSet(enabled)
    );
}

/**
 * 幂等水合：首个调用方触发一次读取，结果写入 store。
 *
 * 读取失败按默认开处理（不打断渲染），并标记已水合避免反复重试。
 */
export function ensureMultiAccountSettingsLoaded(): Promise<void> {
    if (!loadPromise) {
        loadPromise = readMultiAccountEnabled()
            .then((enabled) => {
                useMultiAccountStore.getState().setEnabled(enabled);
            })
            .catch((error: unknown) => {
                console.warn(
                    'Failed to read the multi-account setting:',
                    error
                );
                useMultiAccountStore.getState().setEnabled(DEFAULT_ENABLED);
            })
            .finally(() => {
                useMultiAccountStore.getState().setHydrated(true);
            });
    }
    return loadPromise;
}

/** 测试用：清掉水合缓存，让下一次 ensure 重新读。 */
export function resetMultiAccountSettingsLoadCache() {
    loadPromise = null;
}
