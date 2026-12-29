import { commands } from '@/platform/tauri/bindings';
import type { RegistryBackupMaintenanceResult } from '@/platform/tauri/bindings';
import { focusWindow } from '@/platform/tauri/webview';
import configRepository from '@/repositories/configRepository';
import { isHostCapabilityAvailable } from '@/services/hostCapabilityService';
import i18n from '@/services/i18nService';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { runRuntimeTelemetryJob } from './runtimeJobTelemetryService';

let inFlightMaintenance: Promise<void> | null = null;

async function runRegistryBackupMaintenance(reason: string) {
    if (!isHostCapabilityAvailable('registryPrefs')) {
        return;
    }

    if (inFlightMaintenance) {
        return inFlightMaintenance;
    }

    inFlightMaintenance = performRegistryBackupMaintenance(reason).finally(
        () => {
            inFlightMaintenance = null;
        }
    );
    return inFlightMaintenance;
}

async function performRegistryBackupMaintenance(reason: string) {
    let result: RegistryBackupMaintenanceResult;
    try {
        result = await commands.appRegistryBackupMaintenanceRun(reason);
    } catch (error) {
        console.warn(
            'Failed to run VRChat registry backup maintenance:',
            error
        );
        return;
    }

    const outcome = result?.outcome;
    if (outcome?.kind !== 'restorePromptNeeded') {
        return;
    }

    await commands.appEnsureMainWindow().catch((error) => {
        console.debug(
            '[registry-backup] ensure main window failed, focusing window instead:',
            error
        );
        return focusWindow().catch((focusError) => {
            console.debug(
                '[registry-backup] focus window fallback failed:',
                focusError
            );
        });
    });
    await useModalStore.getState().alert({
        title: i18n.t(
            'service.background_maintenance.label.vrchat_registry_backup'
        ),
        description: i18n.t(
            'service.background_maintenance.description.registry_backup_restore_description'
        )
    });
    useRuntimeStore.getState().setSystemHostOpen('registryBackupOpen', true);
    // 我们的改动：失败不再静默吞掉，记一条 debug（行为不变）。
    await focusWindow().catch((error) => {
        console.debug('[registry-backup] focus window failed:', error);
    });
    // 上游：结果改成 outcome 判别联合，restorePromptNeeded 一定带 backupDate，
    // 不再需要「有日期才确认」的旧判空。
    const acknowledgedDate =
        await commands.appRegistryBackupRestorePromptAcknowledge(
            outcome.backupDate
        );
    configRepository.applyServerEntry(
        'VRChatRegistryLastRestoreCheck',
        acknowledgedDate
    );
}

export async function runForegroundUpdateRegistryBackupMaintenance() {
    await runRegistryBackupMaintenance('foreground-update');
}

export async function runStartupMaintenance() {
    await runRuntimeTelemetryJob(
        {
            name: 'startupMaintenance',
            detail: 'Running startup registry maintenance.'
        },
        () => runRegistryBackupMaintenance('foreground-startup')
    );
}
