import { CloudIcon, ServerOffIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import { resolveMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import { CloudLookupLicenseGate } from '../components/cloudlookup/CloudLookupLicenseGate';
import { selectMobileCloudAvailable } from '../components/cloudlookup/cloudLookupModel';
import { CloudLookupRosterSection } from '../components/cloudlookup/CloudLookupRosterSection';
import { CloudLookupTargetCard } from '../components/cloudlookup/CloudLookupTargetCard';
import { CloudLookupTargetInput } from '../components/cloudlookup/CloudLookupTargetInput';
import { useCloudLookupConfirm } from '../components/cloudlookup/useCloudLookupConfirm';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import {
    addMobileCloudLookupTarget,
    loadMobileCloudLookup,
    removeMobileCloudLookupTarget,
    resetMobileCloudLookup,
    resumeMobileCloudLookupPolling,
    stopMobileCloudLookupPolling,
    syncMobileCloudAvailability
} from '../runtime/mobileCloudLookupController';
import { useMobileCloudLookupStore } from '../state/mobileCloudLookupStore';
import { useMobileDlcxStore } from '../state/mobileDlcxStore';

/**
 * 云端 DLCX 查询页（推入页，账号绑定页面）。
 *
 * 桌面结构：`AccountBoundPageGate` → 卡密门 → 目标输入 → 每张目标卡片
 * （历史 / 全量回溯 / 高频同行 / 实例名册）。手机端保持同一套机制，单列卡片化：
 *
 * - 聚合态整页锁定由外壳接线（`mobileAccountBoundRoutes.ts`）；控制器在 `locked`
 *   时不发任何命令；
 * - 卡密 / 接口地址 / 授权状态复用设置页「云端 DLCX」区块（`mobileDlcxStore`），
 *   这里只读；不可用时给引导卡并禁用全部云端区块；
 * - 目标列表落库在 configs 表（与桌面同一个键），输入区只添加目标、绝不创建搜索；
 * - 实例名册与目标无关，整页只有一块（桌面在每张卡片里重复一份）。
 */
export function CloudLookupPage() {
    const { t } = useTranslation('mobile');
    const { status, error, targets } = useMobileCloudLookupStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            targets: state.targets
        }))
    );
    const { settingsStatus, licenseKey, licenseStatus } = useMobileDlcxStore(
        useShallow((state) => ({
            settingsStatus: state.status,
            licenseKey: state.licenseKey,
            licenseStatus: state.licenseStatus
        }))
    );
    const scope = useMobileAccountScope();
    const owner = useMemo(
        () =>
            resolveMobileAccountBoundOwner({
                mode: scope.mode,
                focusedUserId: scope.focusedUserId,
                activeUserId: scope.activeUserId
            }),
        [scope.activeUserId, scope.focusedUserId, scope.mode]
    );
    const available = selectMobileCloudAvailable({
        licenseKey,
        licenseStatus
    });
    const { request: requestConfirm, sheet } = useCloudLookupConfirm();
    const [notice, setNotice] = useState<{
        tone: 'success' | 'error';
        text: string;
    } | null>(null);

    // 进页面：对一次口径（宿主 / 取数账号 / 卡密 / 目标列表），并续上离开前没跑完的轮询。
    useEffect(() => {
        void loadMobileCloudLookup();
        resumeMobileCloudLookupPolling();
        return () => {
            stopMobileCloudLookupPolling();
        };
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的数据全部作废后重取。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileCloudLookup();
        void loadMobileCloudLookup();
    }, [owner.ownerUserId]);

    // 卡密变得不可用：停掉轮询、搜索状态复位（桌面 `available` 变化的收敛）。
    useEffect(() => {
        syncMobileCloudAvailability(available);
    }, [available]);

    const handleAdd = useCallback(
        (userId: string) => addMobileCloudLookupTarget(userId),
        []
    );

    const handleRemove = useCallback(
        async (userId: string, displayName: string) => {
            const removed = await removeMobileCloudLookupTarget(userId);
            setNotice(
                removed
                    ? {
                          tone: 'success',
                          text: t('cloudlookup.removed', {
                              name: displayName
                          })
                      }
                    : { tone: 'error', text: t('cloudlookup.remove_failed') }
            );
            return removed;
        },
        [t]
    );

    const showGate = settingsStatus === 'ready' && !available;
    const loading = status === 'loading' && targets.length === 0;
    const failedFirstLoad = status === 'error' && targets.length === 0;

    if (status === 'host-unavailable') {
        return (
            <div className="text-muted-foreground flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <ServerOffIcon className="size-7" />
                <p className="text-foreground text-base font-medium">
                    {t('cloudlookup.host_unavailable')}
                </p>
                <p className="max-w-sm text-sm leading-relaxed">
                    {t('cloudlookup.host_unavailable_hint')}
                </p>
            </div>
        );
    }

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-4 px-4 py-4">
            <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                {t('cloudlookup.description')}
            </p>

            {showGate ? <CloudLookupLicenseGate /> : null}

            {status === 'error' && targets.length ? (
                <SettingsFailure
                    message={t('cloudlookup.load_failed')}
                    detail={error}
                />
            ) : null}

            <CloudLookupTargetInput onAdd={handleAdd} />

            {notice?.tone === 'success' ? (
                <SettingsStatus tone="success">{notice.text}</SettingsStatus>
            ) : null}
            {notice?.tone === 'error' ? (
                <SettingsFailure message={notice.text} />
            ) : null}

            {loading ? (
                <div className="text-muted-foreground flex flex-col items-center justify-center gap-3 py-8">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('cloudlookup.loading')}</p>
                </div>
            ) : failedFirstLoad ? (
                <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
                    <SettingsFailure
                        message={t('cloudlookup.load_failed')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileCloudLookup()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : targets.length === 0 ? (
                <section
                    className="border-border flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center"
                    data-testid="cloud-lookup-targets-empty"
                >
                    <CloudIcon className="text-muted-foreground size-6" />
                    <h2 className="text-sm font-semibold">
                        {t('cloudlookup.targets_empty_title')}
                    </h2>
                    <p className="text-muted-foreground max-w-md text-sm leading-relaxed">
                        {t('cloudlookup.targets_empty_description')}
                    </p>
                </section>
            ) : (
                <div
                    className="flex min-w-0 flex-col gap-3"
                    data-testid="cloud-lookup-targets"
                >
                    {targets.map((userId) => (
                        <CloudLookupTargetCard
                            key={userId}
                            userId={userId}
                            available={available}
                            requestConfirm={requestConfirm}
                            onRemove={handleRemove}
                        />
                    ))}
                </div>
            )}

            <CloudLookupRosterSection available={available} />

            {sheet}
        </div>
    );
}
