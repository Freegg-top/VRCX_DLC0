// 高频同行区块 (移植自旧版 CloudLookupTargetCard.vue 的 companions 部分):
// 连接列表 + 隔离名单 fail-closed 过滤 (名单不可知时不渲染同行数据)。

import { ChevronRight, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openUserDialog } from '@/services/dialogService';
import type { DLCXConnectionEntry } from '@/services/dlcxApiService';
import {
    getDLCXApiErrorKind,
    getUserConnections
} from '@/services/dlcxApiService';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Spinner } from '@/ui/shadcn/spinner';

import { formatCloudLookupTime } from '../cloudLookupTime';
import { getIsolatedUserIds } from '../dlcxIsolated';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

export function CloudLookupCompanionsSection({
    userId,
    available
}: {
    userId: string;
    available: boolean;
}) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [companions, setCompanions] = useState<DLCXConnectionEntry[]>([]);
    const [initialized, setInitialized] = useState(false);
    const [loading, setLoading] = useState(false);
    const [errorKind, setErrorKind] = useState('');
    const [isolationBlocked, setIsolationBlocked] = useState(false);
    const versionRef = useRef(0);
    const loadingRef = useRef(false);

    const loadCompanions = useCallback(async () => {
        if (!available || loadingRef.current) {
            return;
        }
        const version = versionRef.current;
        loadingRef.current = true;
        setLoading(true);
        setErrorKind('');
        try {
            // fail-closed: 隔离名单不可知 (null) 时完全不渲染同行数据
            const isolatedIds = await getIsolatedUserIds();
            if (versionRef.current !== version) {
                return;
            }
            if (isolatedIds === null) {
                setCompanions([]);
                setIsolationBlocked(true);
                setInitialized(true);
                return;
            }
            const payload = await getUserConnections(userId, 200);
            if (versionRef.current !== version) {
                return;
            }
            const rows = Array.isArray(payload?.results) ? payload.results : [];
            setIsolationBlocked(false);
            setCompanions(
                rows
                    .filter(
                        (row) =>
                            row?.other_id &&
                            !isolatedIds.has(
                                String(row.other_id).trim().toLowerCase()
                            )
                    )
                    .slice()
                    .sort(
                        (a, b) =>
                            (Number(b.co_seen_count) || 0) -
                            (Number(a.co_seen_count) || 0)
                    )
            );
            setInitialized(true);
        } catch (error) {
            if (versionRef.current !== version) {
                return;
            }
            setErrorKind(getDLCXApiErrorKind(error) || 'server');
        } finally {
            if (versionRef.current === version) {
                loadingRef.current = false;
                setLoading(false);
            }
        }
    }, [available, userId]);

    useEffect(() => {
        if (!available) {
            versionRef.current += 1;
            loadingRef.current = false;
            setLoading(false);
            return;
        }
        if (expanded && !initialized && !loadingRef.current) {
            void loadCompanions();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [available, expanded]);

    useEffect(
        () => () => {
            versionRef.current += 1;
        },
        []
    );

    function toggleExpanded() {
        setExpanded((value) => !value);
        if (!expanded && available && !initialized && !loadingRef.current) {
            void loadCompanions();
        }
    }

    function companionName(companion: DLCXConnectionEntry): string {
        return (
            String(companion?.display_name || '').trim() ||
            companion?.other_id ||
            ''
        );
    }

    function companionInitial(companion: DLCXConnectionEntry): string {
        return companionName(companion).charAt(0).toUpperCase() || '?';
    }

    function openCompanion(companion: DLCXConnectionEntry) {
        if (companion?.other_id) {
            openUserDialog({
                userId: companion.other_id,
                title: companionName(companion)
            });
        }
    }

    return (
        <CloudLookupSectionShell
            icon={<Users aria-hidden />}
            title={t('view.feed.cloud_lookup.companions_title')}
            expanded={expanded}
            onToggle={toggleExpanded}
            testId={`cloud-lookup-companions-section-${userId}`}
        >
            {!available ? (
                <p
                    className="text-muted-foreground mb-3 text-xs"
                    role="status"
                    data-testid={`cloud-lookup-companions-unauthorized-${userId}`}
                >
                    {t('view.feed.cloud_lookup.license_required_description')}
                </p>
            ) : null}
            {loading ? (
                <p
                    className="text-muted-foreground flex items-center gap-2 text-sm"
                    role="status"
                    data-testid={`cloud-lookup-companions-loading-${userId}`}
                >
                    <Spinner className="size-4" />
                    {t('view.feed.cloud_lookup.companions_loading')}
                </p>
            ) : initialized && !isolationBlocked ? (
                companions.length === 0 ? (
                    <p
                        className="text-muted-foreground text-sm"
                        data-testid={`cloud-lookup-companions-empty-${userId}`}
                    >
                        {t('view.feed.cloud_lookup.companions_empty')}
                    </p>
                ) : (
                    <ol className="flex min-w-0 flex-col gap-2">
                        {companions.map((companion) => (
                            <li
                                key={companion.other_id}
                                className="min-w-0 rounded-md border p-2"
                                data-testid={`cloud-lookup-companions-entry-${companion.other_id}`}
                            >
                                <details className="group min-w-0 text-xs">
                                    <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                                        <button
                                            type="button"
                                            className="focus-visible:ring-ring size-7 shrink-0 rounded-full outline-none focus-visible:ring-2"
                                            aria-label={t(
                                                'view.feed.cloud_lookup.open_profile',
                                                {
                                                    name: companionName(
                                                        companion
                                                    )
                                                }
                                            )}
                                            data-testid={`cloud-lookup-companions-avatar-${companion.other_id}`}
                                            onClick={(event) => {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                openCompanion(companion);
                                            }}
                                        >
                                            <Avatar className="size-full">
                                                {companion.avatar_url ? (
                                                    <AvatarImage
                                                        src={
                                                            companion.avatar_url
                                                        }
                                                        loading="lazy"
                                                    />
                                                ) : null}
                                                <AvatarFallback>
                                                    {companionInitial(
                                                        companion
                                                    )}
                                                </AvatarFallback>
                                            </Avatar>
                                        </button>
                                        <button
                                            type="button"
                                            className="min-w-0 flex-1 truncate text-left font-medium hover:underline"
                                            data-testid={`cloud-lookup-companions-name-${companion.other_id}`}
                                            onClick={(event) => {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                openCompanion(companion);
                                            }}
                                        >
                                            {companionName(companion)}
                                        </button>
                                        <span className="text-muted-foreground shrink-0">
                                            {t(
                                                'view.feed.cloud_lookup.companions_co_seen',
                                                {
                                                    count:
                                                        companion.co_seen_count ||
                                                        0
                                                }
                                            )}
                                        </span>
                                        <time
                                            className="text-muted-foreground shrink-0 font-mono tabular-nums"
                                            dateTime={
                                                companion.last_seen || undefined
                                            }
                                            data-testid={`cloud-lookup-companions-last-seen-${companion.other_id}`}
                                        >
                                            {t(
                                                'view.feed.cloud_lookup.companions_last_seen',
                                                {
                                                    time:
                                                        formatCloudLookupTime(
                                                            companion.last_seen
                                                        ) || '—'
                                                }
                                            )}
                                        </time>
                                        <ChevronRight
                                            className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 group-open:rotate-90"
                                            aria-hidden="true"
                                        />
                                    </summary>
                                    <dl className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                                        <div className="min-w-0">
                                            <dt className="text-muted-foreground">
                                                {t(
                                                    'view.feed.cloud_lookup.instance'
                                                )}
                                            </dt>
                                            <dd
                                                className="font-mono break-all"
                                                data-testid={`cloud-lookup-companions-instance-${companion.other_id}`}
                                            >
                                                {companion.instance_id || '—'}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt className="text-muted-foreground">
                                                {t(
                                                    'view.feed.cloud_lookup.companions_first_seen',
                                                    {
                                                        time:
                                                            formatCloudLookupTime(
                                                                companion.first_seen
                                                            ) || '—'
                                                    }
                                                )}
                                            </dt>
                                        </div>
                                    </dl>
                                </details>
                            </li>
                        ))}
                    </ol>
                )
            ) : null}
            {initialized && isolationBlocked ? (
                <p
                    className="text-muted-foreground text-sm"
                    role="status"
                    data-testid={`cloud-lookup-companions-isolation-${userId}`}
                >
                    {t('view.feed.cloud_lookup.isolation_unavailable')}
                </p>
            ) : null}
            {errorKind ? (
                <CloudLookupSectionError
                    message={t('view.feed.cloud_lookup.companions_error')}
                    retryLabel={t('view.feed.cloud_lookup.retry')}
                    onRetry={() => void loadCompanions()}
                    retryDisabled={loading}
                    testId={`cloud-lookup-companions-error-${userId}`}
                />
            ) : null}
        </CloudLookupSectionShell>
    );
}
