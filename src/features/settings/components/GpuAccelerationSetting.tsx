import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { commands } from '@/platform/tauri/bindings';
import type { GpuAccelerationSnapshot } from '@/platform/tauri/bindings';
import { restartApplication } from '@/services/shellIntegrationService';
import { markRestartPending } from '@/state/restartPendingStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Switch } from '@/ui/shadcn/switch';

import { Field } from './SettingsField';

const DESKTOP_CONTROL_ID = 'settings-gpu-acceleration-desktop';
const VR_OVERLAY_CONTROL_ID = 'settings-gpu-acceleration-vr-overlay';

type PendingAction = 'desktop' | 'vrOverlay' | 'restart';

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

/**
 * GPU 加速（旧版 `VRCX_DisableGpuAcceleration` / `VRCX_DisableVrOverlayGpuAcceleration`）。
 *
 * 机器级偏好：不进 `preferencesStore`，读写都走后端命令。
 * - 主窗口项只在创建主窗口时读取，所以 `desktopRestartRequired` 为真时必须提示重启。
 * - VR overlay 项由后端 `vrOverlaySupported` 决定是否可切换：新版 overlay 是
 *   Slint 软件渲染，不支持时只展示说明，不给一个能点但没用的开关。
 */
export function GpuAccelerationSetting() {
    const { t } = useTranslation();
    const [snapshot, setSnapshot] = useState<GpuAccelerationSnapshot | null>(
        null
    );
    const [pending, setPending] = useState<PendingAction | null>(null);
    const [desktopError, setDesktopError] = useState<string | null>(null);
    const [vrOverlayError, setVrOverlayError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        commands
            .appGpuAccelerationGet()
            .then((result) => {
                if (active) {
                    setSnapshot(result);
                }
            })
            .catch((failure: unknown) => {
                if (active) {
                    setDesktopError(errorMessage(failure));
                }
            });
        return () => {
            active = false;
        };
    }, []);

    const restartRequired = snapshot?.desktopRestartRequired === true;
    const desktopSupported = snapshot?.desktopSupported === true;
    const vrOverlaySupported = snapshot?.vrOverlaySupported === true;

    useEffect(() => {
        if (restartRequired) {
            markRestartPending();
        }
    }, [restartRequired]);

    async function setDesktopDisabled(disabled: boolean) {
        setPending('desktop');
        setDesktopError(null);
        try {
            setSnapshot(await commands.appGpuAccelerationSet(disabled));
        } catch (failure: unknown) {
            setDesktopError(errorMessage(failure));
        } finally {
            setPending(null);
        }
    }

    async function setVrOverlayDisabled(disabled: boolean) {
        setPending('vrOverlay');
        setVrOverlayError(null);
        try {
            setSnapshot(
                await commands.appVrOverlayGpuAccelerationSet(disabled)
            );
        } catch (failure: unknown) {
            setVrOverlayError(errorMessage(failure));
        } finally {
            setPending(null);
        }
    }

    async function restart() {
        setPending('restart');
        setDesktopError(null);
        try {
            await restartApplication();
        } catch (failure: unknown) {
            setDesktopError(errorMessage(failure));
        } finally {
            setPending(null);
        }
    }

    const loaded = snapshot !== null;
    const vrOverlayNote =
        snapshot?.vrOverlayNote?.trim() ||
        t(
            'view.settings.general.application.vr_overlay_gpu_acceleration_unsupported',
            {
                defaultValue:
                    'The VR overlay uses software rendering, so this switch is kept only for legacy settings and has no effect.'
            }
        );

    return (
        <>
            <Field
                settingId="system.window.gpu-acceleration"
                controlId={DESKTOP_CONTROL_ID}
                label={
                    <>
                        {t(
                            'view.settings.general.application.disable_gpu_acceleration',
                            { defaultValue: 'Disable GPU Acceleration' }
                        )}
                        {restartRequired ? (
                            <Badge variant="outline">
                                {t('view.settings.field.restart_required')}
                            </Badge>
                        ) : null}
                    </>
                }
                description={
                    !loaded ? undefined : !desktopSupported ? (
                        <span>
                            {t(
                                'view.settings.general.application.gpu_acceleration_unsupported',
                                {
                                    defaultValue:
                                        'Only available on Windows (WebView2).'
                                }
                            )}
                        </span>
                    ) : (
                        <>
                            <span>
                                {t(
                                    'view.settings.general.application.disable_gpu_acceleration_tooltip',
                                    {
                                        defaultValue:
                                            'Only change this option if you know what you are doing. It may fix UI rendering issues. Requires restarting VRCX_DLC0.'
                                    }
                                )}
                            </span>
                            {restartRequired ? (
                                <>
                                    <br />
                                    <span>
                                        {t(
                                            'view.settings.general.application.gpu_acceleration_restart_required',
                                            {
                                                defaultValue:
                                                    'Saved, but not applied to the current window yet. Restart VRCX_DLC0 to apply it.'
                                            }
                                        )}
                                    </span>
                                </>
                            ) : null}
                        </>
                    )
                }
                error={desktopError ?? undefined}
                disabled={!loaded || !desktopSupported}
            >
                <div className="flex flex-wrap items-center justify-end gap-2">
                    {restartRequired ? (
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={pending !== null}
                            onClick={() => {
                                void restart();
                            }}
                        >
                            {t('view.settings.restart_pending.restart_now')}
                        </Button>
                    ) : null}
                    <Switch
                        id={DESKTOP_CONTROL_ID}
                        checked={snapshot?.desktopDisabled === true}
                        aria-invalid={Boolean(desktopError) || undefined}
                        disabled={
                            pending !== null || !loaded || !desktopSupported
                        }
                        onCheckedChange={(value) => {
                            void setDesktopDisabled(value);
                        }}
                    />
                </div>
            </Field>

            <Field
                settingId="system.window.vr-overlay-gpu-acceleration"
                controlId={VR_OVERLAY_CONTROL_ID}
                label={t(
                    'view.settings.general.application.disable_vr_overlay_gpu_acceleration',
                    { defaultValue: 'Disable VR Overlay GPU Acceleration' }
                )}
                description={loaded ? vrOverlayNote : undefined}
                error={vrOverlayError ?? undefined}
                disabled={!loaded || !vrOverlaySupported}
            >
                <Switch
                    id={VR_OVERLAY_CONTROL_ID}
                    checked={snapshot?.vrOverlayDisabled === true}
                    aria-invalid={Boolean(vrOverlayError) || undefined}
                    disabled={
                        pending !== null || !loaded || !vrOverlaySupported
                    }
                    onCheckedChange={
                        vrOverlaySupported
                            ? (value) => {
                                  void setVrOverlayDisabled(value);
                              }
                            : undefined
                    }
                />
            </Field>
        </>
    );
}
