import {
    BanIcon,
    ChevronRightIcon,
    HandIcon,
    MessageSquareIcon,
    MessageSquareXIcon,
    UserRoundCheckIcon,
    Volume2Icon,
    VolumeXIcon,
    type LucideIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { formatRelativeTime } from '@/lib/dateTime';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { cn } from '@/lib/utils';
import { Spinner } from '@/ui/shadcn/spinner';

import type { RemoteModerationRow } from '../../bindings';
import {
    moderationSourceLabel,
    moderationTargetLabel,
    moderationTypeLabelKey
} from './moderationModel';

/**
 * 行高（px）。
 *
 * 固定行高是虚拟滚动的前提：图标 40 + 两行文字（昵称 / 类型·来源·时间），
 * 全部 `truncate`，不会撑破。
 */
export const MODERATION_ROW_HEIGHT = 72;

/** 类型图标与配色（与桌面 `ModerationViewParts` 同一套语义色）。 */
const MODERATION_TYPE_META: Record<
    string,
    { Icon: LucideIcon; iconClassName: string }
> = {
    block: { Icon: BanIcon, iconClassName: 'text-destructive' },
    unblock: {
        Icon: UserRoundCheckIcon,
        iconClassName: 'text-muted-foreground'
    },
    mute: { Icon: VolumeXIcon, iconClassName: 'text-amber-500' },
    unmute: { Icon: Volume2Icon, iconClassName: 'text-muted-foreground' },
    muteChat: { Icon: MessageSquareXIcon, iconClassName: 'text-amber-500' },
    unmuteChat: {
        Icon: MessageSquareIcon,
        iconClassName: 'text-muted-foreground'
    },
    interactOff: { Icon: HandIcon, iconClassName: 'text-amber-500' },
    interactOn: { Icon: HandIcon, iconClassName: 'text-muted-foreground' }
};

/**
 * 一行屏蔽 / 静音记录。
 *
 * 桌面是「时间 / 类型 / 来源 / 目标 / 操作」五列表格；手机端竖排成两行文字，
 * 整行可点（≥ 44px）打开操作面板，行内不放会误触的小按钮。
 */
export function ModerationRow({
    row,
    pending,
    onOpen
}: {
    row: RemoteModerationRow;
    pending: boolean;
    onOpen: (row: RemoteModerationRow) => void;
}) {
    const { t } = useTranslation('mobile');
    const nowMs = useMinuteNowMs();
    const meta = MODERATION_TYPE_META[row.type];
    const target =
        moderationTargetLabel(row) || t('moderation.row_unknown_target');
    const source = moderationSourceLabel(row);
    const typeLabel = t(moderationTypeLabelKey(row.type));
    const timeLabel =
        formatRelativeTime(Date.parse(row.created), {
            nowMs,
            style: 'short',
            minUnit: 'minute'
        }) || '-';

    return (
        <button
            type="button"
            onClick={() => onOpen(row)}
            aria-label={`${target} · ${typeLabel}`}
            className="mobile-pressable border-border flex h-full w-full items-center gap-3 border-b px-3 text-left"
        >
            <span className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-full">
                {meta ? (
                    <meta.Icon
                        aria-hidden="true"
                        className={cn('size-5', meta.iconClassName)}
                    />
                ) : null}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-base">{target}</span>
                <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                    <span className="shrink-0">{typeLabel}</span>
                    {source ? (
                        <>
                            <span aria-hidden="true">·</span>
                            <span className="min-w-0 truncate">{source}</span>
                        </>
                    ) : null}
                    <span aria-hidden="true">·</span>
                    <time
                        className="shrink-0 tabular-nums"
                        dateTime={row.created}
                    >
                        {timeLabel}
                    </time>
                </span>
            </span>
            {pending ? (
                <Spinner className="size-5 shrink-0" />
            ) : (
                <ChevronRightIcon
                    aria-hidden="true"
                    className="text-muted-foreground size-5 shrink-0"
                />
            )}
        </button>
    );
}
