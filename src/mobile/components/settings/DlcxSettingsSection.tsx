import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';

import {
    loadMobileDlcxSettings,
    probeMobileDlcxLicense,
    saveMobileDlcxApiBase,
    saveMobileDlcxFeature,
    saveMobileDlcxLicenseKey,
    startMobileDlcxWatch,
    stopMobileDlcxWatch
} from '../../runtime/mobileDlcxController';
import {
    useMobileDlcxStore,
    type MobileDlcxFeatureKey,
    type MobileDlcxLicenseStatus,
    type MobileDlcxWatchState
} from '../../state/mobileDlcxStore';
import { MobileTextField } from '../MobileTextField';
import {
    SettingsFailure,
    SettingsRow,
    SettingsSection,
    SettingsStatus,
    SettingsSwitchRow
} from './SettingsPrimitives';

const LICENSE_STATUS_KEYS: Record<MobileDlcxLicenseStatus, string> = {
    unknown: 'settings.dlcx_status_unknown',
    checking: 'settings.dlcx_status_checking',
    ok: 'settings.dlcx_status_ok',
    invalid: 'settings.dlcx_status_invalid',
    expired: 'settings.dlcx_status_expired',
    offline: 'settings.dlcx_status_offline'
};

const WATCH_STATE_KEYS: Record<MobileDlcxWatchState, string> = {
    off: 'settings.dlcx_watch_state_off',
    connecting: 'settings.dlcx_watch_state_connecting',
    live: 'settings.dlcx_watch_state_live',
    error: 'settings.dlcx_watch_state_error',
    closed: 'settings.dlcx_watch_state_closed',
    invalid: 'settings.dlcx_watch_state_invalid',
    expired: 'settings.dlcx_watch_state_expired'
};

const FEATURE_ROWS: ReadonlyArray<{
    key: MobileDlcxFeatureKey;
    label: string;
    description: string;
}> = [
    {
        key: 'enableTrace',
        label: 'settings.dlcx_feature_trace',
        description: 'settings.dlcx_feature_trace_desc'
    },
    {
        key: 'enableWatchPush',
        label: 'settings.dlcx_feature_watch_push',
        description: 'settings.dlcx_feature_watch_push_desc'
    },
    {
        key: 'enableBlockAlerts',
        label: 'settings.dlcx_feature_block_alerts',
        description: 'settings.dlcx_feature_block_alerts_desc'
    },
    {
        key: 'ingestEnabled',
        label: 'settings.dlcx_feature_ingest',
        description: 'settings.dlcx_feature_ingest_desc'
    },
    {
        key: 'discoveryEnabled',
        label: 'settings.dlcx_feature_discovery',
        description: 'settings.dlcx_feature_discovery_desc'
    }
];

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error ?? '');
}

/**
 * 云端 DLCX 区块：卡密 / 接口地址 / 授权状态 / 观测流 / 功能开关。
 *
 * 配置键与默认值沿用旧版 `VRCX_oversee_*`；授权探测与观测流的命令口径见
 * `mobileDlcxController`。
 */
export function DlcxSettingsSection() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        licenseKey,
        apiBase,
        licenseStatus,
        features,
        watchState,
        watchMessage
    } = useMobileDlcxStore();
    const [licenseInput, setLicenseInput] = useState(licenseKey);
    const [baseInput, setBaseInput] = useState(apiBase);
    const [revealLicense, setRevealLicense] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    /** 提示：主文案本地化；`detail` 是后端原始串，只在「查看详情」里显示。 */
    const [notice, setNotice] = useState<{
        tone: 'muted' | 'success' | 'error';
        text: string;
        detail?: string;
    } | null>(null);
    const autoProbedRef = useRef(false);

    useEffect(() => {
        void loadMobileDlcxSettings();
    }, []);

    useEffect(() => {
        setLicenseInput(licenseKey);
    }, [licenseKey]);

    useEffect(() => {
        setBaseInput(apiBase);
    }, [apiBase]);

    // 与桌面一致：打开设置页时对「已保存且未验证」的卡密静默探测一次。
    useEffect(() => {
        if (autoProbedRef.current || status !== 'ready') {
            return;
        }
        if (!licenseKey.trim() || licenseStatus !== 'unknown') {
            return;
        }
        autoProbedRef.current = true;
        void probeMobileDlcxLicense();
    }, [licenseKey, licenseStatus, status]);

    const run = async (key: string, task: () => Promise<void>) => {
        setBusy(key);
        try {
            await task();
        } catch (taskError) {
            setNotice({
                tone: 'error',
                text: t('settings.save_failed'),
                detail: errorMessage(taskError)
            });
        } finally {
            setBusy(null);
        }
    };

    const saveLicense = () =>
        run('license', async () => {
            const value = licenseInput.trim();
            if (!value) {
                setNotice({
                    tone: 'error',
                    text: t('settings.dlcx_license_empty')
                });
                return;
            }
            await saveMobileDlcxLicenseKey(value);
            setNotice({
                tone: 'success',
                text: t('settings.dlcx_license_saved')
            });
            await probeMobileDlcxLicense();
        });

    const saveBase = () =>
        run('base', async () => {
            const value = baseInput.trim();
            if (value) {
                let url: URL;
                try {
                    url = new URL(value);
                } catch {
                    setNotice({
                        tone: 'error',
                        text: t('settings.dlcx_endpoint_invalid')
                    });
                    return;
                }
                if (url.protocol !== 'http:' && url.protocol !== 'https:') {
                    setNotice({
                        tone: 'error',
                        text: t('settings.dlcx_endpoint_invalid')
                    });
                    return;
                }
            }
            await saveMobileDlcxApiBase(value);
            setBaseInput(useMobileDlcxStore.getState().apiBase);
            setNotice({
                tone: 'success',
                text: t('settings.dlcx_endpoint_saved')
            });
        });

    const probe = () =>
        run('probe', async () => {
            await probeMobileDlcxLicense();
        });

    const toggleWatch = () =>
        run('watch', async () => {
            if (
                watchState === 'off' ||
                watchState === 'closed' ||
                watchState === 'error'
            ) {
                await startMobileDlcxWatch();
            } else {
                await stopMobileDlcxWatch();
            }
        });

    const toggleFeature = (key: MobileDlcxFeatureKey, enabled: boolean) => {
        useMobileDlcxStore.getState().setFeature(key, enabled);
        void saveMobileDlcxFeature(key, enabled).catch((featureError) => {
            useMobileDlcxStore.getState().setFeature(key, !enabled);
            setNotice({
                tone: 'error',
                text: t('settings.save_failed'),
                detail: errorMessage(featureError)
            });
        });
    };

    const watchConnected = watchState === 'connecting' || watchState === 'live';

    return (
        <SettingsSection title={t('settings.section_dlcx')}>
            {/* 输入行只保留输入框自带的标签，避免「卡密」在同一行出现两次。 */}
            <div className="border-border flex flex-col gap-2 border-b px-4 py-3">
                <MobileTextField
                    label={t('settings.dlcx_license_label')}
                    value={licenseInput}
                    onChange={setLicenseInput}
                    type={revealLicense ? 'text' : 'password'}
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={t('settings.dlcx_license_placeholder')}
                />
                <div className="flex flex-wrap gap-2">
                    <Button
                        type="button"
                        className="h-11 rounded-xl"
                        disabled={busy !== null || status === 'loading'}
                        onClick={() => void saveLicense()}
                    >
                        {t('settings.dlcx_license_save')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        className="h-11 rounded-xl"
                        disabled={busy !== null || status === 'loading'}
                        onClick={() => setRevealLicense((value) => !value)}
                    >
                        {t(
                            revealLicense
                                ? 'settings.dlcx_license_hide'
                                : 'settings.dlcx_license_show'
                        )}
                    </Button>
                </div>
            </div>

            <div className="border-border flex flex-col gap-2 border-b px-4 py-3">
                <MobileTextField
                    label={t('settings.dlcx_endpoint_label')}
                    value={baseInput}
                    onChange={setBaseInput}
                    type="url"
                    inputMode="url"
                    autoComplete="off"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={t('settings.dlcx_endpoint_placeholder')}
                />
                <Button
                    type="button"
                    className="h-11 self-start rounded-xl"
                    disabled={busy !== null || status === 'loading'}
                    onClick={() => void saveBase()}
                >
                    {t('settings.dlcx_endpoint_save')}
                </Button>
            </div>

            <SettingsRow
                label={t('settings.dlcx_status_label')}
                description={t(LICENSE_STATUS_KEYS[licenseStatus])}
            >
                <Button
                    type="button"
                    variant="outline"
                    className="h-11 self-start rounded-xl"
                    disabled={
                        busy !== null ||
                        status === 'loading' ||
                        licenseStatus === 'checking'
                    }
                    onClick={() => void probe()}
                >
                    {t('settings.dlcx_probe')}
                </Button>
            </SettingsRow>

            <SettingsRow
                label={t('settings.dlcx_watch_title')}
                description={t('settings.dlcx_watch_desc')}
            >
                <div className="flex flex-wrap items-center gap-2">
                    <Button
                        type="button"
                        variant={watchConnected ? 'outline' : 'default'}
                        className="h-11 rounded-xl"
                        disabled={
                            busy !== null ||
                            status === 'loading' ||
                            !licenseKey.trim()
                        }
                        onClick={() => void toggleWatch()}
                    >
                        {t(
                            watchConnected
                                ? 'settings.dlcx_watch_stop'
                                : 'settings.dlcx_watch_start'
                        )}
                    </Button>
                    <span
                        className={cn(
                            'text-sm',
                            watchState === 'error' ||
                                watchState === 'invalid' ||
                                watchState === 'expired'
                                ? 'text-destructive'
                                : 'text-muted-foreground'
                        )}
                    >
                        {t(WATCH_STATE_KEYS[watchState])}
                    </span>
                </div>
                {/* 后端给的状态说明是原始英文串：只放进「查看详情」。 */}
                {watchMessage ? (
                    <SettingsFailure detail={watchMessage} tone="muted" />
                ) : null}
            </SettingsRow>

            {FEATURE_ROWS.map((row) => (
                <SettingsSwitchRow
                    key={row.key}
                    label={t(row.label)}
                    description={t(row.description)}
                    checked={features[row.key]}
                    disabled={status === 'loading'}
                    onCheckedChange={(enabled) =>
                        toggleFeature(row.key, enabled)
                    }
                />
            ))}

            <div className="flex flex-col gap-1 px-4 py-3">
                {status === 'loading' ? (
                    <SettingsStatus busy>
                        {t('settings.loading')}
                    </SettingsStatus>
                ) : null}
                {status === 'error' ? (
                    <SettingsFailure
                        message={t('settings.load_failed')}
                        detail={error}
                    />
                ) : null}
                {notice ? (
                    notice.tone === 'error' ? (
                        <SettingsFailure
                            message={notice.text}
                            detail={notice.detail}
                        />
                    ) : (
                        <SettingsStatus tone={notice.tone}>
                            {notice.text}
                        </SettingsStatus>
                    )
                ) : null}
                <SettingsStatus>
                    {t('settings.dlcx_features_note')}
                </SettingsStatus>
            </div>
        </SettingsSection>
    );
}
