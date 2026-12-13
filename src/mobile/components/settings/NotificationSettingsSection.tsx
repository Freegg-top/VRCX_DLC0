import { ChevronRightIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import type { NotificationDoNotDisturbMode } from '../../bindings';
import {
    loadMobileDoNotDisturb,
    setMobileDoNotDisturbMode
} from '../../runtime/mobileNotificationController';
import { useMobileNotificationStore } from '../../state/mobileNotificationStore';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus
} from './SettingsPrimitives';

const DND_MODES: ReadonlyArray<NotificationDoNotDisturbMode> = [
    'off',
    'oneHour',
    'threeHours',
    'untilStopped'
];

const DND_LABEL_KEYS: Record<NotificationDoNotDisturbMode, string> = {
    off: 'settings.notifications_dnd_off',
    oneHour: 'settings.notifications_dnd_one_hour',
    threeHours: 'settings.notifications_dnd_three_hours',
    untilStopped: 'settings.notifications_dnd_until_stopped'
};

/**
 * 通知区块。
 *
 * 只有勿扰模式有后端命令；安卓通知渠道开关没有对应能力，界面不画假开关。
 */
export function NotificationSettingsSection() {
    const { t } = useTranslation('mobile');
    const { status, error, mode, endsAt, saving } =
        useMobileNotificationStore();

    useEffect(() => {
        void loadMobileDoNotDisturb();
    }, []);

    const endsAtLabel = (() => {
        if (!endsAt || mode === 'off' || mode === 'untilStopped') {
            return '';
        }
        const date = new Date(endsAt);
        if (Number.isNaN(date.getTime())) {
            return '';
        }
        return t('settings.notifications_dnd_ends_at', {
            time: date.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit'
            })
        });
    })();

    const handleChange = (value: string) => {
        void setMobileDoNotDisturbMode(
            value as NotificationDoNotDisturbMode
        ).catch(() => undefined);
    };

    return (
        <SettingsSection title={t('settings.section_notifications')}>
            <SettingsRow
                label={t('settings.notifications_dnd_title')}
                description={t('settings.notifications_dnd_desc')}
            >
                <SettingsChipGroup
                    options={DND_MODES.map((value) => ({
                        value,
                        label: t(DND_LABEL_KEYS[value])
                    }))}
                    value={mode}
                    disabled={status === 'loading' || saving}
                    onChange={handleChange}
                />
                {status === 'loading' ? (
                    <SettingsStatus busy>
                        {t('settings.loading')}
                    </SettingsStatus>
                ) : null}
                {endsAtLabel ? (
                    <SettingsStatus>{endsAtLabel}</SettingsStatus>
                ) : null}
                {status === 'error' ? (
                    <SettingsFailure
                        message={t('settings.notifications_dnd_failed')}
                        detail={error}
                    />
                ) : null}
            </SettingsRow>
            {/* 通知历史的入口（通知页的入口由通知页自己的波次接，这里先保证可达）。 */}
            <Link
                to="/notifications/history"
                className="mobile-pressable border-border flex min-h-13 items-center justify-between gap-4 border-b px-4 py-3 last:border-b-0"
            >
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-base">
                        {t('notifications.history_entry')}
                    </span>
                    <span className="text-muted-foreground text-xs leading-relaxed">
                        {t('notifications.history_entry_desc')}
                    </span>
                </span>
                <ChevronRightIcon className="text-muted-foreground size-5 shrink-0" />
            </Link>
        </SettingsSection>
    );
}
