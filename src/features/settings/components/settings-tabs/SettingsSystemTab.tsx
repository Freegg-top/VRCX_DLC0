import { useTranslation } from 'react-i18next';

import { SettingsCard } from '@/components/layout/SettingsCard';
import { BackgroundPlaybackSwitch } from '@/features/media-auto-pause/MediaAutoPausedPlaceholder';
import { useConfigBoolPreference } from '@/lib/useConfigPreference';
import type { HostPlatform } from '@/platform/tauri/bindings';
import { readInstallerSizeBytes } from '@/services/update-service/appUpdateSnapshot';
import { formatUpdateSourceLabel } from '@/services/update-service/eta';
import { useUpdateSourceSpeeds } from '@/services/update-service/sourceSpeed';
import {
    normalizeUpdateSource,
    useUpdateSource
} from '@/services/updateService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@/ui/shadcn/select';
import { Switch } from '@/ui/shadcn/switch';

import { SETTINGS_DEFAULT_VALUES } from '../../settingsFieldState';
import { AppIconSetting } from '../AppIconSetting';
import { GpuAccelerationSetting } from '../GpuAccelerationSetting';
import { LinuxRenderingSetting } from '../LinuxRenderingSetting';
import { PrivacyLockSetting } from '../PrivacyLockSetting';
import { Field } from '../SettingsField';
import { SettingsTabContent } from '../SettingsViewParts';
import { TrayShortcutSetting } from '../TrayShortcutSetting';
import { useSettingsSystemTabState } from '../useSettingsSystemTabState';

type SettingsSystemTabContentProps = {
    autoLoginDelayEnabled?: boolean;
    autoLoginDelaySeconds?: number;
    backgroundModeEnabled?: boolean;
    backgroundModeDelayEnabled?: boolean;
    backgroundModeDelayMinutes?: number;
    hostPlatform?: HostPlatform;
    isCloseToTray?: boolean;
    isStartAsMinimizedState?: boolean;
    isStartAtWindowsStartup?: boolean;
    systemWindowFrame?: boolean;
    proxyEnabled?: boolean;
    proxyServer?: string;
    relaunchVRChatAfterCrash?: boolean;
    vrcQuitFix?: boolean;
    focusVrchatOnJoin?: boolean;
    pauseMediaOnVrchat?: boolean;
    showPostUpdateChangelogToast?: boolean;
    updateCheckDisabled?: boolean;
    onCheckForUpdates: () => void;
    onAutoLoginDelayEnabledChange: (checked: boolean) => void;
    onBackgroundModeEnabledChange: (checked: boolean) => void;
    onBackgroundModeDelayEnabledChange: (checked: boolean) => void;
    onCloseToTrayChange: (checked: boolean) => void;
    onFocusVrchatOnJoinChange: (checked: boolean) => void;
    onPauseMediaOnVrchatChange?: (checked: boolean) => void;
    onPromptAutoLoginDelaySeconds: () => void;
    onPromptBackgroundModeDelayMinutes: () => void;
    onProxyEnabledChange: (checked: boolean) => void | Promise<void>;
    onProxySettings: () => void;
    onPostUpdateChangelogToastChange: (checked: boolean) => void;
    onRelaunchVRChatAfterCrashChange: (checked: boolean) => void;
    onStartAsMinimizedChange: (checked: boolean) => void;
    onStartAtWindowsStartupChange: (checked: boolean) => void;
    onSystemWindowFrameChange: (checked: boolean) => void | Promise<void>;
    onVrcQuitFixChange: (checked: boolean) => void;
};

export function SettingsSystemTab() {
    const state = useSettingsSystemTabState();
    return <SettingsSystemTabContent {...state} />;
}

export function SettingsSystemTabContent({
    hostPlatform = 'unknown',
    isStartAtWindowsStartup,
    isStartAsMinimizedState,
    isCloseToTray,
    systemWindowFrame,
    autoLoginDelayEnabled,
    autoLoginDelaySeconds,
    updateCheckDisabled = false,
    showPostUpdateChangelogToast,
    backgroundModeEnabled,
    backgroundModeDelayEnabled,
    backgroundModeDelayMinutes,
    proxyEnabled,
    proxyServer,
    relaunchVRChatAfterCrash,
    vrcQuitFix,
    focusVrchatOnJoin,
    pauseMediaOnVrchat = SETTINGS_DEFAULT_VALUES.pauseMediaOnVrchat,
    onPauseMediaOnVrchatChange,
    onStartAtWindowsStartupChange,
    onStartAsMinimizedChange,
    onCloseToTrayChange,
    onSystemWindowFrameChange,
    onAutoLoginDelayEnabledChange,
    onPromptAutoLoginDelaySeconds,
    onBackgroundModeEnabledChange,
    onBackgroundModeDelayEnabledChange,
    onPromptBackgroundModeDelayMinutes,
    onCheckForUpdates,
    onPostUpdateChangelogToastChange,
    onProxyEnabledChange,
    onProxySettings,
    onRelaunchVRChatAfterCrashChange,
    onVrcQuitFixChange,
    onFocusVrchatOnJoinChange
}: SettingsSystemTabContentProps) {
    const { t } = useTranslation();
    // 机器级偏好：不进 preferencesStore，直接读写配置并广播变更。
    const [showConfirmationOnSwitchAvatar, setShowConfirmationOnSwitchAvatar] =
        useConfigBoolPreference('VRCX_showConfirmationOnSwitchAvatar', false);
    // 更新下载源与更新对话框共用同一份配置。
    const [updateSource, setUpdateSource] = useUpdateSource();
    // 文案也共用同一份实现：知道当前安装包大小且该源有上次实测速度才带预计时间，
    // 否则不显示时间（不沿用写死的「约 5 分钟」）。
    const updateSourceSpeeds = useUpdateSourceSpeeds();
    const latestUpdaterRelease = useRuntimeStore(
        (state) => state.updateLoop.latestUpdaterRelease
    );
    const installerSizeBytes = readInstallerSizeBytes(latestUpdaterRelease);
    const updateSourceOptions = [
        {
            value: 's3',
            label: formatUpdateSourceLabel(
                t,
                's3',
                installerSizeBytes,
                updateSourceSpeeds.s3
            )
        },
        {
            value: 'github',
            label: formatUpdateSourceLabel(
                t,
                'github',
                installerSizeBytes,
                updateSourceSpeeds.github
            )
        }
    ];
    const isWindows = hostPlatform === 'windows';
    const startupLabel = isWindows
        ? t('view.settings.general.application.startup')
        : t('view.settings.general.application.startup_system', {
              defaultValue: 'Start at System Startup'
          });
    const startupDescription = isWindows
        ? ''
        : t('view.settings.general.application.startup_system_description', {
              defaultValue:
                  'Creates a desktop autostart entry that launches VRCX_DLC0 with --autostart.'
          });

    return (
        <SettingsTabContent value="system">
            <SettingsCard
                cardId="system.startup"
                title={t('view.settings.general.application.startup_header')}
            >
                <Field
                    settingId="system.startup.start-at-login"
                    onReset={() =>
                        onStartAtWindowsStartupChange(
                            SETTINGS_DEFAULT_VALUES.isStartAtWindowsStartup
                        )
                    }
                    label={startupLabel}
                    description={startupDescription}
                >
                    <Switch
                        checked={isStartAtWindowsStartup}
                        onCheckedChange={onStartAtWindowsStartupChange}
                    />
                </Field>
                <Field
                    settingId="system.startup.start-minimized"
                    onReset={() =>
                        onStartAsMinimizedChange(
                            SETTINGS_DEFAULT_VALUES.isStartAsMinimizedState
                        )
                    }
                    label={t('view.settings.general.application.minimized')}
                >
                    <Switch
                        checked={isStartAsMinimizedState}
                        onCheckedChange={onStartAsMinimizedChange}
                    />
                </Field>
            </SettingsCard>
            <SettingsCard
                cardId="system.window"
                title={t('view.settings.general.application.window_header')}
            >
                <Field
                    settingId="system.window.close-to-tray"
                    onReset={() =>
                        onCloseToTrayChange(
                            SETTINGS_DEFAULT_VALUES.isCloseToTray
                        )
                    }
                    label={t('view.settings.general.application.tray')}
                    description={t(
                        'view.settings.general.application.tray_description'
                    )}
                >
                    <Switch
                        checked={isCloseToTray}
                        onCheckedChange={onCloseToTrayChange}
                    />
                </Field>
                {isWindows ? <TrayShortcutSetting /> : null}
                <PrivacyLockSetting />
                {hostPlatform === 'linux' ? <LinuxRenderingSetting /> : null}
                <GpuAccelerationSetting />
                <Field
                    settingId="system.window.background-mode"
                    onReset={() =>
                        onBackgroundModeEnabledChange(
                            SETTINGS_DEFAULT_VALUES.backgroundModeEnabled
                        )
                    }
                    label={t(
                        'view.settings.general.application.background_mode',
                        {
                            defaultValue:
                                'Switch to Background Mode When Minimized to Tray'
                        }
                    )}
                    description={t(
                        'view.settings.general.application.background_mode_description',
                        {
                            defaultValue:
                                'When closing VRCX_DLC0 to the system tray, switch to Background Mode for ultra-low memory usage, around one-tenth. Some page state may reset after restore.'
                        }
                    )}
                >
                    <Switch
                        checked={backgroundModeEnabled}
                        onCheckedChange={onBackgroundModeEnabledChange}
                    />
                </Field>
                <Field
                    settingId="system.window.background-mode-delay"
                    onReset={() =>
                        onBackgroundModeDelayEnabledChange(
                            SETTINGS_DEFAULT_VALUES.backgroundModeDelayEnabled
                        )
                    }
                    label={t(
                        'view.settings.general.application.background_mode_delay'
                    )}
                    description={t(
                        'view.settings.general.application.background_mode_delay_description'
                    )}
                >
                    <Switch
                        checked={backgroundModeDelayEnabled}
                        onCheckedChange={onBackgroundModeDelayEnabledChange}
                    />
                </Field>
                {backgroundModeDelayEnabled ? (
                    <Field
                        settingId="system.window.background-mode-delay-minutes"
                        label={t(
                            'view.settings.general.application.background_mode_delay_button'
                        )}
                    >
                        <div className="flex items-center gap-2">
                            <Badge variant="outline">
                                {backgroundModeDelayMinutes}
                                {t('common.time_units.m')}
                            </Badge>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={onPromptBackgroundModeDelayMinutes}
                            >
                                {t(
                                    'view.settings.general.application.background_mode_delay_button'
                                )}
                            </Button>
                        </div>
                    </Field>
                ) : null}
                {isWindows ? (
                    <Field
                        settingId="system.window.system-window-frame"
                        onReset={() =>
                            onSystemWindowFrameChange(
                                SETTINGS_DEFAULT_VALUES.systemWindowFrame
                            )
                        }
                        label={t(
                            'view.settings.general.application.system_window_frame'
                        )}
                        description={t(
                            'view.settings.general.application.system_window_frame_description'
                        )}
                    >
                        <Switch
                            checked={systemWindowFrame}
                            onCheckedChange={onSystemWindowFrameChange}
                        />
                    </Field>
                ) : null}
            </SettingsCard>
            <SettingsCard
                cardId="system.app-icon"
                title={t('view.settings.general.application.app_icon_header')}
                description={t(
                    'view.settings.general.application.app_icon_description'
                )}
            >
                <AppIconSetting />
            </SettingsCard>
            <SettingsCard
                cardId="system.vrchat"
                title={t('view.settings.advanced.advanced_ui.behavior.header')}
            >
                <Field
                    settingId="system.vrchat.relaunch-after-crash"
                    onReset={() =>
                        onRelaunchVRChatAfterCrashChange(
                            SETTINGS_DEFAULT_VALUES.relaunchVRChatAfterCrash
                        )
                    }
                    label={t(
                        'view.settings.advanced.advanced.relaunch_vrchat.header'
                    )}
                    description={t(
                        'view.settings.advanced.advanced.relaunch_vrchat.description'
                    )}
                >
                    <Switch
                        checked={relaunchVRChatAfterCrash}
                        onCheckedChange={onRelaunchVRChatAfterCrashChange}
                    />
                </Field>
                <Field
                    settingId="system.vrchat.quit-fix"
                    onReset={() =>
                        onVrcQuitFixChange(SETTINGS_DEFAULT_VALUES.vrcQuitFix)
                    }
                    label={t(
                        'view.settings.advanced.advanced_ui.behavior.quit_header'
                    )}
                    description={t(
                        'view.settings.advanced.advanced_ui.behavior.quit_description'
                    )}
                >
                    <Switch
                        checked={vrcQuitFix}
                        onCheckedChange={onVrcQuitFixChange}
                    />
                </Field>
                {isWindows ? (
                    <Field
                        settingId="system.vrchat.focus-on-join"
                        onReset={() =>
                            onFocusVrchatOnJoinChange(
                                SETTINGS_DEFAULT_VALUES.focusVrchatOnJoin
                            )
                        }
                        label={t(
                            'view.settings.advanced.advanced_ui.behavior.focus_on_join_header'
                        )}
                        description={t(
                            'view.settings.advanced.advanced_ui.behavior.focus_on_join_description'
                        )}
                    >
                        <Switch
                            checked={focusVrchatOnJoin}
                            onCheckedChange={onFocusVrchatOnJoinChange}
                        />
                    </Field>
                ) : null}
                <Field
                    settingId="system.vrchat.confirm-avatar-switch"
                    label={t(
                        'view.settings.advanced.advanced.launch_commands.show_confirmation_on_switch_avatar_enable'
                    )}
                    description={t(
                        'view.settings.advanced.advanced.launch_commands.show_confirmation_on_switch_avatar_tooltip'
                    )}
                >
                    <Switch
                        checked={showConfirmationOnSwitchAvatar}
                        onCheckedChange={setShowConfirmationOnSwitchAvatar}
                    />
                </Field>
                <Field
                    settingId="system.vrchat.pause-media-on-vrchat"
                    onReset={() =>
                        onPauseMediaOnVrchatChange?.(
                            SETTINGS_DEFAULT_VALUES.pauseMediaOnVrchat
                        )
                    }
                    label={t('view.media_auto_pause.auto_pause_label')}
                    description={t(
                        'view.media_auto_pause.auto_pause_description'
                    )}
                >
                    <Switch
                        checked={pauseMediaOnVrchat}
                        aria-label={t('view.media_auto_pause.auto_pause_label')}
                        data-testid="settings-pause-media-on-vrchat"
                        onCheckedChange={onPauseMediaOnVrchatChange}
                    />
                </Field>
                <Field
                    settingId="system.vrchat.media-background-playback"
                    label={t('view.media_auto_pause.background_playback_label')}
                    description={t(
                        'view.media_auto_pause.background_playback_description'
                    )}
                >
                    <BackgroundPlaybackSwitch testId="settings-media-background-playback" />
                </Field>
            </SettingsCard>
            <SettingsCard
                cardId="system.updates"
                title={t('view.settings.general.application.updates_header')}
            >
                {updateCheckDisabled ? (
                    <Field
                        settingId="system.updates.update-check-disabled"
                        label={t(
                            'view.settings.general.application.check_for_updates_and_update'
                        )}
                        description={t(
                            'view.settings.general.application.update_check_disabled_build_description'
                        )}
                    >
                        <Badge variant="secondary">
                            {t(
                                'view.settings.general.application.update_check_disabled'
                            )}
                        </Badge>
                    </Field>
                ) : (
                    <>
                        <Field
                            settingId="system.updates.check"
                            label={t(
                                'view.settings.general.application.check_for_updates'
                            )}
                            description={t(
                                'view.settings.general.application.check_for_updates_description'
                            )}
                        >
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={onCheckForUpdates}
                            >
                                {t(
                                    'view.settings.general.application.check_for_updates'
                                )}
                            </Button>
                        </Field>
                        <Field
                            settingId="system.updates.download-source"
                            label={t('dialog.vrcx_updater.source.label')}
                            description={t(
                                'view.settings.general.application.update_source_description'
                            )}
                        >
                            <Select
                                value={updateSource}
                                items={updateSourceOptions}
                                onValueChange={(value) => {
                                    setUpdateSource(
                                        normalizeUpdateSource(value)
                                    );
                                }}
                            >
                                <SelectTrigger
                                    id="settings-update-source"
                                    className="w-72"
                                    aria-label={t(
                                        'dialog.vrcx_updater.source.label'
                                    )}
                                >
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectGroup>
                                        {updateSourceOptions.map((option) => (
                                            <SelectItem
                                                key={option.value}
                                                value={option.value}
                                            >
                                                {option.label}
                                            </SelectItem>
                                        ))}
                                    </SelectGroup>
                                </SelectContent>
                            </Select>
                        </Field>
                    </>
                )}
                <Field
                    settingId="system.updates.changelog-prompt"
                    onReset={() =>
                        onPostUpdateChangelogToastChange(
                            SETTINGS_DEFAULT_VALUES.showPostUpdateChangelogToast
                        )
                    }
                    label={t(
                        'view.settings.notifications.notifications.post_update_changelog_prompt'
                    )}
                    description={t(
                        'view.settings.notifications.notifications.post_update_changelog_prompt_description'
                    )}
                >
                    <Switch
                        checked={showPostUpdateChangelogToast}
                        onCheckedChange={onPostUpdateChangelogToastChange}
                    />
                </Field>
            </SettingsCard>
            <SettingsCard
                cardId="system.network"
                title={t('view.settings.general.application.network_header')}
            >
                <Field
                    settingId="system.network.auto-login-delay"
                    onReset={() =>
                        onAutoLoginDelayEnabledChange(
                            SETTINGS_DEFAULT_VALUES.autoLoginDelayEnabled
                        )
                    }
                    label={t('view.settings.general.logging.auto_login_delay')}
                >
                    <Switch
                        checked={autoLoginDelayEnabled}
                        onCheckedChange={onAutoLoginDelayEnabledChange}
                    />
                </Field>
                {autoLoginDelayEnabled ? (
                    <Field
                        settingId="system.network.auto-login-delay-seconds"
                        label={t(
                            'view.settings.general.logging.auto_login_delay_button'
                        )}
                    >
                        <div className="flex items-center gap-2">
                            <Badge variant="outline">
                                {autoLoginDelaySeconds}
                                {t('common.time_units.s')}
                            </Badge>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={onPromptAutoLoginDelaySeconds}
                            >
                                {t(
                                    'view.settings.general.logging.auto_login_delay_button'
                                )}
                            </Button>
                        </div>
                    </Field>
                ) : null}
                <Field
                    settingId="system.network.proxy"
                    onReset={() =>
                        onProxyEnabledChange(
                            SETTINGS_DEFAULT_VALUES.proxyEnabled
                        )
                    }
                    label={t('view.settings.general.application.proxy')}
                >
                    <div className="flex flex-wrap items-center justify-end gap-2">
                        <Switch
                            checked={proxyEnabled}
                            onCheckedChange={onProxyEnabledChange}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={onProxySettings}
                        >
                            {proxyServer
                                ? t('prompt.proxy_settings.configure')
                                : t('prompt.proxy_settings.configure_empty')}
                        </Button>
                    </div>
                </Field>
            </SettingsCard>
        </SettingsTabContent>
    );
}
