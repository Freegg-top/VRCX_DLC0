import {
    CalendarClockIcon,
    ClockIcon,
    HeartIcon,
    UsersIcon
} from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { formatDateFilter, formatDateTime } from '@/lib/dateTime';
import { cn } from '@/lib/utils';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    exploreEventStatus,
    getExploreEventGroupId,
    getExploreEventId,
    groupExploreEventsByStart,
    isCancelledExploreEvent,
    isFollowedExploreEvent,
    type MobileExploreEventRecord
} from './exploreInstancesModel';

const DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit'
};
const TIME_OPTIONS: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit'
};

/** 活动时间区间（桌面 `groupEventFormat.formatEventRange` 同口径）。 */
function formatEventRange(
    event: MobileExploreEventRecord,
    { withDate = false }: { withDate?: boolean } = {}
): string {
    const startsAt = String(event.startsAt ?? '');
    if (!startsAt) {
        return '';
    }
    const start = formatDateTime(
        startsAt,
        withDate ? DATE_TIME_OPTIONS : TIME_OPTIONS,
        { fallback: '' }
    );
    const endsAt = String(event.endsAt ?? '');
    if (!endsAt) {
        return start;
    }
    const sameDay =
        new Date(startsAt).toDateString() === new Date(endsAt).toDateString();
    const end = formatDateTime(
        endsAt,
        sameDay ? TIME_OPTIONS : DATE_TIME_OPTIONS,
        { fallback: '' }
    );
    return end ? `${start} - ${end}` : start;
}

/**
 * 活动货架的内容（桌面 `components/ExploreEvents` 的移动端版本）。
 *
 * 逐条保留：按 `startsAt` 归组、组标题「星期 + 时间」、组按开始时间升序；
 * 活动卡点进群组；关注 / 取消关注后把返回的活动回写给父级（桌面 `update-event`）。
 *
 * 桌面 `GroupEventRow` 上「复制 / 导出 / 下载 ics」菜单是桌面专属（剪贴板 / 文件导出），
 * 手机端不带；活动状态、感兴趣人数、取消标记照旧展示。
 */
export function ExploreEvents({
    events,
    busyEventIds,
    onToggleFollow,
    onOpenGroup
}: {
    events: readonly MobileExploreEventRecord[];
    busyEventIds: readonly string[];
    onToggleFollow(event: MobileExploreEventRecord): void;
    onOpenGroup(groupId: string): void;
}) {
    const timeGroups = useMemo(
        () => groupExploreEventsByStart(events),
        [events]
    );
    // 「现在」只在事件列表变化时取一次。渲染期读时钟不纯（lint 的 purity 规则会拦），
    // 交给 layout effect：它在浏览器绘制前生效，所以不会闪一帧错误的状态角标。
    const [nowMs, setNowMs] = useState(0);
    useLayoutEffect(() => {
        setNowMs(Date.now());
    }, [events]);

    return (
        <div className="flex flex-col gap-4">
            {timeGroups.map((group) => (
                <section key={group.key} className="flex flex-col gap-2">
                    <h3 className="flex items-center gap-2 text-sm font-semibold">
                        <ClockIcon className="text-muted-foreground size-4 shrink-0" />
                        {`${formatDateTime(group.startsAt, {
                            weekday: 'short'
                        })} ${formatDateFilter(group.startsAt, 'time')}`}
                    </h3>
                    <div className="flex flex-col gap-2">
                        {group.events.map((event) => (
                            <ExploreEventCard
                                key={getExploreEventId(event) || group.key}
                                event={event}
                                nowMs={nowMs}
                                busy={busyEventIds.includes(
                                    getExploreEventId(event)
                                )}
                                onToggleFollow={() => onToggleFollow(event)}
                                onOpenGroup={onOpenGroup}
                            />
                        ))}
                    </div>
                </section>
            ))}
        </div>
    );
}

function ExploreEventCard({
    event,
    nowMs,
    busy,
    onToggleFollow,
    onOpenGroup
}: {
    event: MobileExploreEventRecord;
    nowMs: number;
    busy: boolean;
    onToggleFollow(): void;
    onOpenGroup(groupId: string): void;
}) {
    const { t } = useTranslation('mobile');
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const groupId = getExploreEventGroupId(event);
    const groupName =
        String(event.ownerName ?? '').trim() ||
        String(event.group?.name ?? '').trim() ||
        groupId ||
        t('explore.event.unknown_group');
    const title =
        String(event.title ?? '').trim() || t('explore.event.untitled');
    const status = exploreEventStatus(event, nowMs);
    const following = isFollowedExploreEvent(event);
    const interested = Number(event.interestedUserCount ?? 0);
    const range = formatEventRange(event);
    const imageUrl = convertFileUrlToImageUrl(
        String(event.imageUrl ?? '') ||
            String(event.thumbnailImageUrl ?? '') ||
            String(event.group?.bannerUrl ?? '') ||
            String(event.group?.iconUrl ?? ''),
        256,
        endpoint || null
    );

    return (
        <article className="border-border bg-card flex min-w-0 flex-col overflow-hidden rounded-xl border">
            <button
                type="button"
                aria-label={t('explore.event.open_group')}
                disabled={!groupId}
                onClick={() => groupId && onOpenGroup(groupId)}
                className="mobile-pressable flex min-w-0 gap-3 p-3 text-left disabled:cursor-default"
            >
                <EventImage url={imageUrl} name={title} />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate text-sm font-medium">
                            {title}
                        </span>
                        {status ? (
                            <span
                                className={cn(
                                    'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none',
                                    status === 'live'
                                        ? 'bg-primary text-primary-foreground'
                                        : 'border-border text-muted-foreground border'
                                )}
                            >
                                {t(`explore.event.status_${status}`)}
                            </span>
                        ) : null}
                        {isCancelledExploreEvent(event) ? (
                            <span className="border-border text-muted-foreground shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                                {t('explore.event.cancelled')}
                            </span>
                        ) : null}
                    </span>
                    <span className="text-muted-foreground truncate text-xs">
                        {groupName}
                    </span>
                    <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                        {range ? (
                            <span className="flex items-center gap-1">
                                <CalendarClockIcon className="size-3.5 shrink-0" />
                                {range}
                            </span>
                        ) : null}
                        {Number.isFinite(interested) && interested > 0 ? (
                            <span className="flex items-center gap-1">
                                <UsersIcon className="size-3.5 shrink-0" />
                                {t('explore.event.interested', {
                                    count: interested
                                })}
                            </span>
                        ) : null}
                    </span>
                </span>
            </button>

            <div className="border-border flex shrink-0 items-center justify-end border-t px-2">
                <button
                    type="button"
                    aria-pressed={following}
                    aria-label={
                        following
                            ? t('explore.event.unfollow')
                            : t('explore.event.follow')
                    }
                    disabled={busy}
                    onClick={onToggleFollow}
                    className={cn(
                        'mobile-pressable flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm disabled:opacity-50',
                        following
                            ? 'text-muted-foreground'
                            : 'text-foreground font-medium'
                    )}
                >
                    {busy ? (
                        <Spinner className="size-4" />
                    ) : (
                        <HeartIcon
                            className={cn(
                                'size-4',
                                following && 'fill-current'
                            )}
                        />
                    )}
                    {following
                        ? t('explore.event.unfollow')
                        : t('explore.event.follow')}
                </button>
            </div>
        </article>
    );
}

function EventImage({ url, name }: { url: string; name: string }) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [url]);

    const showImage = Boolean(url) && !failed;
    return (
        <span className="bg-muted text-muted-foreground flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-lg">
            {showImage ? (
                <img
                    src={url}
                    alt={name}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    className="size-full object-cover"
                />
            ) : (
                <CalendarClockIcon className="size-6" />
            )}
        </span>
    );
}
