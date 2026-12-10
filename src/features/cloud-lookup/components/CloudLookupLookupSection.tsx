// 全量回溯工单区块 (查询区块): 对应 dlcxApi 的 triggerLookup + getLookupStatus。
// 旧版 UI 没有这块的可视化 (只有 API), 这里补上: 提交工单 → 轮询进度 → 完成后通知历史区块刷新。

import { Cloud } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    getDLCXApiErrorData,
    getDLCXApiErrorKind,
    getDLCXApiErrorStatus,
    getLookupStatus,
    triggerLookup
} from '@/services/dlcxApiService';
import { useModalStore } from '@/state/modalStore';
import { Button } from '@/ui/shadcn/button';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    CloudLookupSectionError,
    CloudLookupSectionShell
} from './CloudLookupSectionShell';

const POLL_INTERVAL_MS = 3000;
const MAX_POLL_RETRIES = 3;
const POLL_RETRY_BASE_MS = 1500;

type LookupState = 'idle' | 'running' | 'done' | 'error' | 'cancelled';

type LookupStatusPayload = {
    status?: string;
    progress?: Record<string, unknown> | null;
    result?: Record<string, unknown> | null;
};

function isRetryableLookupError(error: unknown): boolean {
    return (
        getDLCXApiErrorKind(error) === 'network' ||
        getDLCXApiErrorStatus(error) >= 500
    );
}

export function CloudLookupLookupSection({
    userId,
    displayName,
    available,
    onCompleted
}: {
    userId: string;
    displayName: string;
    available: boolean;
    onCompleted: () => void;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [expanded, setExpanded] = useState(false);
    const [state, setState] = useState<LookupState>('idle');
    const [errorKind, setErrorKind] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [statusLabel, setStatusLabel] = useState('');
    const versionRef = useRef(0);
    const pollTimerRef = useRef<number | null>(null);
    const pollRetryAttemptRef = useRef(0);
    const pollInFlightRef = useRef(false);
    const onCompletedRef = useRef(onCompleted);

    // latest-ref 只在 effect 里回写 (React Compiler lint 约束)。
    useEffect(() => {
        onCompletedRef.current = onCompleted;
    }, [onCompleted]);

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

    function applyStatusPayload(payload: LookupStatusPayload): boolean {
        // 返回 true 表示已进入终态, 调用方应停止轮询。
        const rawStatus = String(payload?.status || '')
            .trim()
            .toLowerCase();
        const progress = payload?.progress;
        if (progress && typeof progress === 'object') {
            const scanned = progress.scanned;
            const total = progress.total;
            if (
                total !== undefined &&
                total !== null &&
                scanned !== undefined &&
                scanned !== null
            ) {
                setStatusLabel(
                    t('view.feed.cloud_lookup.lookup_progress', {
                        scanned: Number(scanned) || 0,
                        total: Number(total) || 0
                    })
                );
            }
        }
        if (rawStatus === 'done') {
            setState('done');
            setStatusLabel('');
            onCompletedRef.current();
            return true;
        }
        if (rawStatus === 'error') {
            setState('error');
            setErrorKind('lookupFailed');
            return true;
        }
        if (
            rawStatus === 'pending' ||
            rawStatus === 'running' ||
            rawStatus === 'partial' ||
            rawStatus === ''
        ) {
            setState('running');
            return false;
        }
        setState('error');
        setErrorKind('lookupUnknownStatus');
        return true;
    }

    useEffect(() => {
        pollFnRef.current = (version: number) => {
            void (async () => {
                if (versionRef.current !== version || pollInFlightRef.current) {
                    return;
                }
                pollInFlightRef.current = true;
                try {
                    const payload = (await getLookupStatus(
                        userId
                    )) as LookupStatusPayload;
                    if (versionRef.current !== version) {
                        return;
                    }
                    pollRetryAttemptRef.current = 0;
                    const finished = applyStatusPayload(payload || {});
                    if (!finished) {
                        schedulePoll(version);
                    }
                } catch (error) {
                    if (versionRef.current !== version) {
                        return;
                    }
                    if (
                        pollRetryAttemptRef.current < MAX_POLL_RETRIES &&
                        isRetryableLookupError(error)
                    ) {
                        pollRetryAttemptRef.current += 1;
                        schedulePoll(
                            version,
                            POLL_RETRY_BASE_MS *
                                2 ** (pollRetryAttemptRef.current - 1)
                        );
                        return;
                    }
                    setState('error');
                    setErrorKind('pollFailed');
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
        setSubmitting(false);
        setState('idle');
        setErrorKind('');
    }, [available]);

    function toggleExpanded() {
        setExpanded((value) => !value);
    }

    async function submitLookup() {
        if (!available || submitting || state === 'running') {
            return;
        }
        const version = ++versionRef.current;
        clearPollTimer();
        setErrorKind('');
        setStatusLabel('');
        setSubmitting(true);
        try {
            const { ok, reason } = await confirm({
                title: t('view.feed.cloud_lookup.lookup_confirm_title'),
                description: t(
                    'view.feed.cloud_lookup.lookup_confirm_description',
                    { name: displayName }
                )
            });
            if (reason === 'replaced') {
                return;
            }
            if (!ok || versionRef.current !== version) {
                return;
            }
            try {
                await triggerLookup(userId);
            } catch (error) {
                if (versionRef.current !== version) {
                    return;
                }
                setState('error');
                const data = getDLCXApiErrorData(error);
                const code = String(
                    (data as Record<string, unknown> | null)?.code || ''
                ).toLowerCase();
                if (
                    getDLCXApiErrorStatus(error) === 409 ||
                    code.includes('busy')
                ) {
                    setErrorKind('lookupBusy');
                } else if (
                    getDLCXApiErrorKind(error) === 'unauthorized' ||
                    getDLCXApiErrorKind(error) === 'forbidden'
                ) {
                    setErrorKind('authorization');
                } else if (getDLCXApiErrorKind(error) === 'network') {
                    setErrorKind('network');
                } else {
                    setErrorKind('lookupFailed');
                }
                return;
            }
            if (versionRef.current !== version) {
                return;
            }
            setState('running');
            schedulePoll(version);
        } finally {
            if (versionRef.current === version) {
                setSubmitting(false);
            }
        }
    }

    function cancelLookup() {
        versionRef.current += 1;
        clearPollTimer();
        setState('cancelled');
    }

    const errorMessage = (() => {
        if (errorKind === 'lookupBusy') {
            return t('view.feed.cloud_lookup.lookup_busy');
        }
        if (errorKind === 'network') {
            return t('view.feed.cloud_lookup.network_error');
        }
        if (errorKind === 'authorization') {
            return t('view.feed.cloud_lookup.authorization_error');
        }
        if (errorKind === 'pollFailed') {
            return t('view.feed.cloud_lookup.poll_failed');
        }
        if (errorKind === 'lookupUnknownStatus') {
            return t('view.feed.cloud_lookup.lookup_unknown_status');
        }
        return t('view.feed.cloud_lookup.lookup_failed');
    })();

    return (
        <CloudLookupSectionShell
            icon={<Cloud aria-hidden />}
            title={t('view.feed.cloud_lookup.lookup_title')}
            expanded={expanded}
            onToggle={toggleExpanded}
            testId={`cloud-lookup-lookup-section-${userId}`}
        >
            <div className="pt-1">
                {!available ? (
                    <p
                        className="text-muted-foreground mb-3 text-xs"
                        role="status"
                        data-testid={`cloud-lookup-lookup-unauthorized-${userId}`}
                    >
                        {t(
                            'view.feed.cloud_lookup.license_required_description'
                        )}
                    </p>
                ) : null}
                {state === 'running' ? (
                    <p
                        className="text-muted-foreground flex min-h-6 flex-wrap items-center gap-2 text-xs"
                        role="status"
                        data-testid={`cloud-lookup-lookup-progress-${userId}`}
                    >
                        <Spinner className="size-3.5" />
                        {statusLabel ||
                            t('view.feed.cloud_lookup.lookup_running')}
                        <button
                            type="button"
                            className="underline"
                            onClick={cancelLookup}
                        >
                            {t('view.feed.cloud_lookup.cancel')}
                        </button>
                    </p>
                ) : null}
                {state === 'done' ? (
                    <p
                        className="text-muted-foreground text-xs"
                        role="status"
                        data-testid={`cloud-lookup-lookup-done-${userId}`}
                    >
                        {t('view.feed.cloud_lookup.lookup_done')}
                    </p>
                ) : null}
                {state === 'cancelled' ? (
                    <p
                        className="text-muted-foreground text-xs"
                        role="status"
                        data-testid={`cloud-lookup-lookup-cancelled-${userId}`}
                    >
                        {t('view.feed.cloud_lookup.search_cancelled')}
                    </p>
                ) : null}
                <Button
                    variant="outline"
                    size="sm"
                    className="mt-2 min-h-6"
                    disabled={!available || submitting || state === 'running'}
                    data-testid={`cloud-lookup-lookup-submit-${userId}`}
                    onClick={() => void submitLookup()}
                >
                    {submitting ? <Spinner className="size-4" /> : null}
                    {t('view.feed.cloud_lookup.lookup_submit')}
                </Button>
                {errorKind ? (
                    <CloudLookupSectionError
                        message={errorMessage}
                        retryLabel={t('view.feed.cloud_lookup.retry')}
                        onRetry={() => void submitLookup()}
                        retryDisabled={submitting}
                        testId={`cloud-lookup-lookup-error-${userId}`}
                    />
                ) : null}
            </div>
        </CloudLookupSectionShell>
    );
}
