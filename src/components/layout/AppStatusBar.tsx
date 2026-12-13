import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { STATUS_BAR_CONFIG_KEYS } from '@/repositories/configKeys';
import configRepository from '@/repositories/configRepository';
import { loadPreferenceSnapshot } from '@/services/preferencesService';
import { proxySettingsErrorMessage } from '@/services/proxySettingsService';
import { toast } from '@/services/toastService';
import { usePreferencesStore } from '@/state/preferencesStore';
import { ContextMenu, ContextMenuTrigger } from '@/ui/shadcn/context-menu';

import { MutualGraphRunToasts } from './status-bar/BackgroundTaskSegments';
import {
    createDefaultClocks,
    parseClockOffset
} from './status-bar/statusBarClocks';
import { StatusBarContextMenuContent } from './status-bar/StatusBarContextMenuContent';
import { StatusBarFooter } from './status-bar/StatusBarFooter';
import type {
    StatusBarVisibility,
    StatusBarVisibilityKey
} from './status-bar/statusBarTypes';
import { ZoomLevelQueueSync } from './status-bar/ZoomSegment';

const DEFAULT_VISIBILITY: StatusBarVisibility = {
    vrchat: true,
    steamvr: true,
    proxy: true,
    ws: true,
    instanceQueue: true,
    nowPlaying: true,
    uptime: false,
    zoom: true,
    clocks: true,
    servers: true,
    dlcx: true
};

const VISIBILITY_KEYS = Object.keys(
    DEFAULT_VISIBILITY
) as StatusBarVisibilityKey[];

/**
 * 简洁模式下的底栏可见性：只留 VRChat 游戏状态 / 实时连接 / 代理。
 *
 * 这是**临时覆盖**：只在模式生效时用于渲染，不写回
 * `VRCX_statusBarVisibility`，也不改右键菜单里勾选的保存值。
 */
export const SIMPLE_MODE_STATUS_BAR_VISIBILITY: StatusBarVisibility =
    Object.freeze({
        vrchat: true,
        steamvr: false,
        proxy: true,
        ws: true,
        instanceQueue: false,
        nowPlaying: false,
        uptime: false,
        zoom: false,
        clocks: false,
        servers: false,
        dlcx: false
    });

/** 简洁模式生效时返回覆盖值，否则原样返回用户保存的可见性（同一引用）。 */
export function resolveStatusBarVisibility(
    savedVisibility: StatusBarVisibility,
    simpleMode: boolean
): StatusBarVisibility {
    return simpleMode ? SIMPLE_MODE_STATUS_BAR_VISIBILITY : savedVisibility;
}

/**
 * 归一化已保存的可见性: 只保留已知键, 布尔化取值, 并兼容旧版按键名 oversee
 * 保存的 DLCX 开关 (旧版 dlcx 段曾用 oversee 命名)。
 */
function normalizeVisibility(
    parsed: Record<string, unknown>
): StatusBarVisibility {
    const next = { ...DEFAULT_VISIBILITY };
    for (const key of VISIBILITY_KEYS) {
        if (key in parsed) {
            next[key] = Boolean(parsed[key]);
        }
    }
    if (!('dlcx' in parsed) && 'oversee' in parsed) {
        next.dlcx = Boolean(parsed.oversee);
    }
    return next;
}

function resolveSavedVisibility(
    savedVisibility: string | null,
    savedDlcxVisibility: string | null
): StatusBarVisibility {
    let next = { ...DEFAULT_VISIBILITY };
    if (savedVisibility) {
        try {
            const parsed = JSON.parse(savedVisibility) as unknown;
            if (parsed && typeof parsed === 'object') {
                next = normalizeVisibility(parsed as Record<string, unknown>);
            }
        } catch {
            next = { ...DEFAULT_VISIBILITY };
        }
    }
    // 独立键优先: 存在时覆盖 JSON 里的值。
    if (savedDlcxVisibility === 'true' || savedDlcxVisibility === 'false') {
        next.dlcx = savedDlcxVisibility === 'true';
    }
    return next;
}

export function AppStatusBar({
    className,
    sidebarWindowMode = false
}: {
    className?: string;
    sidebarWindowMode?: boolean;
}) {
    const { t } = useTranslation();
    const [appStartedAt] = useState(Date.now);
    const [visibility, setVisibility] = useState(DEFAULT_VISIBILITY);
    const simpleMode = usePreferencesStore((state) => state.simpleMode);
    const [clocks, setClocks] = useState(() => createDefaultClocks());
    const [clockCount, setClockCount] = useState(1);
    const [proxyEditorOpen, setProxyEditorOpen] = useState(false);
    const visibleClocks = clocks.slice(
        0,
        Math.max(0, Math.min(3, Number(clockCount) || 0))
    );

    useEffect(() => {
        let active = true;

        Promise.all([
            configRepository.getString(STATUS_BAR_CONFIG_KEYS.visibility, null),
            configRepository.getString(STATUS_BAR_CONFIG_KEYS.clocks, null),
            configRepository.getString(STATUS_BAR_CONFIG_KEYS.clockCount, null),
            configRepository.getString(
                STATUS_BAR_CONFIG_KEYS.dlcxVisibility,
                null
            )
        ])
            .then(
                ([
                    savedVisibility,
                    savedClocks,
                    savedClockCount,
                    savedDlcxVisibility
                ]) => {
                    if (!active) {
                        return;
                    }

                    setVisibility(
                        resolveSavedVisibility(
                            savedVisibility,
                            savedDlcxVisibility
                        )
                    );

                    if (savedClocks) {
                        try {
                            const parsed = JSON.parse(savedClocks);
                            if (Array.isArray(parsed) && parsed.length > 0) {
                                const defaults = createDefaultClocks();
                                const nextClocks = defaults.map(
                                    (defaultClock, index) => {
                                        const entry = parsed[index];
                                        return entry
                                            ? {
                                                  offset: parseClockOffset(
                                                      entry
                                                  )
                                              }
                                            : defaultClock;
                                    }
                                );
                                setClocks(nextClocks);
                            }
                        } catch {
                            // no-op
                        }
                    }

                    if (savedClockCount !== null) {
                        const parsedClockCount = Number(savedClockCount);
                        if (parsedClockCount >= 0 && parsedClockCount <= 3) {
                            setClockCount(parsedClockCount);
                        }
                    }
                }
            )
            .catch((error) => {
                console.debug(
                    '[app-status-bar] load clock settings failed:',
                    error
                );
            });

        return () => {
            active = false;
        };
    }, []);

    function persistVisibility(nextVisibility: StatusBarVisibility) {
        setVisibility(nextVisibility);
        configRepository
            .setString(
                STATUS_BAR_CONFIG_KEYS.visibility,
                JSON.stringify(nextVisibility)
            )
            .catch((error: unknown) => {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t(
                                  'component.app_status_bar.toast.failed_to_save_status_bar_visibility'
                              )
                });
            });
        if (nextVisibility.dlcx !== visibility.dlcx) {
            configRepository
                .setString(
                    STATUS_BAR_CONFIG_KEYS.dlcxVisibility,
                    nextVisibility.dlcx ? 'true' : 'false'
                )
                .catch((error: unknown) => {
                    toast.add({
                        type: 'error',
                        title:
                            error instanceof Error
                                ? error.message
                                : t(
                                      'component.app_status_bar.toast.failed_to_save_status_bar_visibility'
                                  )
                    });
                });
        }
    }

    function toggleVisibility(key: StatusBarVisibilityKey, checked: boolean) {
        const nextVisibility: StatusBarVisibility = {
            ...visibility,
            [key]: Boolean(checked)
        };
        persistVisibility(nextVisibility);
    }

    function setClockCountValue(nextValue: number) {
        const parsed = Math.max(0, Math.min(3, Number(nextValue) || 0));
        setClockCount(parsed);
        if (parsed > 0 && !visibility.clocks) {
            persistVisibility({
                ...visibility,
                clocks: true
            });
        }
        configRepository
            .setString(STATUS_BAR_CONFIG_KEYS.clockCount, String(parsed))
            .catch((error: unknown) => {
                toast.add({
                    type: 'error',
                    title:
                        error instanceof Error
                            ? error.message
                            : t(
                                  'component.app_status_bar.toast.failed_to_save_clock_count'
                              )
                });
            });
    }

    function updateClockTimezone(index: number, offsetValue: string | null) {
        setClocks((current) => {
            const defaults = createDefaultClocks();
            const nextClocks = defaults.map(
                (defaultClock, clockIndex) =>
                    current[clockIndex] ?? defaultClock
            );
            nextClocks[index] = { offset: parseClockOffset(offsetValue) };
            configRepository
                .setString(
                    STATUS_BAR_CONFIG_KEYS.clocks,
                    JSON.stringify(nextClocks)
                )
                .catch((error: unknown) => {
                    toast.add({
                        type: 'error',
                        title:
                            error instanceof Error
                                ? error.message
                                : t(
                                      'component.app_status_bar.toast.failed_to_save_status_bar_clocks'
                                  )
                    });
                });
            return nextClocks;
        });
    }

    async function openProxyEditor() {
        if (!usePreferencesStore.getState().preferencesHydrated) {
            await loadPreferenceSnapshot();
        }
        setProxyEditorOpen(true);
    }

    function openProxyEditorWithToast() {
        openProxyEditor().catch((error: unknown) => {
            toast.add({
                type: 'error',
                title:
                    proxySettingsErrorMessage(error) ||
                    t(
                        'component.app_status_bar.toast.failed_to_update_proxy_settings'
                    )
            });
        });
    }

    function setProxyEditorOpenValue(open: boolean) {
        if (!open) {
            setProxyEditorOpen(false);
            return;
        }
        openProxyEditorWithToast();
    }

    const footerProps = {
        appStartedAt,
        className,
        clocks: visibleClocks,
        proxyEditorOpen,
        simpleMode,
        // 渲染用覆盖值；persistVisibility / 右键菜单仍吃保存的 visibility。
        visibility: resolveStatusBarVisibility(visibility, simpleMode),
        onProxyEditorOpenChange: setProxyEditorOpenValue,
        onUpdateClockTimezone: updateClockTimezone
    };

    if (sidebarWindowMode) {
        return (
            <>
                <StatusBarFooter {...footerProps} sidebarWindowMode />
                <MutualGraphRunToasts />
                <ZoomLevelQueueSync />
            </>
        );
    }

    return (
        <>
            <ContextMenu>
                <ContextMenuTrigger
                    render={<StatusBarFooter {...footerProps} />}
                />
                <StatusBarContextMenuContent
                    clockCount={clockCount}
                    onOpenProxySettings={openProxyEditorWithToast}
                    onSetClockCountValue={setClockCountValue}
                    onToggleVisibility={toggleVisibility}
                    visibility={visibility}
                />
            </ContextMenu>
            <MutualGraphRunToasts />
            <ZoomLevelQueueSync />
        </>
    );
}
