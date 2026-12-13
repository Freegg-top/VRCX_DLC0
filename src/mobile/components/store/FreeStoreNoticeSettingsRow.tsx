import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import {
    loadMobileFreeStoreNoticeEnabled,
    setMobileFreeStoreNoticeEnabled
} from '../../runtime/mobileFreeStoreController';
import { describeMobileCommandError } from '../../runtime/mobileHost';
import { useMobileFreeStoreStore } from '../../state/mobileFreeStoreStore';
import {
    SettingsFailure,
    SettingsSwitchRow
} from '../settings/SettingsPrimitives';

/**
 * 设置页里的「免费物品提示」开关行（第 5 波接进设置页）。
 *
 * - 读写的配置键：`VRCX_freeStoreItemNotifications`（桌面同键，默认 true）；
 * - 开 → 立即检查一次；关 → 隐藏已打开的提示（控制器 `applyEnabled`）；
 * - 写失败回滚并给一行失败提示（可展开原始详情）。
 *
 * 放在任意 `SettingsSection` 卡片里即可（它自己只渲染一行开关 + 失败提示）。
 */
export function FreeStoreNoticeSettingsRow() {
    const { t } = useTranslation('mobile');
    const { enabled, hydrated } = useMobileFreeStoreStore(
        useShallow((state) => ({
            enabled: state.enabled,
            hydrated: state.hydrated
        }))
    );
    const [failure, setFailure] = useState<string | null>(null);

    useEffect(() => {
        void loadMobileFreeStoreNoticeEnabled();
    }, []);

    const onCheckedChange = (next: boolean) => {
        setFailure(null);
        void setMobileFreeStoreNoticeEnabled(next).catch((error: unknown) => {
            setFailure(describeMobileCommandError(error));
        });
    };

    return (
        <>
            <SettingsSwitchRow
                label={t('freestore.settings_label')}
                description={t('freestore.settings_desc')}
                checked={enabled}
                disabled={!hydrated}
                onCheckedChange={onCheckedChange}
            />
            {failure ? (
                <div className="px-4 py-2">
                    <SettingsFailure
                        message={t('freestore.settings_save_failed')}
                        detail={failure}
                    />
                </div>
            ) : null}
        </>
    );
}
