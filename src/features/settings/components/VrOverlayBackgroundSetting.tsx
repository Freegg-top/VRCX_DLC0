import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { commands } from '@/platform/tauri/bindings';
import type { VrOverlayWristBackgroundSnapshot } from '@/platform/tauri/bindings';
import { Switch } from '@/ui/shadcn/switch';

import { Field } from './SettingsField';

function errorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
}

/**
 * VR 背景（旧版 `VRCX_vrBackgroundEnabled`）：手腕 overlay 是否绘制背景面板。
 *
 * 机器级偏好：不进 `preferencesStore`，读写都走后端命令；默认值以后端返回为准，
 * 写入后运行中的 overlay 下一帧生效，不需要重启。
 */
export function VrOverlayBackgroundSetting() {
    const { t } = useTranslation();
    const [snapshot, setSnapshot] =
        useState<VrOverlayWristBackgroundSnapshot | null>(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        commands
            .appVrOverlayBackgroundGet()
            .then((result) => {
                if (active) {
                    setSnapshot(result);
                }
            })
            .catch((failure: unknown) => {
                if (active) {
                    setError(errorMessage(failure));
                }
            });
        return () => {
            active = false;
        };
    }, []);

    async function change(enabled: boolean) {
        setPending(true);
        setError(null);
        try {
            setSnapshot(await commands.appVrOverlayBackgroundSet(enabled));
        } catch (failure: unknown) {
            setError(errorMessage(failure));
        } finally {
            setPending(false);
        }
    }

    return (
        <Field
            settingId="vr.wrist.background"
            label={t('view.settings.vr.wrist_overlay.background', {
                defaultValue: 'VR Background'
            })}
            description={t(
                'view.settings.vr.wrist_overlay.background_description',
                {
                    defaultValue:
                        'Draw the panel background behind the wrist overlay. Turn it off to make the panel transparent so the VR view shows through. Takes effect immediately.'
                }
            )}
            error={error ?? undefined}
        >
            <Switch
                checked={snapshot?.enabled === true}
                disabled={pending || !snapshot}
                onCheckedChange={(value) => {
                    void change(value);
                }}
            />
        </Field>
    );
}
