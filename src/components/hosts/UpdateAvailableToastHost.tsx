import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { toast } from '@/services/toastService';
import {
    UPDATE_AVAILABLE_TOAST_ID,
    openLatestAvailableUpdateDialog,
    shouldShowUpdateUi
} from '@/services/updateInstallService';
import { useRuntimeStore } from '@/state/runtimeStore';

type UpdateLoopState = ReturnType<
    typeof useRuntimeStore.getState
>['updateLoop'];
type UpdateLoopRelease = NonNullable<UpdateLoopState['latestUpdaterRelease']>;

function getLatestUpdaterDisplayVersion(release: UpdateLoopRelease) {
    return (
        (
            release.latestVersion ||
            release.displayVersion ||
            release.canonicalVersion ||
            release.tagName
        ).trim() || '-'
    );
}

function formatUpdateVersion(version: string) {
    if (!version || version === '-') {
        return version;
    }
    return version.replace(/^v/i, '');
}

/**
 * 发现新版本只提示：按钮点击 = 打开更新对话框，下载由用户在对话框里确认。
 */
export function showUpdateAvailableToast({
    version,
    t,
    onUpdate
}: {
    version: string;
    t: (key: string, values?: Record<string, unknown>) => string;
    onUpdate: () => void;
}) {
    toast.add({
        type: 'info',
        title: t('dialog.vrcx_updater.new_version_available'),
        id: UPDATE_AVAILABLE_TOAST_ID,
        description: version,
        timeout: 0,
        position: 'bottom-right',
        actionProps: {
            children: t('dialog.vrcx_updater.view_update'),
            onClick: onUpdate
        },
        data: { icon: null, closeButton: true }
    });
}

export function UpdateAvailableToastHost(): null {
    const { t } = useTranslation();
    const showUpdateUi = useRuntimeStore((state) =>
        shouldShowUpdateUi(state.updateLoop)
    );
    const latestUpdaterRelease = useRuntimeStore(
        (state) => state.updateLoop.latestUpdaterRelease
    );
    // 后台每次检查都会换一个新对象，但内容没变。toast 只认版本号：
    // 否则用户点掉 / 关掉之后，下一次检查又把它弹回来（等于关不掉）。
    const version = latestUpdaterRelease
        ? formatUpdateVersion(
              getLatestUpdaterDisplayVersion(latestUpdaterRelease)
          )
        : '';

    useEffect(() => {
        if (!showUpdateUi || !version) {
            toast.close(UPDATE_AVAILABLE_TOAST_ID);
            return undefined;
        }

        showUpdateAvailableToast({
            version,
            t,
            onUpdate: openLatestAvailableUpdateDialog
        });

        return undefined;
    }, [showUpdateUi, t, version]);

    return null;
}
