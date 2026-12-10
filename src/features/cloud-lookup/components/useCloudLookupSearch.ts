// 云端轻量搜索 (回溯) 的状态机, 移植自旧版 CloudLookupTargetCard.vue 的
// startSearch/pollSearch/handleStatus 逻辑:
// 额度检查 → 确认弹窗 → createSearch → 轮询 getSearchStatus → 终态回调。

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    createSearch,
    getDLCXApiErrorData,
    getDLCXApiErrorKind,
    getDLCXApiErrorStatus,
    getLicenseInfo,
    getSearchStatus
} from '@/services/dlcxApiService';
import { toast } from '@/services/toastService';
import { useModalStore } from '@/state/modalStore';

const POLL_INTERVAL_MS = 2000;
const POLL_RETRY_BASE_MS = 1000;
const MAX_POLL_RETRIES = 3;

export type CloudLookupSearchState =
    | 'idle'
    | 'pending'
    | 'partial'
    | 'done'
    | 'error'
    | 'cancelled';

type CreateSearchErrorKind = 'createQuota' | 'createBusy' | 'createFailed';

function mapCreateSearchError(error: unknown): CreateSearchErrorKind {
    const data = getDLCXApiErrorData(error);
    const code = String(
        (data as Record<string, unknown> | null)?.code ||
            (data as Record<string, unknown> | null)?.error ||
            (data as Record<string, unknown> | null)?.detail ||
            ''
    ).toLowerCase();
    if (
        getDLCXApiErrorStatus(error) === 409 ||
        code.includes('busy') ||
        code.includes('in_progress')
    ) {
        return 'createBusy';
    }
    if (
        getDLCXApiErrorStatus(error) === 429 ||
        code.includes('quota') ||
        code.includes('limit') ||
        code.includes('remaining')
    ) {
        return 'createQuota';
    }
    return 'createFailed';
}

function isRetryableSearchError(error: unknown): boolean {
    return (
        getDLCXApiErrorKind(error) === 'network' ||
        getDLCXApiErrorStatus(error) >= 500
    );
}

export function useCloudLookupSearch({
    userId,
    displayName,
    available,
    onCompleted
}: {
    userId: string;
    displayName: string;
    available: boolean;
    /** 搜索进入 partial/done 终态时回调 (触发历史区块刷新)。 */
    onCompleted: () => void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [queryState, setQueryState] =
        useState<CloudLookupSearchState>('idle');
    const [searchErrorKind, setSearchErrorKind] = useState('');
    const [quotaLoading, setQuotaLoading] = useState(false);
    const [canResume, setCanResume] = useState(false);
    // searchId 需要参与渲染 (canContinue), 所以 state + ref 双份: state 驱动 UI,
    // ref 供轮询回调读取最新值。
    const [searchId, setSearchId] = useState('');
    const searchIdRef = useRef('');
    const versionRef = useRef(0);
    const pollTimerRef = useRef<number | null>(null);
    const pollRetryAttemptRef = useRef(0);
    const pollInFlightRef = useRef(false);
    const onCompletedRef = useRef(onCompleted);

    // latest-ref 只允许在 effect 里回写, 满足 React Compiler 的 lint 约束。
    useEffect(() => {
        onCompletedRef.current = onCompleted;
    }, [onCompleted]);

    // 轮询函数体经由 ref 调度, 避免回调自引用。
    const pollFnRef = useRef<(version: number) => void>(() => {});

    function clearPollTimer() {
        if (pollTimerRef.current !== null) {
            window.clearTimeout(pollTimerRef.current);
            pollTimerRef.current = null;
        }
    }

    function schedulePoll(version: number, delay = POLL_INTERVAL_MS) {
        clearPollTimer();
        pollTimerRef.current = window.setTimeout(() => {
            pollTimerRef.current = null;
            pollFnRef.current(version);
        }, delay);
    }

    useEffect(() => {
        pollFnRef.current = (version: number) => {
            void (async () => {
                if (
                    versionRef.current !== version ||
                    !searchIdRef.current ||
                    pollInFlightRef.current
                ) {
                    return;
                }
                pollInFlightRef.current = true;
                try {
                    const payload = await getSearchStatus(searchIdRef.current);
                    if (versionRef.current !== version) {
                        return;
                    }
                    pollRetryAttemptRef.current = 0;
                    const rawStatus = String(payload?.status || '');
                    if (rawStatus === 'partial') {
                        setQueryState('partial');
                        schedulePoll(version);
                        onCompletedRef.current();
                        return;
                    }
                    if (rawStatus === 'done') {
                        setCanResume(false);
                        setQueryState('done');
                        clearPollTimer();
                        onCompletedRef.current();
                        return;
                    }
                    if (rawStatus === 'error') {
                        setCanResume(false);
                        setQueryState('error');
                        setSearchErrorKind('searchFailed');
                        clearPollTimer();
                        return;
                    }
                    if (rawStatus === 'pending' || rawStatus === 'running') {
                        setQueryState('pending');
                        schedulePoll(version);
                        return;
                    }
                    setCanResume(false);
                    setQueryState('error');
                    setSearchErrorKind('unknownStatus');
                    clearPollTimer();
                } catch (error) {
                    if (versionRef.current !== version) {
                        return;
                    }
                    if (
                        pollRetryAttemptRef.current < MAX_POLL_RETRIES &&
                        isRetryableSearchError(error)
                    ) {
                        pollRetryAttemptRef.current += 1;
                        setQueryState('pending');
                        schedulePoll(
                            version,
                            POLL_RETRY_BASE_MS *
                                2 ** (pollRetryAttemptRef.current - 1)
                        );
                        return;
                    }
                    clearPollTimer();
                    setQueryState('error');
                    setSearchErrorKind('pollFailed');
                } finally {
                    pollInFlightRef.current = false;
                }
            })();
        };
    });

    useEffect(
        () => () => {
            versionRef.current += 1;
            clearPollTimer();
        },
        []
    );

    useEffect(() => {
        if (available) {
            return;
        }
        versionRef.current += 1;
        clearPollTimer();
        setQuotaLoading(false);
        setCanResume(false);
        setQueryState('idle');
        setSearchErrorKind('');
    }, [available]);

    const isRunning = queryState === 'pending' || queryState === 'partial';
    const canContinue =
        Boolean(searchId) && canResume && queryState === 'error';

    const searchErrorMessage = (() => {
        if (searchErrorKind === 'noQuota') {
            return t('view.feed.cloud_lookup.no_quota');
        }
        if (searchErrorKind === 'quotaUnavailable') {
            return t('view.feed.cloud_lookup.quota_unavailable');
        }
        if (searchErrorKind === 'createQuota') {
            return t('view.feed.cloud_lookup.backfill_quota');
        }
        if (searchErrorKind === 'createBusy') {
            return t('view.feed.cloud_lookup.backfill_busy');
        }
        if (searchErrorKind === 'createFailed') {
            return t('view.feed.cloud_lookup.backfill_failed');
        }
        if (searchErrorKind === 'searchFailed') {
            return t('view.feed.cloud_lookup.search_failed');
        }
        if (searchErrorKind === 'pollFailed') {
            return t('view.feed.cloud_lookup.poll_failed');
        }
        if (searchErrorKind === 'unknownStatus') {
            return t('view.feed.cloud_lookup.search_unknown_status');
        }
        if (searchErrorKind === 'network') {
            return t('view.feed.cloud_lookup.network_error');
        }
        if (
            ['unauthorized', 'forbidden', 'notConfigured'].includes(
                searchErrorKind
            )
        ) {
            return t('view.feed.cloud_lookup.authorization_error');
        }
        return t('view.feed.cloud_lookup.query_error');
    })();

    function resumeActiveSearch() {
        if (!available || !searchIdRef.current || !canResume) {
            return;
        }
        const version = ++versionRef.current;
        clearPollTimer();
        setSearchErrorKind('');
        pollRetryAttemptRef.current = 0;
        pollInFlightRef.current = false;
        setQueryState('pending');
        pollFnRef.current(version);
    }

    async function startSearch() {
        if (!available || quotaLoading || isRunning) {
            return;
        }
        const version = ++versionRef.current;
        clearPollTimer();
        searchIdRef.current = '';
        setSearchId('');
        setCanResume(false);
        pollRetryAttemptRef.current = 0;
        setSearchErrorKind('');
        setQuotaLoading(true);
        try {
            const license = await getLicenseInfo();
            if (versionRef.current !== version) {
                return;
            }
            const remaining = license?.search_remaining as
                | number
                | string
                | null
                | undefined;
            if (
                remaining === null ||
                remaining === undefined ||
                remaining === '' ||
                !Number.isFinite(Number(remaining))
            ) {
                setSearchErrorKind('quotaUnavailable');
                return;
            }
            if (Number(remaining) <= 0) {
                setSearchErrorKind('noQuota');
                return;
            }
            const { ok, reason } = await confirm({
                title: t('view.feed.cloud_lookup.backfill_confirm_title'),
                description: t(
                    'view.feed.cloud_lookup.backfill_confirm_description',
                    { name: displayName, count: Number(remaining) }
                )
            });
            if (reason === 'replaced') {
                toast.add({
                    type: 'info',
                    title: t('view.feed.cloud_lookup.confirm_replaced')
                });
                return;
            }
            if (!ok || versionRef.current !== version) {
                return;
            }
            setCanResume(true);
            let payload: { search_id?: string } | null = null;
            try {
                payload = (await createSearch(userId)) as {
                    search_id?: string;
                };
            } catch (error) {
                if (versionRef.current !== version) {
                    setCanResume(false);
                    return;
                }
                setQueryState('error');
                setSearchErrorKind(mapCreateSearchError(error));
                return;
            }
            if (!payload?.search_id) {
                setCanResume(false);
                setQueryState('error');
                setSearchErrorKind('createFailed');
                return;
            }
            searchIdRef.current = String(payload.search_id);
            setSearchId(searchIdRef.current);
            setQueryState('pending');
            schedulePoll(version);
        } catch {
            if (versionRef.current !== version) {
                return;
            }
            clearPollTimer();
            setQueryState('error');
            setSearchErrorKind('quotaUnavailable');
        } finally {
            if (versionRef.current === version) {
                setQuotaLoading(false);
            }
        }
    }

    function cancelSearch() {
        versionRef.current += 1;
        clearPollTimer();
        setQuotaLoading(false);
        setCanResume(false);
        setQueryState('cancelled');
    }

    return {
        queryState,
        isRunning,
        canContinue,
        quotaLoading,
        searchErrorKind,
        searchErrorMessage,
        startSearch: () => void startSearch(),
        cancelSearch,
        continueSearch: resumeActiveSearch
    };
}
