import { useEffect, type ReactElement } from 'react';

import { initDLCXCoordinator } from '@/coordinators/dlcxCoordinator';
import { initDLCXIngestCoordinator } from '@/coordinators/dlcxIngestCoordinator';
import { clearIsolatedUserCache } from '@/features/cloud-lookup/dlcxIsolated';
import { OnboardingHost } from '@/features/onboarding/OnboardingHost';
import {
    startI18nLanguageSync,
    startReactRuntimeServices,
    startThemeModeSync
} from '@/services/runtimeBootstrapService';
import {
    registerDLCXCloudCacheInvalidator,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import { useDlcxWatchStore } from '@/state/dlcxWatchStore';

/** 已在运行 / 握手中 / 退避重连中：交给协调器（license / apiBase 变更时它会 restart）。 */
const RUNNING_WATCH_STATES = new Set(['connecting', 'live', 'reconnecting']);

export function AppBootstrap(): ReactElement {
    useEffect(() => startReactRuntimeServices(), []);
    useEffect(() => startI18nLanguageSync(), []);
    useEffect(() => startThemeModeSync(), []);
    // 只接线 (过滤谓词 / 分发回调 / 设置订阅), 不建流: 建流由下面的配置同步 effect 触发。
    useEffect(() => {
        initDLCXCoordinator();
    }, []);
    // 数据上报 (公开房间名单 / 匿名世界发现): 只接线, 两个开关默认关闭 → 不发任何请求。
    useEffect(() => {
        initDLCXIngestCoordinator();
    }, []);
    // 卡密 / 云端地址变更时要连 feature 层的隔离名单缓存一起清（设置页自己也会登记，
    // 这里保证「云端查询页内嵌表单」那条保存路径同样生效）。
    useEffect(
        () => registerDLCXCloudCacheInvalidator(clearIsolatedUserCache),
        []
    );
    // 云端观测 (SSE) 的启停跟随配置：配了卡密且「关注提醒 / 黑名单提醒」任一开启
    // → 连接；两个开关都关 → 断流。永久错误 (401 / 403 / 配置错误) 之后改配置即可
    // 恢复，这里在配置键变化时重新 start()。
    useEffect(() => {
        let disposed = false;
        let lastKey = '';
        const sync = () => {
            if (disposed) {
                return;
            }
            const settings = useDLCXSettingsStore.getState();
            const key = [
                settings.licenseKey,
                settings.apiBase,
                settings.enableWatchPush,
                settings.enableBlockAlerts
            ].join('\u0000');
            if (key === lastKey) {
                return;
            }
            lastKey = key;
            const watch = useDlcxWatchStore.getState();
            const shouldRun =
                Boolean(String(settings.licenseKey || '').trim()) &&
                (settings.enableWatchPush || settings.enableBlockAlerts);
            if (!shouldRun) {
                watch.stop();
                return;
            }
            if (RUNNING_WATCH_STATES.has(watch.connectionState)) {
                return;
            }
            watch.start();
        };
        void useDLCXSettingsStore
            .getState()
            .ensureLoaded()
            .then(sync)
            .catch(sync);
        const unsubscribe = useDLCXSettingsStore.subscribe(sync);
        return () => {
            disposed = true;
            unsubscribe();
        };
    }, []);
    // 新手向导宿主: 首次启动自动弹一次 (主界面就绪后延迟 + 不打断),
    // 设置页「重播向导」打开的也是这一个实例。
    return <OnboardingHost />;
}
