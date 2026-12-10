// 设置页 DLCX 页 (移植自旧版 views/Settings/components/Tabs/DLCXTab.vue):
// 授权 / 云端地址 / 数据上报 / 功能开关 / 新手向导重播。
// 配置全部落在 dlcxSettingsStore (configs 表 VRCX_oversee_* 键, 与旧版共用)。

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { SettingsCard } from '@/components/layout/SettingsCard';
import { clearIsolatedUserCache } from '@/features/cloud-lookup/dlcxIsolated';
import { useOnboardingStore } from '@/features/onboarding/onboardingStore';
import { probeLicense } from '@/services/dlcxApiService';
import { toast } from '@/services/toastService';
import {
    DLCX_API_BASE,
    registerDLCXCloudCacheInvalidator,
    useDLCXSettingsStore,
    type DLCXLicenseStatus
} from '@/state/dlcxSettingsStore';
import { SecretInput } from '@/ui/secret-input';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';
import { Switch } from '@/ui/shadcn/switch';

import { Field } from '../SettingsField';
import { SettingsTabContent } from '../SettingsViewParts';
import { DlcxIngestStatus } from './dlcx/DlcxIngestStatus';

const LICENSE_KEY_CONTROL_ID = 'settings-dlcx-license-key';
const API_BASE_CONTROL_ID = 'settings-dlcx-api-base';

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** 开关写入 configs 表失败时提示 (store 已乐观更新, 这里只负责反馈)。 */
function persistToggle(action: Promise<void>) {
    void action.catch((error: unknown) => {
        toast.add({ type: 'error', title: errorMessage(error) });
    });
}

function licenseStatusBadgeVariant(
    status: DLCXLicenseStatus
): 'default' | 'destructive' | 'secondary' {
    if (status === 'ok') {
        return 'default';
    }
    if (status === 'invalid' || status === 'expired') {
        return 'destructive';
    }
    return 'secondary';
}

function DlcxLicenseSettingsGroup() {
    const { t } = useTranslation();
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const licenseStatus = useDLCXSettingsStore((state) => state.licenseStatus);
    const saveLicenseKey = useDLCXSettingsStore(
        (state) => state.saveLicenseKey
    );
    const [licenseKeyInput, setLicenseKeyInput] = useState(licenseKey);
    const [probing, setProbing] = useState(false);

    // store 初始化 (读 configs) 可能晚于本组件挂载, 同步到输入框;
    // 保存后两侧值一致, effect 不会再改动输入。
    useEffect(() => {
        setLicenseKeyInput(licenseKey);
    }, [licenseKey]);

    // 打开设置页时静默探测一次已保存的卡密（不弹提示）：否则重启后状态会一直
    // 停在「未验证」，而底栏其实已经连上云端。只在「有卡密且状态未知」时探一次；
    // 用户自己点过保存 / 测试连接后不再自动探（那条路径本来就会探测）。
    const autoProbedRef = useRef(false);
    const userProbedRef = useRef(false);
    useEffect(() => {
        if (autoProbedRef.current || userProbedRef.current) {
            return;
        }
        if (!licenseKey.trim() || licenseStatus !== 'unknown') {
            return;
        }
        autoProbedRef.current = true;
        void probeLicense().catch(() => undefined);
    }, [licenseKey, licenseStatus]);

    /** 探测当前已保存的 license 并按结果提示。 */
    async function runProbe() {
        userProbedRef.current = true;
        if (probing) {
            return;
        }
        if (!useDLCXSettingsStore.getState().licenseKey.trim()) {
            toast.add({
                type: 'error',
                title: t('view.settings.dlcx.license.not_configured')
            });
            return;
        }
        setProbing(true);
        let result: DLCXLicenseStatus;
        try {
            result = await probeLicense();
        } finally {
            setProbing(false);
        }
        toast.add({
            type:
                result === 'ok'
                    ? 'success'
                    : result === 'invalid' || result === 'expired'
                      ? 'error'
                      : 'info',
            title: t(`view.settings.dlcx.license.result_${result}`)
        });
    }

    async function saveLicense() {
        userProbedRef.current = true;
        // 空 key 只提示一次 (not_configured), 不写存储也不弹保存成功
        const value = licenseKeyInput.trim();
        if (!value) {
            toast.add({
                type: 'error',
                title: t('view.settings.dlcx.license.not_configured')
            });
            return;
        }
        await saveLicenseKey(value);
        toast.add({
            type: 'success',
            title: t('view.settings.dlcx.license.saved')
        });
        await runProbe();
    }

    return (
        <SettingsCard
            cardId="dlcx.license"
            title={t('view.settings.dlcx.license.header')}
            description={
                <span className="flex flex-col gap-1">
                    <span>{t('view.settings.dlcx.license.description')}</span>
                    <span>{t('view.settings.dlcx.license.how_to_get')}</span>
                </span>
            }
        >
            <Field
                settingId="dlcx.license.key"
                label={t('view.settings.dlcx.license.key_label')}
                description={t('view.settings.dlcx.license.key_description')}
                controlId={LICENSE_KEY_CONTROL_ID}
                // 卡密较长且带两个按钮, 控件独占一行, 避免窄控件列里换行堆叠。
                className="lg:grid-cols-1 lg:items-start"
                controlClassName="lg:justify-start"
            >
                <div className="flex flex-wrap items-center gap-2">
                    <SecretInput
                        id={LICENSE_KEY_CONTROL_ID}
                        value={licenseKeyInput}
                        placeholder={t(
                            'view.settings.dlcx.license.key_placeholder'
                        )}
                        className="w-72 font-mono"
                        onChange={(event) =>
                            setLicenseKeyInput(event.target.value)
                        }
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                void saveLicense();
                            }
                        }}
                    />
                    <Button
                        type="button"
                        size="sm"
                        onClick={() => void saveLicense()}
                    >
                        {t('view.settings.dlcx.license.save')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={probing}
                        onClick={() => void runProbe()}
                    >
                        {probing ? (
                            <Spinner
                                className="size-3.5"
                                data-icon="inline-start"
                            />
                        ) : null}
                        {t('view.settings.dlcx.license.test')}
                    </Button>
                </div>
            </Field>

            <Field
                settingId="dlcx.license.status"
                label={t('view.settings.dlcx.license.status_label')}
            >
                <Badge variant={licenseStatusBadgeVariant(licenseStatus)}>
                    {t(`view.settings.dlcx.license.status_${licenseStatus}`)}
                </Badge>
            </Field>
        </SettingsCard>
    );
}

function DlcxEndpointSettingsGroup() {
    const { t } = useTranslation();
    const apiBase = useDLCXSettingsStore((state) => state.apiBase);
    const saveApiBase = useDLCXSettingsStore((state) => state.saveApiBase);
    const [apiBaseInput, setApiBaseInput] = useState(apiBase);

    useEffect(() => {
        setApiBaseInput(apiBase);
    }, [apiBase]);

    async function save() {
        const raw = apiBaseInput.trim();
        if (raw) {
            let url: URL;
            try {
                url = new URL(raw);
            } catch {
                toast.add({
                    type: 'error',
                    title: t('view.settings.dlcx.endpoint.invalid')
                });
                return;
            }
            if (url.protocol !== 'http:' && url.protocol !== 'https:') {
                toast.add({
                    type: 'error',
                    title: t('view.settings.dlcx.endpoint.invalid')
                });
                return;
            }
        }
        await saveApiBase(raw);
        // 留空时 store 回退内置默认地址, 输入框同步成实际生效值。
        setApiBaseInput(useDLCXSettingsStore.getState().apiBase);
        toast.add({
            type: 'success',
            title: t('view.settings.dlcx.endpoint.saved')
        });
    }

    return (
        <SettingsCard
            cardId="dlcx.endpoint"
            title={t('view.settings.dlcx.endpoint.header')}
        >
            <Field
                settingId="dlcx.endpoint.base"
                label={t('view.settings.dlcx.endpoint.base_label')}
                description={t('view.settings.dlcx.endpoint.base_description')}
                controlId={API_BASE_CONTROL_ID}
                className="lg:grid-cols-1 lg:items-start"
                controlClassName="lg:justify-start"
            >
                <div className="flex flex-wrap items-center gap-2">
                    <Input
                        id={API_BASE_CONTROL_ID}
                        value={apiBaseInput}
                        placeholder={DLCX_API_BASE}
                        className="w-64 font-mono"
                        onChange={(event) =>
                            setApiBaseInput(event.target.value)
                        }
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                void save();
                            }
                        }}
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void save()}
                    >
                        {t('view.settings.dlcx.endpoint.save')}
                    </Button>
                </div>
            </Field>
        </SettingsCard>
    );
}

function DlcxDataReportingSettingsGroup() {
    const { t } = useTranslation();
    const ingestEnabled = useDLCXSettingsStore((state) => state.ingestEnabled);
    const discoveryEnabled = useDLCXSettingsStore(
        (state) => state.discoveryEnabled
    );
    const saveIngestEnabled = useDLCXSettingsStore(
        (state) => state.saveIngestEnabled
    );
    const saveDiscoveryEnabled = useDLCXSettingsStore(
        (state) => state.saveDiscoveryEnabled
    );

    return (
        <SettingsCard
            cardId="dlcx.data-reporting"
            title={t('view.settings.dlcx.data_reporting.header')}
            description={t('view.settings.dlcx.data_reporting.description')}
        >
            <Field
                settingId="dlcx.data-reporting.ingest"
                label={t('view.settings.dlcx.data_reporting.ingest.enable')}
                description={t(
                    'view.settings.dlcx.data_reporting.ingest.enable_description'
                )}
            >
                <Switch
                    checked={ingestEnabled}
                    aria-label={t(
                        'view.settings.dlcx.data_reporting.ingest.enable'
                    )}
                    onCheckedChange={(checked) =>
                        persistToggle(saveIngestEnabled(checked))
                    }
                />
            </Field>

            <Field
                settingId="dlcx.data-reporting.discovery"
                label={t('view.settings.dlcx.data_reporting.discovery.enable')}
                description={t(
                    'view.settings.dlcx.data_reporting.discovery.enable_description'
                )}
            >
                <Switch
                    checked={discoveryEnabled}
                    aria-label={t(
                        'view.settings.dlcx.data_reporting.discovery.enable'
                    )}
                    onCheckedChange={(checked) =>
                        persistToggle(saveDiscoveryEnabled(checked))
                    }
                />
            </Field>

            {/* 实时状态区: 只读 dlcxIngestStore, 不新增 settingId (manifest 未登记)。 */}
            <DlcxIngestStatus />
        </SettingsCard>
    );
}

function DlcxFeatureTogglesSettingsGroup() {
    const { t } = useTranslation();
    const enableTrace = useDLCXSettingsStore((state) => state.enableTrace);
    const enableWatchPush = useDLCXSettingsStore(
        (state) => state.enableWatchPush
    );
    const enableBlockAlerts = useDLCXSettingsStore(
        (state) => state.enableBlockAlerts
    );
    const saveEnableTrace = useDLCXSettingsStore(
        (state) => state.saveEnableTrace
    );
    const saveEnableWatchPush = useDLCXSettingsStore(
        (state) => state.saveEnableWatchPush
    );
    const saveEnableBlockAlerts = useDLCXSettingsStore(
        (state) => state.saveEnableBlockAlerts
    );

    return (
        <SettingsCard
            cardId="dlcx.features"
            title={t('view.settings.dlcx.features.header')}
        >
            <Field
                settingId="dlcx.features.trace"
                label={t('view.settings.dlcx.features.trace')}
                description={t('view.settings.dlcx.features.trace_description')}
            >
                <Switch
                    checked={enableTrace}
                    aria-label={t('view.settings.dlcx.features.trace')}
                    onCheckedChange={(checked) =>
                        persistToggle(saveEnableTrace(checked))
                    }
                />
            </Field>

            <Field
                settingId="dlcx.features.watch-push"
                label={t('view.settings.dlcx.features.watch_push')}
                description={t(
                    'view.settings.dlcx.features.watch_push_description'
                )}
            >
                <Switch
                    checked={enableWatchPush}
                    aria-label={t('view.settings.dlcx.features.watch_push')}
                    onCheckedChange={(checked) =>
                        persistToggle(saveEnableWatchPush(checked))
                    }
                />
            </Field>

            <Field
                settingId="dlcx.features.block-alerts"
                label={t('view.settings.dlcx.features.block_alerts')}
                description={t(
                    'view.settings.dlcx.features.block_alerts_description'
                )}
            >
                <Switch
                    checked={enableBlockAlerts}
                    aria-label={t('view.settings.dlcx.features.block_alerts')}
                    onCheckedChange={(checked) =>
                        persistToggle(saveEnableBlockAlerts(checked))
                    }
                />
            </Field>
        </SettingsCard>
    );
}

function DlcxOnboardingSettingsGroup() {
    const { t } = useTranslation();
    const openGuide = useOnboardingStore((state) => state.openGuide);

    return (
        <SettingsCard
            cardId="dlcx.onboarding"
            title={t('view.settings.dlcx.onboarding.header')}
        >
            <Field
                settingId="dlcx.onboarding.replay"
                label={t('view.settings.dlcx.onboarding.replay_label')}
            >
                <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={openGuide}
                    >
                        {t('view.settings.dlcx.onboarding.replay_button')}
                    </Button>
                </div>
            </Field>
        </SettingsCard>
    );
}

export function SettingsDlcxTab() {
    const ensureLoaded = useDLCXSettingsStore((state) => state.ensureLoaded);

    useEffect(() => {
        // 直接从设置页进入时 store 可能还没读 configs, 这里主动拉一次,
        // 已有卡密/开关才会显示出来。
        void ensureLoaded().catch((error: unknown) => {
            console.warn('[dlcx] failed to load settings:', error);
        });
    }, [ensureLoaded]);

    useEffect(
        // store 不允许依赖 feature 模块, 这里把 cloud-lookup 的隔离名单缓存登记给
        // store, 改 key/base 时一并清空 (设置页是改 key/base 的主入口)。
        () => registerDLCXCloudCacheInvalidator(clearIsolatedUserCache),
        []
    );

    return (
        <SettingsTabContent value="dlcx">
            <DlcxLicenseSettingsGroup />
            <DlcxEndpointSettingsGroup />
            <DlcxDataReportingSettingsGroup />
            <DlcxFeatureTogglesSettingsGroup />
            <DlcxOnboardingSettingsGroup />
        </SettingsTabContent>
    );
}
