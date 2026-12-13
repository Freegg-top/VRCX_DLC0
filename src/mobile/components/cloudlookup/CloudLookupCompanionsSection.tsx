import { ChevronRightIcon, UsersIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Spinner } from '@/ui/shadcn/spinner';

import { loadMobileCloudCompanions } from '../../runtime/mobileCloudLookupController';
import { useMobileCloudLookupStore } from '../../state/mobileCloudLookupStore';
import { MobileAvatar } from '../MobileAvatar';
import {
    formatMobileCloudTime,
    mobileCloudCompanionName,
    sanitizeMobileCloudImageUrl
} from './cloudLookupModel';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

/** 客户端分页：每次「显示更多」多渲染一屏。 */
const COMPANIONS_STEP = 20;

/**
 * 高频同行区块。
 *
 * 口径照桌面 `CloudLookupCompanionsSection`：
 * - 展开时才拉取（`getUserConnections(userId, 200)`）；
 * - **fail-closed**：隔离名单不可知时不渲染任何同行数据，只给「隔离名单暂不可用」；
 * - 隔离用户整行过滤掉，剩下的按同处次数倒序；
 * - 行上头像 / 名字点开资料，行内展开「实例 / 首次同处」明细。
 *
 * 手机端差异：列表按客户端分页渲染；云端给的头像地址只放行 https。
 */
export function CloudLookupCompanionsSection({
    userId,
    available
}: {
    userId: string;
    available: boolean;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const companions = useMobileCloudLookupStore(
        (state) => state.targetsById[userId]?.companions
    );
    const initialized = Boolean(companions?.initialized);
    const [expanded, setExpanded] = useState(false);
    const [visibleCount, setVisibleCount] = useState(COMPANIONS_STEP);

    useEffect(() => {
        if (!available) {
            return;
        }
        if (expanded && !initialized) {
            void loadMobileCloudCompanions(userId);
        }
    }, [available, expanded, initialized, userId]);

    const entries = companions?.entries ?? [];
    const visibleEntries = entries.slice(0, visibleCount);
    const hasMore = entries.length > visibleCount;
    const isolationBlocked = Boolean(companions?.isolationBlocked);

    const openProfile = (otherId: string) => {
        if (!otherId) {
            return;
        }
        navigate(`/friend/${encodeURIComponent(otherId)}`);
    };

    return (
        <CloudLookupSectionShell
            icon={<UsersIcon aria-hidden />}
            title={t('cloudlookup.companions_title')}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
            testId={`cloud-lookup-companions-section-${userId}`}
        >
            {!available ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-companions-unauthorized-${userId}`}
                >
                    {t('cloudlookup.license_required_description')}
                </p>
            ) : null}

            {companions?.loading ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                    role="status"
                    data-testid={`cloud-lookup-companions-loading-${userId}`}
                >
                    <Spinner className="size-4" />
                    {t('cloudlookup.companions_loading')}
                </p>
            ) : initialized && !isolationBlocked ? (
                entries.length === 0 ? (
                    <p
                        className="text-muted-foreground text-sm"
                        data-testid={`cloud-lookup-companions-empty-${userId}`}
                    >
                        {t('cloudlookup.companions_empty')}
                    </p>
                ) : (
                    <ol className="flex min-w-0 flex-col gap-2">
                        {visibleEntries.map((companion) => {
                            const otherId = String(companion.other_id ?? '');
                            const name = mobileCloudCompanionName(companion);
                            const avatarUrl = sanitizeMobileCloudImageUrl(
                                companion.avatar_url
                            );
                            return (
                                <li
                                    key={otherId}
                                    className="border-border min-w-0 rounded-lg border"
                                    data-testid={`cloud-lookup-companions-entry-${otherId}`}
                                >
                                    <details className="group min-w-0 text-xs">
                                        <summary className="flex min-h-12 min-w-0 cursor-pointer list-none items-center gap-2 px-2 [&::-webkit-details-marker]:hidden">
                                            <button
                                                type="button"
                                                aria-label={t(
                                                    'cloudlookup.open_profile',
                                                    { name }
                                                )}
                                                data-testid={`cloud-lookup-companions-avatar-${otherId}`}
                                                onClick={(event) => {
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    openProfile(otherId);
                                                }}
                                                className="shrink-0 rounded-full"
                                            >
                                                <MobileAvatar
                                                    imageUrl={avatarUrl}
                                                    name={name}
                                                    className="size-9"
                                                />
                                            </button>
                                            <button
                                                type="button"
                                                data-testid={`cloud-lookup-companions-name-${otherId}`}
                                                onClick={(event) => {
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    openProfile(otherId);
                                                }}
                                                className="min-w-0 flex-1 truncate text-left text-sm font-medium"
                                            >
                                                {name}
                                            </button>
                                            <span className="text-muted-foreground shrink-0">
                                                {t(
                                                    'cloudlookup.companions_co_seen',
                                                    {
                                                        count:
                                                            companion.co_seen_count ||
                                                            0
                                                    }
                                                )}
                                            </span>
                                            <ChevronRightIcon
                                                className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 group-open:rotate-90"
                                                aria-hidden="true"
                                            />
                                        </summary>
                                        <dl className="flex min-w-0 flex-col gap-2 px-2 pb-2">
                                            <div className="min-w-0">
                                                <dt className="text-muted-foreground">
                                                    {t(
                                                        'cloudlookup.companions_last_seen',
                                                        {
                                                            time:
                                                                formatMobileCloudTime(
                                                                    companion.last_seen
                                                                ) || '—'
                                                        }
                                                    )}
                                                </dt>
                                                <dd>
                                                    <time
                                                        className="font-mono tabular-nums"
                                                        dateTime={
                                                            companion.last_seen ||
                                                            undefined
                                                        }
                                                        data-testid={`cloud-lookup-companions-last-seen-${otherId}`}
                                                    >
                                                        {formatMobileCloudTime(
                                                            companion.last_seen
                                                        ) || '—'}
                                                    </time>
                                                </dd>
                                            </div>
                                            <div className="min-w-0">
                                                <dt className="text-muted-foreground">
                                                    {t(
                                                        'cloudlookup.companions_first_seen',
                                                        {
                                                            time:
                                                                formatMobileCloudTime(
                                                                    companion.first_seen
                                                                ) || '—'
                                                        }
                                                    )}
                                                </dt>
                                                <dd>
                                                    <time
                                                        className="font-mono tabular-nums"
                                                        dateTime={
                                                            companion.first_seen ||
                                                            undefined
                                                        }
                                                    >
                                                        {formatMobileCloudTime(
                                                            companion.first_seen
                                                        ) || '—'}
                                                    </time>
                                                </dd>
                                            </div>
                                            <div className="min-w-0">
                                                <dt className="text-muted-foreground">
                                                    {t('cloudlookup.instance')}
                                                </dt>
                                                <dd
                                                    className="font-mono break-all"
                                                    data-testid={`cloud-lookup-companions-instance-${otherId}`}
                                                >
                                                    {companion.instance_id ||
                                                        '—'}
                                                </dd>
                                            </div>
                                        </dl>
                                    </details>
                                </li>
                            );
                        })}
                    </ol>
                )
            ) : null}

            {hasMore ? (
                <button
                    type="button"
                    onClick={() =>
                        setVisibleCount((count) => count + COMPANIONS_STEP)
                    }
                    data-testid={`cloud-lookup-companions-show-more-${userId}`}
                    className="border-border min-h-11 self-center rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('cloudlookup.show_more')}
                </button>
            ) : null}

            {initialized && isolationBlocked ? (
                <p
                    className="text-muted-foreground text-sm leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-companions-isolation-${userId}`}
                >
                    {t('cloudlookup.isolation_unavailable')}
                </p>
            ) : null}

            {companions?.errorKind ? (
                <CloudLookupSectionError
                    message={t('cloudlookup.companions_error')}
                    retryLabel={t('common.retry')}
                    onRetry={() => void loadMobileCloudCompanions(userId)}
                    retryDisabled={Boolean(companions.loading)}
                    testId={`cloud-lookup-companions-error-${userId}`}
                />
            ) : null}
        </CloudLookupSectionShell>
    );
}
