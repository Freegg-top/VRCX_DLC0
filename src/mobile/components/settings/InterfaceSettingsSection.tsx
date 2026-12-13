import { ChevronRightIcon } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import {
    loadMobileInterfacePreferences,
    saveMobileInterfacePreference
} from './interface/interfacePreferencesController';
import { useMobileInterfacePreferencesStore } from './interface/interfacePreferencesStore';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus,
    SettingsSwitchRow
} from './SettingsPrimitives';

/**
 * 设置页「界面与显示」区块（桌面「界面」页签里手机端真正生效的那几项）。
 *
 * 桌面这个页签有五张卡（外观 / 主题 / 显示 / 资料外观 / 用户颜色 / 用户弹窗），
 * 手机端只搬**有渲染载体**的项，其余全部不画（画了就是假开关）：
 *
 * - 主题：手机端有独立的 `/themes` 页（另一波在做），这里只放入口行；
 * - 减少特效、无障碍版状态指示器：`<html>` 上的类名，全应用立即生效；
 * - 时间格式、ISO 日期：共享 `useShellStore` 的日期偏好，动态 / 通知 / 资料页
 *   的时间都走 `@/lib/dateTime`。
 *
 * 每项都是「读配置 → 改配置 → 界面即时反映」：改动先乐观生效，写失败由控制器
 * 回滚该项并在这里给「本地化文案 + 可展开详情」。
 */
export function InterfaceSettingsSection() {
    const { t } = useTranslation('mobile');
    const { status, error, preferences, saving, saveError } =
        useMobileInterfacePreferencesStore();

    useEffect(() => {
        void loadMobileInterfacePreferences();
    }, []);

    // 没读到配置之前不让改：界面上的值还只是默认值，这时候写会把用户的真实偏好盖掉。
    const ready = status === 'ready';

    return (
        <SettingsSection
            title={t('settingsinterface.title')}
            footer={t('settingsinterface.footer')}
        >
            {/* 主题本身由 `/themes` 页负责（另一个代理），这里只给入口。 */}
            <Link
                to="/themes"
                className="mobile-pressable border-border flex min-h-13 items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0"
            >
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-base">
                        {t('settingsinterface.themes_title')}
                    </span>
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        {t('settingsinterface.themes_desc')}
                    </span>
                </span>
                <ChevronRightIcon className="text-muted-foreground size-5 shrink-0" />
            </Link>

            <SettingsSwitchRow
                label={t('settingsinterface.reduced_motion_title')}
                description={t('settingsinterface.reduced_motion_desc')}
                checked={preferences.reducedMotionAndBlur}
                disabled={!ready || saving.reducedMotionAndBlur}
                onCheckedChange={(checked) => {
                    void saveMobileInterfacePreference(
                        'reducedMotionAndBlur',
                        checked
                    );
                }}
            />

            <SettingsSwitchRow
                label={t('settingsinterface.accessible_status_title')}
                description={t('settingsinterface.accessible_status_desc')}
                checked={preferences.accessibleStatusIndicators}
                disabled={!ready || saving.accessibleStatusIndicators}
                onCheckedChange={(checked) => {
                    void saveMobileInterfacePreference(
                        'accessibleStatusIndicators',
                        checked
                    );
                }}
            />

            <SettingsRow
                label={t('settingsinterface.time_format_title')}
                description={t('settingsinterface.time_format_desc')}
            >
                <SettingsChipGroup
                    options={[
                        {
                            value: '12',
                            label: t('settingsinterface.time_format_12')
                        },
                        {
                            value: '24',
                            label: t('settingsinterface.time_format_24')
                        }
                    ]}
                    value={preferences.dtHour12 ? '12' : '24'}
                    disabled={!ready || saving.dtHour12}
                    onChange={(value) => {
                        void saveMobileInterfacePreference(
                            'dtHour12',
                            value === '12'
                        );
                    }}
                />
            </SettingsRow>

            <SettingsSwitchRow
                label={t('settingsinterface.iso_date_title')}
                description={t('settingsinterface.iso_date_desc')}
                checked={preferences.dtIsoFormat}
                disabled={!ready || saving.dtIsoFormat}
                onCheckedChange={(checked) => {
                    void saveMobileInterfacePreference('dtIsoFormat', checked);
                }}
            />

            {status === 'loading' ? (
                <InterfaceNoticeRow>
                    <SettingsStatus busy>
                        {t('settingsinterface.loading')}
                    </SettingsStatus>
                </InterfaceNoticeRow>
            ) : null}

            {status === 'host-unavailable' ? (
                <InterfaceNoticeRow>
                    <SettingsStatus>
                        {t('settingsinterface.host_unavailable')}
                    </SettingsStatus>
                </InterfaceNoticeRow>
            ) : null}

            {status === 'error' ? (
                <InterfaceNoticeRow>
                    <SettingsFailure
                        message={t('settingsinterface.load_failed')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileInterfacePreferences()}
                        className="border-border min-h-11 self-start rounded-full border px-5 text-sm"
                    >
                        {t('settingsinterface.retry')}
                    </button>
                </InterfaceNoticeRow>
            ) : null}

            {saveError ? (
                <InterfaceNoticeRow>
                    <SettingsFailure
                        message={t('settingsinterface.save_failed')}
                        detail={saveError.detail}
                    />
                </InterfaceNoticeRow>
            ) : null}
        </SettingsSection>
    );
}

/** 区块内的提示行（读取中 / 失败 / 写失败），与 `SettingsRow` 同一套边框与内边距。 */
function InterfaceNoticeRow({ children }: { children: ReactNode }) {
    return (
        <div className="border-border flex flex-col gap-2 border-b px-4 py-3 last:border-b-0">
            {children}
        </div>
    );
}
