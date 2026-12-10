// License 引导卡 (对应旧版未授权引导卡)。v-next 设置面板暂无 DLCX 页,
// 这里直接内嵌最小配置表单: license 卡密 + API 根地址, 持久化到 configs 表
// (键名沿用旧版), 保存后自动发一次探测。

import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { probeLicense } from '@/services/dlcxApiService';
import { DLCX_API_BASE, useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Label } from '@/ui/shadcn/label';
import { Spinner } from '@/ui/shadcn/spinner';

const PROBE_STATUS_KEY: Record<string, string> = {
    ok: 'view.feed.cloud_lookup.probe_ok',
    invalid: 'view.feed.cloud_lookup.probe_invalid',
    expired: 'view.feed.cloud_lookup.probe_expired',
    offline: 'view.feed.cloud_lookup.probe_offline'
};

export function CloudLookupLicenseGate() {
    const { t } = useTranslation();
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const apiBase = useDLCXSettingsStore((state) => state.apiBase);
    const licenseStatus = useDLCXSettingsStore((state) => state.licenseStatus);
    const saveLicenseKey = useDLCXSettingsStore(
        (state) => state.saveLicenseKey
    );
    const saveApiBase = useDLCXSettingsStore((state) => state.saveApiBase);
    const [keyInput, setKeyInput] = useState(licenseKey);
    const [baseInput, setBaseInput] = useState(apiBase);
    const [saving, setSaving] = useState(false);
    const [probeStatus, setProbeStatus] = useState('');

    useEffect(() => {
        setKeyInput(licenseKey);
    }, [licenseKey]);

    useEffect(() => {
        setBaseInput(apiBase);
    }, [apiBase]);

    async function handleSave() {
        setSaving(true);
        try {
            await saveLicenseKey(keyInput);
            await saveApiBase(baseInput);
            const result = await probeLicense();
            setProbeStatus(result);
        } finally {
            setSaving(false);
        }
    }

    const probeMessage = probeStatus
        ? t(
              PROBE_STATUS_KEY[probeStatus] ||
                  'view.feed.cloud_lookup.probe_offline'
          )
        : licenseStatus === 'invalid' || licenseStatus === 'expired'
          ? t(
                licenseStatus === 'invalid'
                    ? 'view.feed.cloud_lookup.probe_invalid'
                    : 'view.feed.cloud_lookup.probe_expired'
            )
          : '';

    return (
        <div
            className="flex flex-col items-center gap-3 rounded-lg border border-dashed p-6 text-center"
            data-testid="cloud-lookup-license"
        >
            <KeyRound className="text-muted-foreground size-6" />
            <div>
                <h2 className="text-sm font-semibold">
                    {t('view.feed.cloud_lookup.license_required_title')}
                </h2>
                <p className="text-muted-foreground mt-1 text-sm">
                    {t('view.feed.cloud_lookup.license_required_description')}
                </p>
            </div>
            <div className="flex w-full max-w-md flex-col gap-3 text-left">
                <div className="flex flex-col gap-1.5">
                    <Label
                        htmlFor="cloud-lookup-license-key"
                        className="text-sm"
                    >
                        {t('view.feed.cloud_lookup.license_key_label')}
                    </Label>
                    <Input
                        id="cloud-lookup-license-key"
                        value={keyInput}
                        onChange={(event) => setKeyInput(event.target.value)}
                        placeholder="dlcx-..."
                        className="font-mono text-xs"
                        data-testid="cloud-lookup-license-key-input"
                    />
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="cloud-lookup-api-base" className="text-sm">
                        {t('view.feed.cloud_lookup.api_base_label')}
                    </Label>
                    <Input
                        id="cloud-lookup-api-base"
                        value={baseInput}
                        onChange={(event) => setBaseInput(event.target.value)}
                        placeholder={DLCX_API_BASE}
                        className="font-mono text-xs"
                        data-testid="cloud-lookup-api-base-input"
                    />
                </div>
                <Button
                    variant="outline"
                    className="self-center"
                    disabled={saving || !keyInput.trim()}
                    data-testid="cloud-lookup-save-license"
                    onClick={() => void handleSave()}
                >
                    {saving ? <Spinner className="size-4" /> : null}
                    {t('view.feed.cloud_lookup.save_config')}
                </Button>
                {probeMessage ? (
                    <p
                        className="text-muted-foreground text-center text-xs"
                        role="status"
                        data-testid="cloud-lookup-probe-status"
                    >
                        {probeMessage}
                    </p>
                ) : null}
            </div>
        </div>
    );
}
