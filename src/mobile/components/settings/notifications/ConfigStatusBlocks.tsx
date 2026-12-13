import { useTranslation } from 'react-i18next';

import { SettingsFailure, SettingsStatus } from '../SettingsPrimitives';
import type {
    MobileConfigSaveFailure,
    MobileConfigStatus
} from './settingsConfigModel';

/**
 * 配置型设置区块共用的两块提示（读状态 / 写失败）。
 *
 * 读：加载中 / 读取失败（带重试）/ 宿主不可用（浏览器预览）—— 三种都不是「有值」，
 * 所以区块只在 `ready` 时才画开关，不画假状态。
 * 写：失败时界面已经回滚到改动前的值，这里给「本地化文案 + 可展开详情」。
 */

export function ConfigStatusBlock({
    status,
    loadError,
    onRetry
}: {
    status: MobileConfigStatus;
    loadError: string | null;
    onRetry: () => void;
}) {
    const { t } = useTranslation('mobile');

    if (status === 'loading') {
        return (
            <div className="px-4 py-3">
                <SettingsStatus busy>{t('settings.loading')}</SettingsStatus>
            </div>
        );
    }

    if (status === 'unavailable') {
        return (
            <div className="px-4 py-3">
                <SettingsStatus>
                    {t('settings.config_host_unavailable')}
                </SettingsStatus>
            </div>
        );
    }

    if (status === 'error') {
        return (
            <div className="flex flex-col gap-2 px-4 py-3">
                <SettingsFailure
                    message={t('settings.load_failed')}
                    detail={loadError}
                />
                <button
                    type="button"
                    onClick={onRetry}
                    className="border-border min-h-11 self-start rounded-full border px-5 text-sm"
                >
                    {t('settings.retry')}
                </button>
            </div>
        );
    }

    return null;
}

/** 只在失败的那把键属于本卡片时渲染（避免整页到处冒同一条错误）。 */
export function ConfigSaveFailure({
    failure,
    keys
}: {
    failure: MobileConfigSaveFailure | null;
    keys: readonly string[];
}) {
    const { t } = useTranslation('mobile');

    if (!failure || !keys.includes(failure.key)) {
        return null;
    }

    return (
        <div className="px-4 py-2">
            <SettingsFailure
                message={t('settings.config_save_failed')}
                detail={failure.detail}
            />
        </div>
    );
}
