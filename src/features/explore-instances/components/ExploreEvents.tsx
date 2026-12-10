/**
 * 活动货架的内容（旧版 `components/ExploreEvents.vue` 的移植）。
 *
 * 逐条保留的旧版机制：
 * - 按 `startsAt` 归组、组标题「星期 + 时间」、组按开始时间升序；
 * - 每组一个自适应网格（minmax(280px, 1fr)）；
 * - 活动卡点击进群组对话框；
 * - 关注 / 取消关注后把返回的活动回写给父级（旧版 `update-event`）。
 *
 * 卡片换成新版的 `GroupEventRow`（旧版 `GroupCalendarEventCard` 的等价物）：
 * 它自带关注按钮、状态标签、悬浮卡与复制 / 导出 / 下载 ics 菜单。
 */

import { ClockIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    getEventGroupId,
    getEventId
} from '@/components/group-event/groupEventFormat';
import { GroupEventRow } from '@/components/group-event/GroupEventRow';
import { formatDateFilter, formatDateTime } from '@/lib/dateTime';
import type {
    GroupCalendarEventRecord,
    GroupCalendarGroupRecord
} from '@/repositories/vrchatToolsRepository';
import { openGroupDialog } from '@/services/dialogService';

import {
    groupExploreEventsByStart,
    isFollowedExploreEvent
} from '../exploreInstancesModel';

function groupProfileOf(
    event: GroupCalendarEventRecord,
    groupId: string
): GroupCalendarGroupRecord {
    return {
        id: groupId,
        name: typeof event.ownerName === 'string' ? event.ownerName : '',
        iconUrl:
            typeof event.ownerIconUrl === 'string' ? event.ownerIconUrl : ''
    };
}

export function ExploreEvents({
    events,
    onToggleFollow
}: {
    events: readonly GroupCalendarEventRecord[];
    onToggleFollow(event: GroupCalendarEventRecord): void;
}) {
    const { t } = useTranslation();
    const timeGroups = useMemo(
        () => groupExploreEventsByStart(events),
        [events]
    );
    const followingIds = useMemo(
        () =>
            new Set(
                events
                    .filter((event) => isFollowedExploreEvent(event))
                    .map((event) => getEventId(event))
                    .filter(Boolean)
            ),
        [events]
    );

    return (
        <div className="flex flex-col gap-4 pt-2 pr-2">
            {timeGroups.map((group) => (
                <div key={group.key}>
                    <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
                        <ClockIcon className="text-muted-foreground size-4" />
                        {`${formatDateTime(group.startsAt, {
                            weekday: 'short'
                        })} ${formatDateFilter(group.startsAt, 'time')}`}
                    </div>
                    <div className="grid [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))] gap-3">
                        {group.events.map((event) => {
                            const groupId = getEventGroupId(event);
                            return (
                                <GroupEventRow
                                    key={getEventId(event)}
                                    events={[event]}
                                    groupName={
                                        groupId
                                            ? (event.ownerName as string) ||
                                              groupId
                                            : t(
                                                  'dialog.group_calendar.event_card.untitled_event'
                                              )
                                    }
                                    groupProfile={groupProfileOf(
                                        event,
                                        groupId
                                    )}
                                    followingIds={followingIds}
                                    variant="day"
                                    onOpen={
                                        groupId
                                            ? () => openGroupDialog({ groupId })
                                            : undefined
                                    }
                                    onToggleFollow={onToggleFollow}
                                />
                            );
                        })}
                    </div>
                </div>
            ))}
        </div>
    );
}
