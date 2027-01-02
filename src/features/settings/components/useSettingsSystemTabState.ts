import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { POST_UPDATE_CHANGELOG_TOAST_CONFIG_KEY } from '@/services/changelogService';
import { restartApplication } from '@/services/shellIntegrationService';
import { toast } from '@/services/toastService';
import { isUpdateCheckDisabledBuild } from '@/shared/buildLabel';
import { usePreferencesStore } from '@/state/preferencesStore';
import { markRestartPending } from '@/state/restartPendingStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useSettingsPageSection } from '../SettingsPageStateContext';

export function useSettingsSystemTabState() {
    const { t } = useTranslation();
    const system = useSettingsPageSection('system');
    const hostPlatform = useRuntimeStore(
        (state) => state.hostCapabilities.platform
    );
    const setSystemHostOpen = useRuntimeStore(
        (state) => state.setSystemHostOpen
    );
    const prefs = usePreferencesStore(
        useShallow((state) => ({
            isStartAtWindowsStartup: state.isStartAtWindowsStartup,
            isStartAsMinimizedState: state.isStartAsMinimizedState,
            isCloseToTray: state.isCloseToTray,
            systemWindowFrame: state.systemWindowFrame,
            autoLoginDelayEnabled: state.autoLoginDelayEnabled,
            autoLoginDelaySeconds: state.autoLoginDelaySeconds,
            showPostUpdateChangelogToast: state.showPostUpdateChangelogToast,
            backgroundModeEnabled: state.backgroundModeEnabled,
            backgroundModeDelayEnabled: state.backgroundModeDelayEnabled,
            backgroundModeDelayMinutes: state.backgroundModeDelayMinutes,
            proxyEnabled: state.proxyEnabled,
            proxyServer: state.proxyServer,
            relaunchVRChatAfterCrash: state.relaunchVRChatAfterCrash,
            vrcQuitFix: state.vrcQuitFix,
            focusVrchatOnJoin: state.focusVrchatOnJoin,
            pauseMediaOnVrchat: state.pauseMediaOnVrchat
        }))
    );
    const {
        savePreferenceValue,
        saveBoolPreference,
        setProxyEnabledPreference,
        setStartAtWindowsStartupPreference,
        setStartAsMinimizedPreference,
        setCloseToTrayPreference,
        setSystemWindowFramePreference,
        promptAutoLoginDelaySeconds,
        promptBackgroundModeDelayMinutes
    } = system;

    return {
        hostPlatform,
        isStartAtWindowsStartup: prefs.isStartAtWindowsStartup,
        isStartAsMinimizedState: prefs.isStartAsMinimizedState,
        isCloseToTray: prefs.isCloseToTray,
        systemWindowFrame: prefs.systemWindowFrame,
        autoLoginDelayEnabled: prefs.autoLoginDelayEnabled,
        autoLoginDelaySeconds: prefs.autoLoginDelaySeconds,
        updateCheckDisabled: isUpdateCheckDisabledBuild(),
        showPostUpdateChangelogToast: prefs.showPostUpdateChangelogToast,
        backgroundModeEnabled: prefs.backgroundModeEnabled,
        backgroundModeDelayEnabled: prefs.backgroundModeDelayEnabled,
        backgroundModeDelayMinutes: prefs.backgroundModeDelayMinutes,
        proxyEnabled: prefs.proxyEnabled,
        proxyServer: prefs.proxyServer,
        relaunchVRChatAfterCrash: prefs.relaunchVRChatAfterCrash,
        vrcQuitFix: prefs.vrcQuitFix,
        focusVrchatOnJoin: prefs.focusVrchatOnJoin,
        pauseMediaOnVrchat: prefs.pauseMediaOnVrchat,
        onPauseMediaOnVrchatChange: (checked: boolean) => {
            saveBoolPreference(
                'pauseMediaOnVrchat',
                'pauseMediaOnVrchat',
                checked
            );
        },
        onStartAtWindowsStartupChange: (enabled: boolean) => {
            savePreferenceValue('isStartAtWindowsStartup', enabled, () =>
                setStartAtWindowsStartupPreference(enabled)
            );
        },
        onStartAsMinimizedChange: (enabled: boolean) => {
            savePreferenceValue('isStartAsMinimizedState', enabled, () =>
                setStartAsMinimizedPreference(enabled)
            );
        },
        onSystemWindowFrameChange: async (enabled: boolean) => {
            const saved = await savePreferenceValue(
                'systemWindowFrame',
                enabled,
                () => setSystemWindowFramePreference(enabled)
            );
            if (saved) {
                markRestartPending();
                toast.add({
                    title: t(
                        'view.settings.general.application.system_window_frame_saved'
                    ),
                    actionProps: {
                        children: t(
                            'view.settings.general.application.system_window_frame_restart_now'
                        ),
                        onClick: () => {
                            void restartApplication();
                        }
                    }
                });
            }
        },
        onCloseToTrayChange: (enabled: boolean) => {
            savePreferenceValue('isCloseToTray', enabled, () =>
                setCloseToTrayPreference(enabled)
            );
        },
        onAutoLoginDelayEnabledChange: (enabled: boolean) => {
            saveBoolPreference(
                'autoLoginDelayEnabled',
                'autoLoginDelayEnabled',
                enabled
            );
        },
        onBackgroundModeEnabledChange: (enabled: boolean) => {
            saveBoolPreference(
                'backgroundModeEnabled',
                'backgroundModeEnabled',
                enabled
            );
        },
        onBackgroundModeDelayEnabledChange: (enabled: boolean) => {
            saveBoolPreference(
                'backgroundModeDelayEnabled',
                'backgroundModeDelayEnabled',
                enabled
            );
        },
        onCheckForUpdates: () => {
            // 只打开更新对话框：检查由对话框自己做，下载由用户在里面确认。
            setSystemHostOpen('updaterOpen', true);
        },
        onPostUpdateChangelogToastChange: (enabled: boolean) => {
            saveBoolPreference(
                'showPostUpdateChangelogToast',
                POST_UPDATE_CHANGELOG_TOAST_CONFIG_KEY,
                enabled
            );
        },
        onRelaunchVRChatAfterCrashChange: (checked: boolean) => {
            saveBoolPreference(
                'relaunchVRChatAfterCrash',
                'VRCX_relaunchVRChatAfterCrash',
                checked
            );
        },
        onVrcQuitFixChange: (checked: boolean) => {
            saveBoolPreference('vrcQuitFix', 'vrcQuitFix', checked);
        },
        onFocusVrchatOnJoinChange: (checked: boolean) => {
            saveBoolPreference(
                'focusVrchatOnJoin',
                'focusVrchatOnJoin',
                checked
            );
        },
        onPromptAutoLoginDelaySeconds: () => {
            promptAutoLoginDelaySeconds();
        },
        onPromptBackgroundModeDelayMinutes: () => {
            promptBackgroundModeDelayMinutes();
        },
        onProxyEnabledChange: async (enabled: boolean) => {
            const saved = await savePreferenceValue(
                'proxyEnabled',
                enabled,
                () => setProxyEnabledPreference(enabled)
            );
            if (saved) {
                markRestartPending();
                toast.add({
                    type: 'success',
                    title: t('prompt.proxy_settings.saved_restart_required'),
                    actionProps: {
                        children: t(
                            'view.settings.restart_pending.restart_now'
                        ),
                        onClick: () => {
                            void restartApplication();
                        }
                    }
                });
            }
        },
        onProxySettings: () => {
            setSystemHostOpen('proxySettingsOpen', true);
        }
    };
}
