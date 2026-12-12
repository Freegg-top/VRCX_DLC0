// 「从旧版导入数据」这一条件步骤的状态与动作。
//
// 检测走后端启动时缓存的 app__get_legacy_vrcx_migration_status: 只有「新版还没有任何
// 数据 + %APPDATA%\VRCX 里有可导入的旧库」时才是 detected && available, 其余情况
// (没装过旧版 / 已经导入过 / 旧库版本太新) 一律不加这一步。
//
// 导入本身完全复用既有的 promptLegacyVrcxForceMigration (与登录页、设置 → 高级里的
// 入口同一条链路), 这里只多做一件事: 导入前先看旧版是不是还在运行, 在运行就先提示
// 关掉, 不往「强制迁移」那条路上走。

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { commands } from '@/platform/tauri/bindings';
import type { LegacyVrcxMigrationStatus } from '@/platform/tauri/bindings';
import { promptLegacyVrcxForceMigration } from '@/services/legacyVrcxMigrationService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';

import { ONBOARDING_NS } from './onboardingI18n';

export type LegacyVrcxImport = {
    /** 旧版数据状态 (null = 还没查到 / 查询失败, 一律按「没有旧数据」处理)。 */
    status: LegacyVrcxMigrationStatus | null;
    /** detected && available: 只有这时向导才多出这一步。 */
    importable: boolean;
    /** 旧版 VRCX 是否正在运行 (走到这一步才查)。 */
    legacyRunning: boolean;
    /** 导入流程进行中 (等确认弹窗 / 等后端), 期间按钮禁用。 */
    busy: boolean;
    /** 重新查一次「旧版是否在运行」。 */
    refreshLegacyRunning: () => Promise<void>;
    /** 导入: 先查旧版进程, 在运行就提示先关掉; 否则交给既有迁移链路。 */
    startImport: () => Promise<void>;
};

/** 查不到就返回 null —— 调用方按「没有旧数据」处理, 绝不因此多出一步。 */
async function fetchLegacyStatus(): Promise<LegacyVrcxMigrationStatus | null> {
    try {
        return (await commands.appGetLegacyVrcxMigrationStatus()) ?? null;
    } catch (error: unknown) {
        console.warn(
            '[onboarding] failed to read the legacy VRCX migration status:',
            error
        );
        return null;
    }
}

/** null = 查不到进程状态 (后端自己会拦「旧版在运行且未放行」的导入)。 */
async function fetchLegacyRunning(): Promise<boolean | null> {
    try {
        return (await commands.appIsLegacyVrcxRunning()) === true;
    } catch (error: unknown) {
        console.warn(
            '[onboarding] failed to check whether the legacy VRCX is running:',
            error
        );
        return null;
    }
}

export function useLegacyVrcxImport(): LegacyVrcxImport {
    // 两套 t: 本步骤自己的文案走 dlcxOnboarding, 复用的迁移弹窗走默认命名空间。
    const { t } = useTranslation(ONBOARDING_NS);
    const { t: tApp } = useTranslation();
    const alert = useModalStore((state) => state.alert);
    const confirm = useModalStore((state) => state.confirm);
    const [status, setStatus] = useState<LegacyVrcxMigrationStatus | null>(
        null
    );
    const [legacyRunning, setLegacyRunning] = useState(false);
    const [busy, setBusy] = useState(false);
    const busyRef = useRef(false);
    const mountedRef = useRef(true);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    // 挂载即查一次 (向导宿主随 AppBootstrap 常驻): 弹开时步骤表已经是最终形态,
    // 不会先显示 11 步再跳成 12 步。
    useEffect(() => {
        let cancelled = false;
        void fetchLegacyStatus().then((next) => {
            if (!cancelled) {
                setStatus(next);
            }
        });
        return () => {
            cancelled = true;
        };
    }, []);

    const refreshLegacyRunning = useCallback(async () => {
        const running = await fetchLegacyRunning();
        if (mountedRef.current && running !== null) {
            setLegacyRunning(running);
        }
    }, []);

    const startImport = useCallback(async () => {
        if (busyRef.current) {
            return;
        }
        busyRef.current = true;
        setBusy(true);
        try {
            // 查不到进程状态就照常往下走: 既有的迁移链路与后端自己会拦「旧版在运行
            // 且未放行」的导入, 不会因为这里查不到就绕过检查。
            const running = (await fetchLegacyRunning()) === true;
            if (mountedRef.current) {
                setLegacyRunning(running);
            }
            if (running) {
                await alert({
                    title: t('legacy_import.running_alert_title'),
                    description: t('legacy_import.running_alert_description'),
                    confirmText: t('legacy_import.running_alert_confirm')
                });
                return;
            }
            await promptLegacyVrcxForceMigration({
                alert,
                confirm,
                t: tApp,
                toast
            });
        } finally {
            busyRef.current = false;
            if (mountedRef.current) {
                setBusy(false);
            }
        }
    }, [alert, confirm, t, tApp]);

    return {
        status,
        importable: status?.detected === true && status?.available === true,
        legacyRunning,
        busy,
        refreshLegacyRunning,
        startImport
    };
}
