import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Button } from '@/ui/shadcn/button';

import { commands } from '../../bindings';
import { describeMobileCommandError } from '../../runtime/mobileHost';
import { FreeStoreNoticeSettingsRow } from '../store/FreeStoreNoticeSettingsRow';
import {
    ConfigSaveFailure,
    ConfigStatusBlock
} from './notifications/ConfigStatusBlocks';
import {
    isCanonicalToastCondition,
    mobileToastEquivalent,
    MOBILE_TOAST_CONDITIONS,
    toastConditionLabelKey
} from './notifications/notificationsExtraModel';
import {
    readMobileConfigBool,
    readMobileConfigString,
    useMobileConfigSettings
} from './notifications/settingsConfigModel';
import { WebhookSettingsCard } from './notifications/WebhookSettingsCard';
import {
    SettingsChipGroup,
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus,
    SettingsSwitchRow
} from './SettingsPrimitives';

const SYSTEM_CONFIG_KEYS = [
    'desktopToast',
    'desktopNotificationSound',
    'queueReadySoundFollowsNotificationSound'
] as const;

const DND_CONFIG_KEYS = [
    'busyStatusDoNotDisturb',
    'hideVideoErrorNotifications'
] as const;

type TestNotice = {
    tone: 'success' | 'error';
    text: string;
    detail?: string;
};

/**
 * 设置页「通知补全」区块：桌面通知页签里手机端还没有、且有配置键 / 命令支撑的项。
 *
 * 手机端已有的不重做：勿扰模式（`NotificationSettingsSection`）、通知活动过滤
 * （`NotificationActivitySettingsSection`）；免费物品提示开关由商城波次交付
 * （`FreeStoreNoticeSettingsRow`），这里只负责把它挂进通知区块。
 *
 * 每一项都是「读配置 → 改配置 → 界面即时反映；写失败回滚 + 提示」：
 * - `desktopToast`：安卓系统通知的总开关（`MobileDesktopNotifier` 接在桌面分发器上，
 *   投递前先按这个条件判定）。手机上没有 VRChat / SteamVR 进程，所以只给「始终 / 从不」，
 *   已落盘的其他条件按手机上的实际结果展示并补一句说明；
 * - `desktopNotificationSound` / `queueReadySoundFollowsNotificationSound`：通知声音；
 * - `busyStatusDoNotDisturb` / `hideVideoErrorNotifications`：免打扰规则；
 * - Webhook 整组（见 `WebhookSettingsCard`）；
 * - 测试通知（`app__notification_test_send`）。
 *
 * 桌面专属不搬：窗口布局 / 图标角标 / 任务栏角标 / 桌面小组件 / TTS / 好友头像 /
 * 「游戏启动时结束勿扰」（依赖本机 VRChat 进程事件）。
 */
export function NotificationsExtraSettingsSection() {
    const { t } = useTranslation('mobile');
    const {
        status,
        values,
        loadError,
        savingKey,
        saveFailure,
        reload,
        commit
    } = useMobileConfigSettings();
    const ready = status === 'ready';
    const busy = !ready || savingKey !== null;

    const storedToast = readMobileConfigString(values, 'desktopToast', 'Never');
    const toastValue = mobileToastEquivalent(storedToast);
    const sound = readMobileConfigBool(
        values,
        'desktopNotificationSound',
        false
    );
    const queueSoundFollows = readMobileConfigBool(
        values,
        'queueReadySoundFollowsNotificationSound',
        true
    );
    const busyStatusDoNotDisturb = readMobileConfigBool(
        values,
        'busyStatusDoNotDisturb',
        true
    );
    const hideVideoErrors = readMobileConfigBool(
        values,
        'hideVideoErrorNotifications',
        true
    );

    const [testing, setTesting] = useState(false);
    const [testNotice, setTestNotice] = useState<TestNotice | null>(null);

    const sendTestNotification = () => {
        setTesting(true);
        setTestNotice(null);
        commands
            .appNotificationTestSend(
                t('settings.notifications_extra_test_message')
            )
            .then(() => {
                setTestNotice({
                    tone: 'success',
                    text: t('settings.notifications_extra_test_sent')
                });
            })
            .catch((error: unknown) => {
                setTestNotice({
                    tone: 'error',
                    text: t('settings.notifications_extra_test_failed'),
                    detail: describeMobileCommandError(error)
                });
            })
            .finally(() => {
                setTesting(false);
            });
    };

    return (
        <>
            <SettingsSection
                title={t('settings.notifications_extra_inapp_title')}
            >
                <FreeStoreNoticeSettingsRow />
            </SettingsSection>

            <SettingsSection
                title={t('settings.notifications_extra_system_title')}
                footer={t('settings.notifications_extra_system_note')}
            >
                <ConfigStatusBlock
                    status={status}
                    loadError={loadError}
                    onRetry={() => void reload()}
                />
                {ready ? (
                    <>
                        <SettingsRow
                            label={t('settings.notifications_extra_when_title')}
                            description={t(
                                'settings.notifications_extra_when_desc'
                            )}
                        >
                            <SettingsChipGroup
                                options={MOBILE_TOAST_CONDITIONS.map(
                                    (value) => ({
                                        value,
                                        label: t(toastConditionLabelKey(value))
                                    })
                                )}
                                value={toastValue}
                                disabled={busy}
                                onChange={(value) => {
                                    if (
                                        value === 'Never' ||
                                        value === 'Always'
                                    ) {
                                        void commit('desktopToast', value);
                                    }
                                }}
                            />
                            {!isCanonicalToastCondition(storedToast) ? (
                                <SettingsStatus>
                                    {t(
                                        toastValue === 'Always'
                                            ? 'settings.notifications_extra_when_always_note'
                                            : 'settings.notifications_extra_when_never_note',
                                        {
                                            condition: t(
                                                toastConditionLabelKey(
                                                    storedToast
                                                )
                                            )
                                        }
                                    )}
                                </SettingsStatus>
                            ) : null}
                        </SettingsRow>
                        <SettingsSwitchRow
                            label={t(
                                'settings.notifications_extra_sound_title'
                            )}
                            description={t(
                                'settings.notifications_extra_sound_desc'
                            )}
                            checked={sound}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'desktopNotificationSound',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <SettingsSwitchRow
                            label={t(
                                'settings.notifications_extra_queue_sound_title'
                            )}
                            description={t(
                                'settings.notifications_extra_queue_sound_desc'
                            )}
                            checked={queueSoundFollows}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'queueReadySoundFollowsNotificationSound',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                    </>
                ) : null}
                <ConfigSaveFailure
                    failure={saveFailure}
                    keys={SYSTEM_CONFIG_KEYS}
                />
            </SettingsSection>

            {ready ? (
                <>
                    <SettingsSection
                        title={t('settings.notifications_extra_dnd_title')}
                        footer={t('settings.notifications_extra_dnd_note')}
                    >
                        <SettingsSwitchRow
                            label={t(
                                'settings.notifications_extra_busy_dnd_title'
                            )}
                            description={t(
                                'settings.notifications_extra_busy_dnd_desc'
                            )}
                            checked={busyStatusDoNotDisturb}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'busyStatusDoNotDisturb',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <SettingsSwitchRow
                            label={t(
                                'settings.notifications_extra_hide_video_errors_title'
                            )}
                            description={t(
                                'settings.notifications_extra_hide_video_errors_desc'
                            )}
                            checked={hideVideoErrors}
                            disabled={busy}
                            onCheckedChange={(checked) => {
                                void commit(
                                    'hideVideoErrorNotifications',
                                    checked ? 'true' : 'false'
                                );
                            }}
                        />
                        <ConfigSaveFailure
                            failure={saveFailure}
                            keys={DND_CONFIG_KEYS}
                        />
                    </SettingsSection>

                    <WebhookSettingsCard
                        values={values}
                        disabled={busy}
                        saveFailure={saveFailure}
                        onCommit={commit}
                    />
                </>
            ) : null}

            {status === 'unavailable' ? null : (
                <SettingsSection
                    title={t('settings.notifications_extra_test_title')}
                    footer={t('settings.notifications_extra_test_hint')}
                >
                    <div className="flex flex-col gap-2 px-4 py-3">
                        <Button
                            type="button"
                            variant="outline"
                            className="h-11 self-start rounded-xl"
                            disabled={testing}
                            onClick={sendTestNotification}
                        >
                            {t('settings.notifications_extra_test_send')}
                        </Button>
                        {testNotice ? (
                            testNotice.tone === 'error' ? (
                                <SettingsFailure
                                    message={testNotice.text}
                                    detail={testNotice.detail}
                                />
                            ) : (
                                <SettingsStatus tone="success">
                                    {testNotice.text}
                                </SettingsStatus>
                            )
                        ) : null}
                    </div>
                </SettingsSection>
            )}
        </>
    );
}
