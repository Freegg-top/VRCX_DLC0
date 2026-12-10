// 云端历史区块 (移植自旧版 CloudLookupTargetCard.vue 的 history 部分):
// 曾用名 + 按世界分段的时间线 + 每段观测明细 + 游标分页加载。

import { History } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Location } from '@/components/Location';
import type {
    DLCXHistoryEntry,
    DLCXHistoryPayload,
    DLCXPreviousName
} from '@/services/dlcxApiService';
import { getDLCXApiErrorKind, getUserHistory } from '@/services/dlcxApiService';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import { formatCloudLookupTime } from '../cloudLookupTime';
import { normalizeDlcxHistory } from '../dlcxHistory';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

const PAGE_SIZE = 200;

type CloudLookupHistorySectionProps = {
    userId: string;
    available: boolean;
    /** 搜索/查询完成后递增, 触发区块重新拉取权威历史。 */
    refreshToken: number;
};

function rowKey(entry: DLCXHistoryEntry): string {
    return `${entry?.at || entry?.detected_at || ''}\0${entry?.location || ''}`;
}

function mergeRows(
    primary: DLCXHistoryEntry[],
    secondary: DLCXHistoryEntry[]
): DLCXHistoryEntry[] {
    const seen = new Set<string>();
    return primary.concat(secondary).filter((entry) => {
        const key = rowKey(entry);
        if (seen.has(key)) {
            return false;
        }
        seen.add(key);
        return true;
    });
}

function normalizeNextCursor(
    cursor: DLCXHistoryPayload['next_cursor']
): { at: string; location: string } | null {
    if (cursor?.at == null || cursor?.location == null) {
        return null;
    }
    return { at: String(cursor.at), location: String(cursor.location) };
}

function recordedAt(entry: DLCXHistoryEntry): string {
    return String(entry?.at || entry?.detected_at || '');
}

function entryLocation(entry: DLCXHistoryEntry): string {
    const world = entry?.world;
    return String(
        entry?.location ||
            entry?.instance_id ||
            entry?.world_id ||
            entry?.worldId ||
            (typeof world === 'object' ? world?.id : world) ||
            ''
    );
}

function accessRegion(entry: DLCXHistoryEntry): string {
    const raw = entry?.raw as Record<string, unknown> | null | undefined;
    return String(
        raw?.access_region ||
            raw?.region ||
            entry?.access_region ||
            entry?.region ||
            ''
    );
}

function rawValue(
    entry: DLCXHistoryEntry,
    ...keys: string[]
): string | number | boolean | string[] | null {
    const raw = entry?.raw as Record<string, unknown> | null | undefined;
    for (const source of [entry as Record<string, unknown>, raw]) {
        if (!source) {
            continue;
        }
        for (const key of keys) {
            const value = source[key];
            if (value !== null && value !== undefined && value !== '') {
                return value as string;
            }
        }
    }
    return null;
}

const DETAIL_FIELDS: Array<[string, string[]]> = [
    ['nickname', ['display_name', 'displayName', 'nickname']],
    ['statusDescription', ['statusDescription', 'status_description']],
    ['inVR', ['inVR', 'in_vr']],
    ['avatarId', ['avatarId', 'avatar_id']],
    ['iconUrl', ['iconUrl', 'icon_url']],
    ['tags', ['tags']],
    ['userId', ['userId', 'user_id', 'usr_id']]
];

function formatDetailValue(
    value: string | number | boolean | string[],
    t: (key: string) => string
): string {
    if (Array.isArray(value)) {
        return value.join(', ');
    }
    if (typeof value === 'boolean') {
        return t(
            value ? 'view.feed.cloud_lookup.yes' : 'view.feed.cloud_lookup.no'
        );
    }
    return String(value);
}

function structuredDetails(
    entry: DLCXHistoryEntry,
    t: (key: string) => string
) {
    return DETAIL_FIELDS.map(([key, aliases]) => ({
        key,
        value: rawValue(entry, ...aliases)
    }))
        .filter(
            (
                detail
            ): detail is {
                key: string;
                value: string | number | boolean | string[];
            } => detail.value !== null
        )
        .map((detail) => ({
            ...detail,
            label: t(`view.feed.cloud_lookup.detail_${detail.key}`),
            value: formatDetailValue(detail.value, t)
        }));
}

export function CloudLookupHistorySection({
    userId,
    available,
    refreshToken
}: CloudLookupHistorySectionProps) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [entries, setEntries] = useState<DLCXHistoryEntry[]>([]);
    const [historyUser, setHistoryUser] = useState<Record<
        string,
        unknown
    > | null>(null);
    const [previousNames, setPreviousNames] = useState<DLCXPreviousName[]>([]);
    const [archive, setArchive] = useState('');
    const [hasMore, setHasMore] = useState(false);
    const [nextCursor, setNextCursor] = useState<{
        at: string;
        location: string;
    } | null>(null);
    const [pageCount, setPageCount] = useState(0);
    const [initialized, setInitialized] = useState(false);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [errorKind, setErrorKind] = useState('');
    const [failedOperation, setFailedOperation] = useState('');
    const versionRef = useRef(0);
    const loadingRef = useRef(false);
    const loadingMoreRef = useRef(false);

    const segments = useMemo(() => normalizeDlcxHistory(entries), [entries]);

    const errorMessage = useMemo(() => {
        if (errorKind === 'network') {
            return t('view.feed.cloud_lookup.network_error');
        }
        if (
            ['unauthorized', 'forbidden', 'notConfigured'].includes(errorKind)
        ) {
            return t('view.feed.cloud_lookup.authorization_error');
        }
        return t('view.feed.cloud_lookup.query_error');
    }, [errorKind, t]);

    const applyPayload = useCallback(
        (
            payload: DLCXHistoryPayload,
            append = false,
            mergeLoadedPages = false
        ) => {
            const rows = payload.history ?? [];
            setEntries((current) =>
                mergeLoadedPages
                    ? mergeRows(rows, current)
                    : append
                      ? mergeRows(current, rows)
                      : rows.slice()
            );
            if (payload.user != null) {
                setHistoryUser(payload.user);
            }
            if (
                Object.prototype.hasOwnProperty.call(payload, 'previous_names')
            ) {
                setPreviousNames(
                    Array.isArray(payload.previous_names)
                        ? payload.previous_names
                        : []
                );
            }
            if (typeof payload.archive === 'string') {
                setArchive(payload.archive);
            }
            if (!mergeLoadedPages) {
                setNextCursor(normalizeNextCursor(payload.next_cursor));
                setHasMore(
                    payload.has_more === true &&
                        (normalizeNextCursor(payload.next_cursor) !== null ||
                            rows.length >= PAGE_SIZE)
                );
                setPageCount((count) => (append ? count + 1 : 1));
            }
            setInitialized(true);
            setErrorKind('');
            setFailedOperation('');
        },
        []
    );

    const loadInitial = useCallback(async () => {
        if (!available || loadingRef.current || loadingMoreRef.current) {
            return;
        }
        const version = versionRef.current;
        const mergeLoadedPages = pageCount > 1;
        loadingRef.current = true;
        setLoading(true);
        setErrorKind('');
        try {
            const payload = await getUserHistory(userId, PAGE_SIZE, 0);
            if (versionRef.current !== version) {
                return;
            }
            if (!Array.isArray(payload?.history)) {
                throw Object.assign(
                    new Error('History payload is missing its history array.'),
                    { kind: 'server' }
                );
            }
            applyPayload(payload, false, mergeLoadedPages);
        } catch (error) {
            if (versionRef.current !== version) {
                return;
            }
            setFailedOperation('initial');
            setErrorKind(
                (error as { kind?: string })?.kind ||
                    getDLCXApiErrorKind(error) ||
                    'server'
            );
        } finally {
            if (versionRef.current === version) {
                loadingRef.current = false;
                setLoading(false);
            }
        }
    }, [applyPayload, available, pageCount, userId]);

    const loadMore = useCallback(async () => {
        if (
            !available ||
            !initialized ||
            !hasMore ||
            loadingRef.current ||
            loadingMoreRef.current
        ) {
            return;
        }
        const version = versionRef.current;
        const page = nextCursor || entries.length;
        loadingMoreRef.current = true;
        setLoadingMore(true);
        setErrorKind('');
        try {
            const payload = await getUserHistory(userId, PAGE_SIZE, page);
            if (versionRef.current !== version) {
                return;
            }
            if (!Array.isArray(payload?.history)) {
                throw Object.assign(
                    new Error('History payload is missing its history array.'),
                    { kind: 'server' }
                );
            }
            applyPayload(payload, true);
        } catch (error) {
            if (versionRef.current !== version) {
                return;
            }
            setFailedOperation('more');
            setErrorKind(
                (error as { kind?: string })?.kind ||
                    getDLCXApiErrorKind(error) ||
                    'server'
            );
        } finally {
            if (versionRef.current === version) {
                loadingMoreRef.current = false;
                setLoadingMore(false);
            }
        }
    }, [
        applyPayload,
        available,
        entries.length,
        hasMore,
        initialized,
        nextCursor,
        userId
    ]);

    // 搜索/查询区块完成 → 刷新权威历史; 展开状态或已初始化时立即拉取。
    useEffect(() => {
        if (!available) {
            return;
        }
        if (expanded || initialized) {
            void loadInitial();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [refreshToken]);

    useEffect(() => {
        if (!available) {
            versionRef.current += 1;
            loadingRef.current = false;
            loadingMoreRef.current = false;
            setLoading(false);
            setLoadingMore(false);
            return;
        }
        if (expanded && !initialized && !loadingRef.current) {
            void loadInitial();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [available, expanded]);

    function toggleExpanded() {
        setExpanded((value) => !value);
        if (!expanded && available && !initialized && !loadingRef.current) {
            void loadInitial();
        }
    }

    function retry() {
        if (failedOperation === 'more' && initialized) {
            void loadMore();
        } else {
            void loadInitial();
        }
    }

    const dedupePreviousNames = useMemo(() => {
        const currentDisplayName = String(
            (historyUser?.display_name as string) ||
                (historyUser?.displayName as string) ||
                ''
        )
            .trim()
            .toLowerCase();
        const seen = new Set(currentDisplayName ? [currentDisplayName] : []);
        const names: DLCXPreviousName[] = [];
        for (const entry of previousNames) {
            const name = String(entry?.display_name || '').trim();
            const key = name.toLowerCase();
            if (!name || seen.has(key)) {
                continue;
            }
            seen.add(key);
            names.push({ ...entry, display_name: name });
        }
        return names;
    }, [historyUser, previousNames]);

    return (
        <CloudLookupSectionShell
            icon={<History aria-hidden />}
            title={t('view.feed.cloud_lookup.recent_activity')}
            expanded={expanded}
            onToggle={toggleExpanded}
            testId={`cloud-lookup-history-section-${userId}`}
            trailing={
                initialized ? (
                    <span
                        className="text-muted-foreground max-w-32 truncate font-mono text-xs whitespace-nowrap"
                        data-testid={`cloud-lookup-history-count-${userId}`}
                    >
                        {t('view.feed.cloud_lookup.history_loaded', {
                            count: entries.length
                        })}
                    </span>
                ) : null
            }
        >
            <div className="pt-1">
                {!available ? (
                    <p
                        className="text-muted-foreground mb-3 text-xs"
                        role="status"
                        data-testid={`cloud-lookup-history-unauthorized-${userId}`}
                    >
                        {t(
                            'view.feed.cloud_lookup.license_required_description'
                        )}
                    </p>
                ) : null}

                {dedupePreviousNames.length ? (
                    <section
                        className="bg-muted/30 mb-3 flex min-w-0 flex-col gap-2 rounded-md p-3"
                        aria-label={t(
                            'view.feed.cloud_lookup.previous_names_title'
                        )}
                        data-testid={`cloud-lookup-previous-names-${userId}`}
                    >
                        <h4 className="text-xs font-medium">
                            {t('view.feed.cloud_lookup.previous_names_title')}
                        </h4>
                        <p className="text-muted-foreground text-xs">
                            {t(
                                'view.feed.cloud_lookup.previous_names_description'
                            )}
                        </p>
                        <ul className="flex flex-col gap-2">
                            {dedupePreviousNames.map((name) => (
                                <li
                                    key={name.display_name}
                                    className="min-w-0 text-xs"
                                >
                                    <span className="block font-medium break-words">
                                        {name.display_name}
                                    </span>
                                    <span className="text-muted-foreground font-mono break-words">
                                        {formatCloudLookupTime(
                                            name.first_seen
                                        ) || '—'}
                                        {' – '}
                                        {formatCloudLookupTime(
                                            name.last_seen
                                        ) || '—'}
                                    </span>
                                    <span className="text-muted-foreground block">
                                        {t(
                                            'view.feed.cloud_lookup.previous_name_observations',
                                            { count: name.observations || 0 }
                                        )}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </section>
                ) : null}

                {archive === 'offline' ? (
                    <p
                        className="text-muted-foreground mb-3 text-xs"
                        role="status"
                    >
                        {t('view.feed.cloud_lookup.archive_offline')}
                    </p>
                ) : null}
                {loading && entries.length === 0 ? (
                    <p
                        className="text-muted-foreground flex items-center gap-2 text-sm"
                        role="status"
                        data-testid={`cloud-lookup-history-loading-${userId}`}
                    >
                        <Spinner className="size-4" />
                        {t('view.feed.cloud_lookup.history_loading')}
                    </p>
                ) : initialized && entries.length === 0 ? (
                    <p
                        className="text-muted-foreground text-sm"
                        data-testid={`cloud-lookup-history-empty-${userId}`}
                    >
                        {t('view.feed.cloud_lookup.history_empty')}
                    </p>
                ) : null}
                {segments.length ? (
                    <ol className="flex min-w-0 flex-col gap-2">
                        {segments.map((segment) => (
                            <li
                                key={segment.key}
                                className="flex min-w-0 flex-col gap-2 rounded-md border p-3"
                                data-testid="cloud-lookup-history-entry"
                            >
                                {entryLocation(
                                    segment.observations[0] ?? {}
                                ) ? (
                                    <Location
                                        location={entryLocation(
                                            segment.observations[0] ?? {}
                                        )}
                                        hint={segment.worldName}
                                        link={Boolean(segment.location)}
                                        className="min-w-0 text-xs"
                                    />
                                ) : (
                                    <span className="text-muted-foreground text-xs">
                                        {t(
                                            'view.feed.cloud_lookup.unknown_location'
                                        )}
                                    </span>
                                )}
                                <div className="text-xs">
                                    <span className="text-muted-foreground">
                                        {t('view.feed.cloud_lookup.recorded')}
                                    </span>
                                    <time
                                        className="ml-2 font-mono tabular-nums"
                                        dateTime={segment.at}
                                        data-testid="cloud-lookup-history-latest-recorded"
                                    >
                                        {formatCloudLookupTime(segment.at) ||
                                            '—'}
                                    </time>
                                </div>
                                <details
                                    className="min-w-0 text-xs"
                                    data-testid="cloud-lookup-segment-details"
                                >
                                    <summary className="cursor-pointer break-words">
                                        {t(
                                            'view.feed.cloud_lookup.segment_observations',
                                            {
                                                count: segment.observations
                                                    .length
                                            }
                                        )}
                                    </summary>
                                    <ol className="mt-2 flex min-w-0 flex-col gap-2">
                                        {segment.observations.map(
                                            (entry, observationIndex) => (
                                                <li
                                                    key={`${segment.key}-${observationIndex}`}
                                                    className="bg-muted/30 min-w-0 rounded-md p-2"
                                                    data-testid="cloud-lookup-history-observation"
                                                >
                                                    <dl className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                                                        <div className="min-w-0">
                                                            <dt className="text-muted-foreground">
                                                                {t(
                                                                    'view.feed.cloud_lookup.instance'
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
                                                        {accessRegion(entry) ? (
                                                            <div className="min-w-0">
                                                                <dt className="text-muted-foreground">
                                                                    {t(
                                                                        'view.feed.cloud_lookup.access_region'
                                                                    )}
                                                                </dt>
                                                                <dd className="font-mono break-all">
                                                                    {accessRegion(
                                                                        entry
                                                                    )}
                                                                </dd>
                                                            </div>
                                                        ) : null}
                                                        <div className="min-w-0">
                                                            <dt className="text-muted-foreground">
                                                                {t(
                                                                    'view.feed.cloud_lookup.recorded'
                                                                )}
                                                            </dt>
                                                            <dd>
                                                                <time
                                                                    className="font-mono tabular-nums"
                                                                    dateTime={recordedAt(
                                                                        entry
                                                                    )}
                                                                    data-testid="cloud-lookup-history-recorded"
                                                                >
                                                                    {formatCloudLookupTime(
                                                                        recordedAt(
                                                                            entry
                                                                        )
                                                                    ) || '—'}
                                                                </time>
                                                            </dd>
                                                        </div>
                                                        {(
                                                            entry.raw as Record<
                                                                string,
                                                                unknown
                                                            > | null
                                                        )?.client ? (
                                                            <div className="min-w-0">
                                                                <dt className="text-muted-foreground">
                                                                    {t(
                                                                        'view.feed.cloud_lookup.client'
                                                                    )}
                                                                </dt>
                                                                <dd className="font-mono break-all">
                                                                    {String(
                                                                        (
                                                                            entry.raw as Record<
                                                                                string,
                                                                                unknown
                                                                            >
                                                                        ).client
                                                                    )}
                                                                </dd>
                                                            </div>
                                                        ) : null}
                                                    </dl>
                                                    {structuredDetails(entry, t)
                                                        .length ? (
                                                        <details
                                                            className="mt-2 min-w-0"
                                                            data-testid="cloud-lookup-history-details"
                                                        >
                                                            <summary className="text-muted-foreground cursor-pointer">
                                                                {t(
                                                                    'view.feed.cloud_lookup.details'
                                                                )}
                                                            </summary>
                                                            <dl className="mt-2 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                                                                {structuredDetails(
                                                                    entry,
                                                                    t
                                                                ).map(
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
                                            )
                                        )}
                                    </ol>
                                </details>
                            </li>
                        ))}
                    </ol>
                ) : null}

                {errorKind ? (
                    <CloudLookupSectionError
                        message={errorMessage}
                        retryLabel={t('view.feed.cloud_lookup.retry')}
                        onRetry={retry}
                        retryDisabled={loading || loadingMore}
                        testId={`cloud-lookup-history-error-${userId}`}
                    />
                ) : null}
                {initialized && hasMore && !errorKind ? (
                    <Button
                        variant="outline"
                        size="sm"
                        className="mt-3"
                        disabled={loadingMore || loading}
                        data-testid={`cloud-lookup-load-more-${userId}`}
                        onClick={() => void loadMore()}
                    >
                        {loadingMore ? <Spinner className="size-4" /> : null}
                        {loadingMore
                            ? t('view.feed.cloud_lookup.history_loading_more')
                            : t('view.feed.cloud_lookup.load_more')}
                    </Button>
                ) : null}
            </div>
        </CloudLookupSectionShell>
    );
}
