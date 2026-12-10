// 「数据上报」卡片里的实时状态区 (只读展示):
// 两条通道 (公开房间名单 / 匿名发现世界) 各自的状态点 + 状态文案, 有成功记录时补一行
// 「上次成功上报 + 相对时间」。
//
// 状态全部来自 dlcxIngestStore (由 services/dlcxIngest 写入), 这里只订阅 store:
// 不发任何请求、不轮询 store, 也不提供手动上报入口 —— 口径与旧版一致 (只有开关 + 自动上报)。

import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { formatDateFilter, formatRelativeTime } from '@/lib/dateTime';
import { useNowMs } from '@/lib/useNowMs';
import { cn } from '@/lib/utils';
import { MINUTE_MS } from '@/shared/constants/time';
import {
    useDLCXIngestStore,
    type DLCXIngestChannel,
    type DLCXIngestChannelState,
    type DLCXIngestStatus
} from '@/state/dlcxIngestStore';

const STATUS_BASE_KEY = 'view.settings.dlcx.data_reporting.status';

/** store 状态值 → i18n key 后缀 (notConfigured 用蛇形, 其余同名)。 */
const STATUS_LABEL_SUFFIX: Record<DLCXIngestStatus, string> = {
    off: 'off',
    notConfigured: 'not_configured',
    idle: 'idle',
    sending: 'sending',
    ok: 'ok',
    retrying: 'retrying',
    deferred: 'deferred',
    rejected: 'rejected'
};

/**
 * 状态点配色, 沿用底栏 DLCX 指示 (dlcxStatus.ts) 的约定:
 * 成功绿 / 在飞与等待重试橙 / 永久停止红 / 其余中性灰。
 */
const STATUS_DOT_CLASS: Record<DLCXIngestStatus, string> = {
    off: 'bg-muted-foreground/40',
    notConfigured: 'bg-muted-foreground/40',
    idle: 'bg-muted-foreground/40',
    sending: 'bg-[var(--status-askme)]',
    ok: 'bg-[var(--status-online)]',
    retrying: 'bg-[var(--status-askme)]',
    deferred: 'bg-[var(--status-askme)]',
    rejected: 'bg-destructive'
};

/** 通道名复用两个开关的标题文案, 不额外新增 i18n key。 */
const CHANNEL_LABEL_KEY: Record<DLCXIngestChannel, string> = {
    ingest: 'view.settings.dlcx.data_reporting.ingest.enable',
    discovery: 'view.settings.dlcx.data_reporting.discovery.enable'
};

const CHANNELS: readonly DLCXIngestChannel[] = ['ingest', 'discovery'];

function DlcxIngestChannelStatus({
    channel,
    state,
    nowMs
}: {
    channel: DLCXIngestChannel;
    state: DLCXIngestChannelState;
    nowMs: number;
}) {
    const { t } = useTranslation();
    const { status, lastSuccessAt } = state;
    const absoluteTime = lastSuccessAt
        ? formatDateFilter(lastSuccessAt, 'long')
        : '';
    const relativeTime = lastSuccessAt
        ? formatRelativeTime(lastSuccessAt, { nowMs, minUnit: 'minute' })
        : '';

    return (
        <div
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"
            data-channel={channel}
            data-status={status}
        >
            <span className="flex min-w-0 items-center gap-1.5">
                <span
                    aria-hidden="true"
                    className={cn(
                        'size-2 shrink-0 rounded-full',
                        STATUS_DOT_CLASS[status]
                    )}
                />
                <span className="text-muted-foreground truncate">
                    {t(CHANNEL_LABEL_KEY[channel])}
                </span>
            </span>
            <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-0.5">
                <span
                    className={cn(status === 'rejected' && 'text-destructive')}
                >
                    {t(`${STATUS_BASE_KEY}.${STATUS_LABEL_SUFFIX[status]}`)}
                </span>
                {lastSuccessAt && relativeTime ? (
                    <span
                        className="text-muted-foreground"
                        title={
                            absoluteTime && absoluteTime !== '-'
                                ? absoluteTime
                                : undefined
                        }
                    >
                        {t(`${STATUS_BASE_KEY}.last_success`)} {relativeTime}
                    </span>
                ) : null}
            </span>
        </div>
    );
}

export function DlcxIngestStatus() {
    const { t } = useTranslation();
    const channels = useDLCXIngestStore(
        useShallow((state) => ({
            ingest: state.ingest,
            discovery: state.discovery
        }))
    );
    // 相对时间只在有成功记录时才需要跟着时钟走; 没有成功记录就完全不挂定时器。
    const nowMs = useNowMs({
        active: Boolean(
            channels.ingest.lastSuccessAt || channels.discovery.lastSuccessAt
        ),
        intervalMs: MINUTE_MS
    });

    return (
        <div
            className="flex flex-col gap-2 py-3"
            data-testid="dlcx-ingest-status"
        >
            <span className="text-muted-foreground text-xs font-medium">
                {t(`${STATUS_BASE_KEY}.label`)}
            </span>
            <div className="flex flex-col gap-1.5" aria-live="polite">
                {CHANNELS.map((channel) => (
                    <DlcxIngestChannelStatus
                        key={channel}
                        channel={channel}
                        state={channels[channel]}
                        nowMs={nowMs}
                    />
                ))}
            </div>
        </div>
    );
}
