import { KeyRoundIcon, RefreshCwIcon, SettingsIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import { probeMobileDlcxLicense } from '../../runtime/mobileDlcxController';
import { useMobileDlcxStore } from '../../state/mobileDlcxStore';

/**
 * 卡密引导卡（手机版）。
 *
 * 桌面在这里内嵌了一份「卡密 + API 根地址」表单；手机端**不重做**这套配置 ——
 * 第 1 波的设置页「云端 DLCX」区块（`DlcxSettingsSection`）已经是卡密 / 接口地址 /
 * 探测的落点，这里只读同一份 `mobileDlcxStore` 状态并给出三态说明 + 入口：
 *
 * - 没有卡密 → 引导去设置；
 * - 卡密无效 / 已过期 / 连不上云端 → 各自的说明 + 「重新检测」；
 * - 卡密有效 → 这块不渲染（页面主体显示查询区）。
 */
export function CloudLookupLicenseGate() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const { licenseKey, licenseStatus } = useMobileDlcxStore(
        useShallow((state) => ({
            licenseKey: state.licenseKey,
            licenseStatus: state.licenseStatus
        }))
    );
    const [probing, setProbing] = useState(false);

    const hasKey = Boolean(licenseKey.trim());
    const statusKey = !hasKey
        ? 'cloudlookup.license_status_missing'
        : licenseStatus === 'invalid'
          ? 'cloudlookup.probe_invalid'
          : licenseStatus === 'expired'
            ? 'cloudlookup.probe_expired'
            : licenseStatus === 'offline'
              ? 'cloudlookup.probe_offline'
              : 'cloudlookup.license_required_description';

    const probe = async () => {
        if (probing) {
            return;
        }
        setProbing(true);
        try {
            await probeMobileDlcxLicense();
        } finally {
            setProbing(false);
        }
    };

    return (
        <section
            className="border-border bg-card flex flex-col items-center gap-3 rounded-xl border border-dashed p-5 text-center"
            data-testid="cloud-lookup-license"
        >
            <KeyRoundIcon className="text-muted-foreground size-6" />
            <div className="flex flex-col gap-1">
                <h2 className="text-sm font-semibold">
                    {t('cloudlookup.license_required_title')}
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                    {t('cloudlookup.license_required_description')}
                </p>
            </div>
            <p
                className="text-muted-foreground text-xs leading-relaxed"
                role="status"
                data-testid="cloud-lookup-probe-status"
            >
                {t(statusKey)}
            </p>
            <div className="flex w-full flex-col gap-2">
                <button
                    type="button"
                    onClick={() => navigate('/settings')}
                    data-testid="cloud-lookup-open-settings"
                    className="bg-primary text-primary-foreground flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-4 text-base font-medium active:opacity-90"
                >
                    <SettingsIcon className="size-4" />
                    {t('cloudlookup.configure_license')}
                </button>
                {hasKey ? (
                    <button
                        type="button"
                        disabled={probing || licenseStatus === 'checking'}
                        onClick={() => void probe()}
                        data-testid="cloud-lookup-probe"
                        className="border-border flex min-h-11 w-full items-center justify-center gap-2 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {probing || licenseStatus === 'checking' ? (
                            <Spinner className="size-4" />
                        ) : (
                            <RefreshCwIcon className="size-4" />
                        )}
                        {t('cloudlookup.probe_again')}
                    </button>
                ) : null}
            </div>
        </section>
    );
}
