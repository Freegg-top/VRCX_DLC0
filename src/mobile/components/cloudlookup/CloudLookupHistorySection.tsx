import { HistoryIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { Spinner } from '@/ui/shadcn/spinner';

import {
    loadMobileCloudHistory,
    loadMoreMobileCloudHistory,
    retryMobileCloudHistory
} from '../../runtime/mobileCloudLookupController';
import { useMobileCloudLookupStore } from '../../state/mobileCloudLookupStore';
import {
    dedupeMobileCloudPreviousNames,
    formatMobileCloudTime,
    mobileCloudAccessRegion,
    mobileCloudEntryLocation,
    mobileCloudHistoryErrorKey,
    mobileCloudRecordedAt,
    mobileCloudStructuredDetails,
    mobileCloudWorldId,
    normalizeMobileCloudHistory
} from './cloudLookupModel';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

/** 客户端分页：每次「显示更多」多渲染一屏分段（不做无限滚动）。 */
const SEGMENT_STEP = 20;

/**
 * 云端历史区块（最近云端活动）。
 *
 * 口径照桌面 `CloudLookupHistorySection`：
 * - 展开时才拉首屏（已初始化时，搜索 / 回溯完成后的 `refreshToken` 变化会重取）；
 * - 已加载多页时重取首屏会与旧页**合并去重**（`mergeLoadedPages`）；
 * - 「加载更多」走云端游标（`before_at + before_location`），否则按已加载条数 offset；
 * - 曾用名（去重 + 排除当前显示名）、冷归档离线提示、分段明细（实例 / 接入区域 /
 *   记录时间 / 客户端 + 结构化详情）逐条保留；
 * - 失败保留已加载记录，只给一行可重试的失败提示。
 *
 * 手机端差异：分段列表按客户端分页渲染（避免一次渲染几百段）。
 */
export function CloudLookupHistorySection({
    userId,
    available
}: {
    userId: string;
    available: boolean;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const target = useMobileCloudLookupStore(
        (state) => state.targetsById[userId]
    );
    const history = target?.history;
    const refreshToken = target?.refreshToken ?? 0;
    const initialized = Boolean(history?.initialized);
    const [expanded, setExpanded] = useState(false);
    const [visibleCount, setVisibleCount] = useState(SEGMENT_STEP);

    const entries = history?.entries;
    const segments = useMemo(
        () => normalizeMobileCloudHistory(entries ?? []),
        [entries]
    );
    const previousNames = useMemo(
        () =>
            dedupeMobileCloudPreviousNames(
                history?.user ?? null,
                history?.previousNames ?? []
            ),
        [history?.previousNames, history?.user]
    );

    // 展开 / 卡密恢复 / 搜索或回溯完成（refreshToken 变化）时拉首屏。
    // 桌面口径：refreshToken 变化时只有「已展开」或「已初始化」才重取。
    useEffect(() => {
        if (!available) {
            return;
        }
        if (
            (refreshToken > 0 && (expanded || initialized)) ||
            (expanded && !initialized)
        ) {
            void loadMobileCloudHistory(userId);
        }
    }, [available, expanded, initialized, refreshToken, userId]);

    const visibleSegments = segments.slice(0, visibleCount);
    const hasMoreSegments = segments.length > visibleCount;

    return (
        <CloudLookupSectionShell
            icon={<HistoryIcon aria-hidden />}
            title={t('cloudlookup.recent_activity')}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
            testId={`cloud-lookup-history-section-${userId}`}
            trailing={
                initialized ? (
                    <span
                        className="text-muted-foreground shrink-0 text-xs whitespace-nowrap"
                        data-testid={`cloud-lookup-history-count-${userId}`}
                    >
                        {t('cloudlookup.history_loaded', {
                            count: entries?.length ?? 0
                        })}
                    </span>
                ) : null
            }
        >
            {!available ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                    data-testid={`cloud-lookup-history-unauthorized-${userId}`}
                >
                    {t('cloudlookup.license_required_description')}
                </p>
            ) : null}

            {previousNames.length ? (
                <section
                    className="bg-muted/30 flex min-w-0 flex-col gap-2 rounded-lg p-3"
                    aria-label={t('cloudlookup.previous_names_title')}
                    data-testid={`cloud-lookup-previous-names-${userId}`}
                >
                    <h4 className="text-xs font-medium">
                        {t('cloudlookup.previous_names_title')}
                    </h4>
                    <p className="text-muted-foreground text-xs leading-relaxed">
                        {t('cloudlookup.previous_names_description')}
                    </p>
                    <ul className="flex flex-col gap-2">
                        {previousNames.map((name) => (
                            <li
                                key={name.display_name}
                                className="flex min-w-0 flex-col gap-0.5 text-xs"
                            >
                                <span className="font-medium break-words">
                                    {name.display_name}
                                </span>
                                <span className="text-muted-foreground font-mono break-words">
                                    {formatMobileCloudTime(name.first_seen) ||
                                        '—'}
                                    {' – '}
                                    {formatMobileCloudTime(name.last_seen) ||
                                        '—'}
                                </span>
                                <span className="text-muted-foreground">
                                    {t(
                                        'cloudlookup.previous_name_observations',
                                        { count: name.observations || 0 }
                                    )}
                                </span>
                            </li>
                        ))}
                    </ul>
                </section>
            ) : null}

            {history?.archive === 'offline' ? (
                <p
                    className="text-muted-foreground text-xs leading-relaxed"
                    role="status"
                >
                    {t('cloudlookup.archive_offline')}
                </p>
            ) : null}

            {history?.loading && !entries?.length ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                    role="status"
                    data-testid={`cloud-lookup-history-loading-${userId}`}
                >
                    <Spinner className="size-4" />
                    {t('cloudlookup.history_loading')}
                </p>
            ) : initialized && !entries?.length ? (
                <p
                    className="text-muted-foreground text-sm"
                    data-testid={`cloud-lookup-history-empty-${userId}`}
                >
                    {t('cloudlookup.history_empty')}
                </p>
            ) : null}

            {visibleSegments.length ? (
                <ol className="flex min-w-0 flex-col gap-2">
                    {visibleSegments.map((segment) => {
                        const first = segment.observations[0] ?? {};
                        const location = mobileCloudEntryLocation(first);
                        const worldId = mobileCloudWorldId(
                            segment.worldId || location.split(':')[0]
                        );
                        return (
                            <li
                                key={segment.key}
                                className="border-border flex min-w-0 flex-col gap-2 rounded-lg border p-3"
                                data-testid="cloud-lookup-history-entry"
                            >
                                {location ? (
                                    <div className="flex min-w-0 flex-col gap-0.5">
                                        {worldId ? (
                                            <button
                                                type="button"
                                                onClick={() =>
                                                    navigate(
                                                        `/worlds/${encodeURIComponent(worldId)}`
                                                    )
                                                }
                                                className="min-w-0 truncate text-left text-sm font-medium underline-offset-2 active:underline"
                                            >
                                                {segment.worldName || worldId}
                                            </button>
                                        ) : (
                                            <span className="text-sm font-medium break-words">
                                                {segment.worldName || location}
                                            </span>
                                        )}
                                        <span className="text-muted-foreground font-mono text-xs break-all">
                                            {location}
                                        </span>
                                    </div>
                                ) : (
                                    <span className="text-muted-foreground text-xs">
                                        {t('cloudlookup.unknown_location')}
                                    </span>
                                )}
                                <div className="text-xs">
                                    <span className="text-muted-foreground">
                                        {t('cloudlookup.recorded')}
                                    </span>
                                    <time
                                        className="ml-2 font-mono tabular-nums"
                                        dateTime={segment.at}
                                        data-testid="cloud-lookup-history-latest-recorded"
                                    >
                                        {formatMobileCloudTime(segment.at) ||
                                            '—'}
                                    </time>
                                </div>
                                <details
                                    className="min-w-0 text-xs"
                                    data-testid="cloud-lookup-segment-details"
                                >
                                    <summary className="text-muted-foreground flex min-h-11 cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden">
                                        {t('cloudlookup.segment_observations', {
                                            count: segment.observations.length
                                        })}
                                    </summary>
                                    <ol className="mt-1 flex min-w-0 flex-col gap-2">
                                        {segment.observations.map(
                                            (entry, observationIndex) => {
                                                const details =
                                                    mobileCloudStructuredDetails(
                                                        entry,
                                                        t
                                                    );
                                                const client = String(
                                                    (
                                                        entry.raw as Record<
                                                            string,
                                                            unknown
                                                        > | null
                                                    )?.client ?? ''
                                                );
                                                return (
                                                    <li
                                                        key={`${segment.key}-${observationIndex}`}
                                                        className="bg-muted/30 flex min-w-0 flex-col gap-2 rounded-lg p-2"
                                                        data-testid="cloud-lookup-history-observation"
                                                    >
                                                        <dl className="flex min-w-0 flex-col gap-2">
                                                            <div className="min-w-0">
                                                                <dt className="text-muted-foreground">
                                                                    {t(
                                                                        'cloudlookup.instance'
                                                                    )}
                                                                </dt>
                                                                <dd
                                                                    className="font-mono break-all"
                                                                    data-testid="cloud-lookup-history-instance"
                                                                >
                                                                    {entry.instance_id ||
                                                                        entry.location ||
                                                                        '—'}
                                                                </dd>
                                                            </div>
                                                            {mobileCloudAccessRegion(
                                                                entry
                                                            ) ? (
                                                                <div className="min-w-0">
                                                                    <dt className="text-muted-foreground">
                                                                        {t(
                                                                            'cloudlookup.access_region'
                                                                        )}
                                                                    </dt>
                                                                    <dd className="font-mono break-all">
                                                                        {mobileCloudAccessRegion(
                                                                            entry
                                                                        )}
                                                                    </dd>
                                                                </div>
                                                            ) : null}
                                                            <div className="min-w-0">
                                                                <dt className="text-muted-foreground">
                                                                    {t(
                                                                        'cloudlookup.recorded'
                                                                    )}
                                                                </dt>
                                                                <dd>
                                                                    <time
                                                                        className="font-mono tabular-nums"
                                                                        dateTime={mobileCloudRecordedAt(
                                                                            entry
                                                                        )}
                                                                        data-testid="cloud-lookup-history-recorded"
                                                                    >
                                                                        {formatMobileCloudTime(
                                                                            mobileCloudRecordedAt(
                                                                                entry
                                                                            )
                                                                        ) ||
                                                                            '—'}
                                                                    </time>
                                                                </dd>
                                                            </div>
                                                            {client ? (
                                                                <div className="min-w-0">
                                                                    <dt className="text-muted-foreground">
                                                                        {t(
                                                                            'cloudlookup.client'
                                                                        )}
                                                                    </dt>
                                                                    <dd className="font-mono break-all">
                                                                        {client}
                                                                    </dd>
                                                                </div>
                                                            ) : null}
                                                        </dl>
                                                        {details.length ? (
                                                            <details
                                                                className="min-w-0"
                                                                data-testid="cloud-lookup-history-details"
                                                            >
                                                                <summary className="text-muted-foreground flex min-h-11 cursor-pointer list-none items-center [&::-webkit-details-marker]:hidden">
                                                                    {t(
                                                                        'cloudlookup.details'
                                                                    )}
                                                                </summary>
                                                                <dl className="mt-1 flex min-w-0 flex-col gap-2">
                                                                    {details.map(
                                                                        (
                                                                            detail
                                                                        ) => (
                                                                            <div
                                                                                key={
                                                                                    detail.key
                                                                                }
                                                                                className="min-w-0"
                                                                            >
                                                                                <dt className="text-muted-foreground">
                                                                                    {
                                                                                        detail.label
                                                                                    }
                                                                                </dt>
                                                                                <dd
                                                                                    className="break-all"
                                                                                    data-testid={`cloud-lookup-detail-${detail.key}`}
                                                                                >
                                                                                    {
                                                                                        detail.value
                                                                                    }
                                                                                </dd>
                                                                            </div>
                                                                        )
                                                                    )}
                                                                </dl>
                                                            </details>
                                                        ) : null}
                                                    </li>
                                                );
                                            }
                                        )}
                                    </ol>
                                </details>
                            </li>
                        );
                    })}
                </ol>
            ) : null}

            {hasMoreSegments ? (
                <button
                    type="button"
                    onClick={() =>
                        setVisibleCount((count) => count + SEGMENT_STEP)
                    }
                    data-testid={`cloud-lookup-show-more-${userId}`}
                    className="border-border min-h-11 self-center rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    {t('cloudlookup.show_more')}
                </button>
            ) : null}

            {history?.errorKind ? (
                <CloudLookupSectionError
                    message={t(mobileCloudHistoryErrorKey(history.errorKind))}
                    retryLabel={t('common.retry')}
                    onRetry={() => retryMobileCloudHistory(userId)}
                    retryDisabled={Boolean(
                        history.loading || history.loadingMore
                    )}
                    testId={`cloud-lookup-history-error-${userId}`}
                />
            ) : null}

            {initialized && history?.hasMore && !history.errorKind ? (
                <button
                    type="button"
                    disabled={Boolean(history.loadingMore || history.loading)}
                    onClick={() => {
                        // 云端多取一页：把客户端窗口一起放宽，新分段直接出现在屏幕上。
                        setVisibleCount((count) => count + SEGMENT_STEP);
                        void loadMoreMobileCloudHistory(userId);
                    }}
                    data-testid={`cloud-lookup-load-more-${userId}`}
                    className="border-border flex min-h-11 items-center justify-center gap-2 self-center rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {history.loadingMore ? (
                        <>
                            <Spinner className="size-4" />
                            {t('cloudlookup.history_loading_more')}
                        </>
                    ) : (
                        t('cloudlookup.load_more')
                    )}
                </button>
            ) : null}
        </CloudLookupSectionShell>
    );
}
