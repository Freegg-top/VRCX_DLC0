// 实例名册区块: 按 location 查询观测名单 (getInstanceRoster)。
// 对应 dlcxApi 的 getInstanceRoster —— 旧版查询页没有对应 UI, 这里补全查询侧。

import { ClipboardList } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { openUserDialog } from '@/services/dialogService';
import {
    getDLCXApiErrorKind,
    getInstanceRoster
} from '@/services/dlcxApiService';
import type { DLCXRosterEntry } from '@/services/dlcxApiService';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';
import { Spinner } from '@/ui/shadcn/spinner';

import { formatCloudLookupTime } from '../cloudLookupTime';
import { getIsolatedUserIds } from '../dlcxIsolated';
import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

const ROSTER_LIMIT = 200;

function isValidLocation(value: string): boolean {
    const trimmed = value.trim();
    // 宽松校验: 以 wrld_ 开头且不含空白即可, 实例号/地区/邀请参数形态繁多。
    return /^wrld_[a-z0-9]+/i.test(trimmed) && !/\s/.test(trimmed);
}

export function CloudLookupRosterSection({
    available
}: {
    available: boolean;
}) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const [locationInput, setLocationInput] = useState('');
    const [entries, setEntries] = useState<DLCXRosterEntry[]>([]);
    const [initialized, setInitialized] = useState(false);
    const [loading, setLoading] = useState(false);
    const [errorKind, setErrorKind] = useState('');
    const [isolationBlocked, setIsolationBlocked] = useState(false);
    const loadingRef = useRef(false);

    useEffect(
        () => () => {
            loadingRef.current = false;
        },
        []
    );

    const queryRoster = useCallback(
        async (rawLocation: string) => {
            const location = rawLocation.trim();
            if (!available || !location || loadingRef.current) {
                return;
            }
            loadingRef.current = true;
            setLoading(true);
            setErrorKind('');
            try {
                // fail-closed: 隔离名单不可知时, 不渲染名册数据
                const isolatedIds = await getIsolatedUserIds();
                if (isolatedIds === null) {
                    setEntries([]);
                    setIsolationBlocked(true);
                    setInitialized(true);
                    return;
                }
                const payload = await getInstanceRoster(location, ROSTER_LIMIT);
                const rows = Array.isArray(payload?.results)
                    ? payload.results
                    : [];
                setIsolationBlocked(false);
                setEntries(
                    rows.filter(
                        (row) =>
                            row?.user_id &&
                            !isolatedIds.has(
                                String(row.user_id).trim().toLowerCase()
                            )
                    )
                );
                setInitialized(true);
            } catch (error) {
                setErrorKind(getDLCXApiErrorKind(error) || 'server');
            } finally {
                loadingRef.current = false;
                setLoading(false);
            }
        },
        [available]
    );

    function toggleExpanded() {
        setExpanded((value) => !value);
    }

    function submitQuery() {
        void queryRoster(locationInput);
    }

    function rosterName(entry: DLCXRosterEntry): string {
        return String(entry?.display_name || '').trim() || entry.user_id;
    }

    const inputInvalid =
        Boolean(locationInput.trim()) && !isValidLocation(locationInput);

    const errorMessage = (() => {
        if (errorKind === 'network') {
            return t('view.feed.cloud_lookup.network_error');
        }
        if (
            ['unauthorized', 'forbidden', 'notConfigured'].includes(errorKind)
        ) {
            return t('view.feed.cloud_lookup.authorization_error');
        }
        return t('view.feed.cloud_lookup.roster_error');
    })();

    return (
        <CloudLookupSectionShell
            icon={<ClipboardList aria-hidden />}
            title={t('view.feed.cloud_lookup.roster_title')}
            expanded={expanded}
            onToggle={toggleExpanded}
            testId="cloud-lookup-roster-section"
        >
            <div className="flex min-w-0 flex-col gap-2 pt-1">
                {!available ? (
                    <p
                        className="text-muted-foreground text-xs"
                        role="status"
                        data-testid="cloud-lookup-roster-unauthorized"
                    >
                        {t(
                            'view.feed.cloud_lookup.license_required_description'
                        )}
                    </p>
                ) : null}
                <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                    <Input
                        value={locationInput}
                        onChange={(event) =>
                            setLocationInput(event.target.value)
                        }
                        onKeyDown={(event) => {
                            if (
                                event.key === 'Enter' &&
                                available &&
                                locationInput.trim() &&
                                !inputInvalid
                            ) {
                                submitQuery();
                            }
                        }}
                        placeholder={t(
                            'view.feed.cloud_lookup.roster_input_placeholder'
                        )}
                        aria-label={t(
                            'view.feed.cloud_lookup.roster_input_label'
                        )}
                        className="min-w-0 flex-1 font-mono text-xs"
                        data-testid="cloud-lookup-roster-input"
                        disabled={!available}
                    />
                    <Button
                        variant="outline"
                        size="sm"
                        className="min-h-8 shrink-0"
                        disabled={
                            !available ||
                            loading ||
                            !locationInput.trim() ||
                            inputInvalid
                        }
                        data-testid="cloud-lookup-roster-query"
                        onClick={submitQuery}
                    >
                        {loading ? <Spinner className="size-4" /> : null}
                        {t('view.feed.cloud_lookup.roster_query')}
                    </Button>
                </div>
                {inputInvalid ? (
                    <p className="text-muted-foreground text-xs" role="status">
                        {t('view.feed.cloud_lookup.roster_input_invalid')}
                    </p>
                ) : null}
                {loading ? (
                    <p
                        className="text-muted-foreground flex items-center gap-2 text-sm"
                        role="status"
                        data-testid="cloud-lookup-roster-loading"
                    >
                        <Spinner className="size-4" />
                        {t('view.feed.cloud_lookup.roster_loading')}
                    </p>
                ) : initialized && !isolationBlocked ? (
                    entries.length === 0 ? (
                        <p
                            className="text-muted-foreground text-sm"
                            data-testid="cloud-lookup-roster-empty"
                        >
                            {t('view.feed.cloud_lookup.roster_empty')}
                        </p>
                    ) : (
                        <ol className="flex min-w-0 flex-col gap-2">
                            {entries.map((entry) => (
                                <li
                                    key={`${entry.user_id}-${entry.at}`}
                                    className="min-w-0 rounded-md border p-2"
                                    data-testid={`cloud-lookup-roster-entry-${entry.user_id}`}
                                >
                                    <button
                                        type="button"
                                        className="block max-w-full min-w-0 truncate text-left text-sm font-medium hover:underline"
                                        onClick={() =>
                                            openUserDialog({
                                                userId: entry.user_id,
                                                title: rosterName(entry)
                                            })
                                        }
                                    >
                                        {rosterName(entry)}
                                    </button>
                                    <dl className="mt-1 grid min-w-0 grid-cols-1 gap-1 text-xs sm:grid-cols-2">
                                        <div className="min-w-0">
                                            <dt className="text-muted-foreground">
                                                {t(
                                                    'view.feed.cloud_lookup.detail_userId'
                                                )}
                                            </dt>
                                            <dd className="font-mono break-all">
                                                {entry.user_id}
                                            </dd>
                                        </div>
                                        <div className="min-w-0">
                                            <dt className="text-muted-foreground">
                                                {t(
                                                    'view.feed.cloud_lookup.companions_last_seen',
                                                    {
                                                        time:
                                                            formatCloudLookupTime(
                                                                entry.at
                                                            ) || '—'
                                                    }
                                                )}
                                            </dt>
                                        </div>
                                    </dl>
                                </li>
                            ))}
                        </ol>
                    )
                ) : initialized && isolationBlocked ? (
                    <p
                        className="text-muted-foreground text-sm"
                        role="status"
                        data-testid="cloud-lookup-roster-isolation"
                    >
                        {t('view.feed.cloud_lookup.isolation_unavailable')}
                    </p>
                ) : null}
                {errorKind ? (
                    <CloudLookupSectionError
                        message={errorMessage}
                        retryLabel={t('view.feed.cloud_lookup.retry')}
                        onRetry={submitQuery}
                        retryDisabled={loading}
                        testId="cloud-lookup-roster-error"
                    />
                ) : null}
            </div>
        </CloudLookupSectionShell>
    );
}
