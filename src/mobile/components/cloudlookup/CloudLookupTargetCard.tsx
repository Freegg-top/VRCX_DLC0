import { CloudIcon, XIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useKnownUserFact } from '@/lib/useKnownUser';
import { userImage } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    cancelMobileCloudSearch,
    continueMobileCloudSearch,
    startMobileCloudSearch,
    type MobileCloudConfirm
} from '../../runtime/mobileCloudLookupController';
import { useMobileCloudLookupStore } from '../../state/mobileCloudLookupStore';
import { MobileAvatar } from '../MobileAvatar';
import { CloudLookupCompanionsSection } from './CloudLookupCompanionsSection';
import { CloudLookupHistorySection } from './CloudLookupHistorySection';
import { CloudLookupLookupSection } from './CloudLookupLookupSection';
import { mobileCloudSearchErrorKey } from './cloudLookupModel';

/**
 * 单个查询目标卡片：头像 / 名称 / ID + 云端历史回溯 + 移除，组合三个数据区块
 * （云端历史 / 全量回溯 / 高频同行）。
 *
 * 口径照桌面 `CloudLookupTargetCard`：
 * - 回溯按钮在卡密不可用 / 正在查额度 / 已有搜索在跑时禁用；
 * - 进行中给一行进度 + 「取消」（只停本地轮询）；
 * - 失败给错误文案，有 search_id 且可续查时给「继续查询」（不重复创建搜索）；
 * - 取消后给一行「已在本地停止」；
 * - 移除要过二次确认（破坏性）。
 *
 * 实例名册与目标无关，整页只有一块（见 `CloudLookupRosterSection`）。
 */
export function CloudLookupTargetCard({
    userId,
    available,
    requestConfirm,
    onRemove
}: {
    userId: string;
    available: boolean;
    requestConfirm: MobileCloudConfirm;
    /** 移除目标（页面负责落库与提示）；返回是否成功。 */
    onRemove: (userId: string, displayName: string) => Promise<boolean>;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const target = useMobileCloudLookupStore(
        (state) => state.targetsById[userId]
    );
    const knownUser = useKnownUserFact(userId);
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);

    const displayName = useMemo(
        () =>
            (typeof knownUser?.displayName === 'string'
                ? knownUser.displayName.trim()
                : '') || userId,
        [knownUser, userId]
    );
    const imageUrl = userImage(knownUser, 96, endpoint || null);

    const searchState = target?.searchState ?? 'idle';
    const searchErrorKind = target?.searchErrorKind ?? '';
    const isRunning = searchState === 'pending' || searchState === 'partial';
    const quotaLoading = Boolean(target?.quotaLoading);
    const canContinue =
        Boolean(target?.searchId) &&
        Boolean(target?.canResume) &&
        searchState === 'error';

    const openProfile = () => {
        navigate(`/friend/${encodeURIComponent(userId)}`);
    };

    const confirmRemove = async () => {
        const ok = await requestConfirm({
            titleKey: 'cloudlookup.remove_confirm_title',
            descriptionKey: 'cloudlookup.remove_confirm_description',
            descriptionParams: { name: displayName },
            confirmKey: 'cloudlookup.remove_confirm_action',
            destructive: true
        });
        if (!ok) {
            return;
        }
        await onRemove(userId, displayName);
    };

    return (
        <article
            className="border-border bg-card flex min-w-0 flex-col overflow-hidden rounded-xl border"
            data-testid={`cloud-lookup-target-${userId}`}
        >
            <div
                className="flex min-w-0 items-start gap-3 px-3 pt-3"
                data-testid={`cloud-lookup-target-header-${userId}`}
            >
                <button
                    type="button"
                    aria-label={t('cloudlookup.open_profile', {
                        name: displayName
                    })}
                    data-testid={`cloud-lookup-target-avatar-${userId}`}
                    onClick={openProfile}
                    className="shrink-0 rounded-full"
                >
                    <MobileAvatar
                        imageUrl={imageUrl}
                        name={displayName}
                        className="size-11"
                    />
                </button>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <button
                        type="button"
                        data-testid={`cloud-lookup-target-name-${userId}`}
                        onClick={openProfile}
                        className="min-w-0 truncate text-left text-base font-medium"
                    >
                        {displayName}
                    </button>
                    <span className="text-muted-foreground font-mono text-xs break-all">
                        {userId}
                    </span>
                    {isRunning ? (
                        <p
                            className="text-muted-foreground flex min-h-11 flex-wrap items-center gap-2 text-xs"
                            role="status"
                            data-testid={`cloud-lookup-search-progress-${userId}`}
                        >
                            <Spinner className="size-3.5" />
                            {t('cloudlookup.search_pending')}
                            <button
                                type="button"
                                onClick={() => cancelMobileCloudSearch(userId)}
                                className="min-h-11 underline"
                            >
                                {t('cloudlookup.cancel')}
                            </button>
                        </p>
                    ) : null}
                </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 px-3 py-3">
                <button
                    type="button"
                    disabled={!available || quotaLoading || isRunning}
                    data-testid={`cloud-lookup-backfill-${userId}`}
                    onClick={() =>
                        void startMobileCloudSearch({
                            userId,
                            displayName,
                            confirm: requestConfirm
                        })
                    }
                    className="border-border flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {quotaLoading ? (
                        <Spinner className="size-4" />
                    ) : (
                        <CloudIcon className="size-4" />
                    )}
                    {t('cloudlookup.backfill')}
                </button>
                <button
                    type="button"
                    aria-label={t('cloudlookup.remove_target', {
                        name: displayName
                    })}
                    data-testid={`cloud-lookup-remove-${userId}`}
                    onClick={() => void confirmRemove()}
                    className="text-muted-foreground ml-auto flex size-11 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                >
                    <XIcon className="size-5" />
                </button>
            </div>

            {searchErrorKind ? (
                <div
                    className="border-destructive/40 mx-3 mb-3 flex flex-col items-start gap-2 rounded-lg border p-3"
                    role="alert"
                    data-testid={`cloud-lookup-search-error-${userId}`}
                >
                    <p className="text-sm leading-relaxed">
                        {t(mobileCloudSearchErrorKey(searchErrorKind))}
                    </p>
                    {canContinue ? (
                        <button
                            type="button"
                            data-testid={`cloud-lookup-continue-${userId}`}
                            onClick={() => continueMobileCloudSearch(userId)}
                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('cloudlookup.continue_query')}
                        </button>
                    ) : null}
                </div>
            ) : null}

            {searchState === 'cancelled' ? (
                <p
                    className="text-muted-foreground mx-3 mb-3 text-xs leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-search-cancelled-${userId}`}
                >
                    {t('cloudlookup.search_cancelled')}
                </p>
            ) : null}

            <CloudLookupHistorySection userId={userId} available={available} />
            <CloudLookupLookupSection
                userId={userId}
                displayName={displayName}
                available={available}
                requestConfirm={requestConfirm}
            />
            <CloudLookupCompanionsSection
                userId={userId}
                available={available}
            />
        </article>
    );
}
