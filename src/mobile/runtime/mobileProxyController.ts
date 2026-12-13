import { commands } from '../bindings';
import { useMobileProxyStore } from '../state/mobileProxyStore';

/**
 * 显式代理控制器。
 *
 * - 读写：storage 表（`storage__get_all` / `storage__set`），键名与桌面一致；
 * - 测试：`app__proxy_settings_test`，返回归一后的地址与 HTTP 状态；
 * - 生效时机：桌面要「保存并重启」，安卓没有重启命令，这里只提示重启后生效。
 */

const SERVER_KEY = 'VRCX_ProxyServer';
const ENABLED_KEY = 'VRCX_ProxyEnabled';

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

/** 桌面 `resolveProxyEnabled`：显式写过开关按开关，否则「填了地址 = 开」。 */
function resolveEnabled(raw: string, server: string): boolean {
    const text = raw.trim();
    if (text) {
        return ['true', '1', 'yes', 'on'].includes(text.toLowerCase());
    }
    return server.trim() !== '';
}

export async function loadMobileProxySettings(): Promise<void> {
    useMobileProxyStore.getState().setLoading();
    try {
        const entries = await commands.storageGetAll();
        const server = String(entries?.[SERVER_KEY] ?? '').trim();
        const enabled = resolveEnabled(
            String(entries?.[ENABLED_KEY] ?? ''),
            server
        );
        useMobileProxyStore.getState().setSettings({ enabled, server });
    } catch (error) {
        useMobileProxyStore.getState().setError(errorMessage(error));
    }
}

export async function saveMobileProxySettings(settings: {
    enabled: boolean;
    server: string;
}): Promise<void> {
    const store = useMobileProxyStore.getState();
    store.setSaving(true);
    try {
        const server = settings.server.trim();
        await commands.storageSet(SERVER_KEY, server);
        await commands.storageSet(
            ENABLED_KEY,
            settings.enabled ? 'true' : 'false'
        );
        useMobileProxyStore
            .getState()
            .setSettings({ enabled: settings.enabled, server });
    } catch (error) {
        store.setError(errorMessage(error));
        throw error;
    } finally {
        useMobileProxyStore.getState().setSaving(false);
    }
}

export async function testMobileProxy(server: string): Promise<void> {
    const store = useMobileProxyStore.getState();
    store.setTesting(true);
    store.setTestResult(null);
    try {
        const result = await commands.appProxySettingsTest({
            proxy: server.trim()
        });
        const status = Number(result?.status ?? 0);
        useMobileProxyStore
            .getState()
            .setTestResult({ ok: status >= 200 && status < 400, status });
    } catch (error) {
        store.setError(errorMessage(error));
        throw error;
    } finally {
        useMobileProxyStore.getState().setTesting(false);
    }
}
