import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';

import {
    clampPage,
    memberPageSlice,
    memberTotalPages,
    resolveGroupName,
    type FriendGroupEntry
} from '../friendGroupsModel';

export function FriendGroupRow({
    entry,
    expanded,
    memberCount,
    memberPage,
    onOpenGroup,
    onOpenUser,
    onSetMemberPage,
    onToggle
}: {
    entry: FriendGroupEntry;
    expanded: boolean;
    memberCount: number;
    memberPage: number;
    onOpenGroup: (groupId: string) => void;
    onOpenUser: (userId: string, displayName: string) => void;
    onSetMemberPage: (groupId: string, page: number) => void;
    onToggle: (groupId: string) => void;
}) {
    const { t } = useTranslation();
    const name = resolveGroupName(entry);
    const totalMemberPages = memberTotalPages(entry);
    const currentMemberPage = clampPage(memberPage, totalMemberPages);
    const members = expanded ? memberPageSlice(entry, currentMemberPage) : [];

    return (
        <div role="listitem" className="rounded-md">
            <div className="hover:bg-accent flex items-center gap-3 px-2 py-2">
                <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={t('view.friend_groups.toggle_members')}
                    title={t('view.friend_groups.toggle_members')}
                    className="text-muted-foreground -ml-1 shrink-0 cursor-pointer p-1"
                    onClick={() => onToggle(entry.id)}
                >
                    <ChevronRightIcon
                        className={cn(
                            'size-4 transition-transform',
                            expanded && 'rotate-90'
                        )}
                    />
                </button>
                <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer truncate text-left text-sm font-medium hover:underline"
                    onClick={() => onOpenGroup(entry.id)}
                >
                    {name}
                </button>
                {memberCount > 0 ? (
                    <span className="text-muted-foreground flex-none text-xs tabular-nums">
                        {t('view.friend_groups.members_total', {
                            count: memberCount
                        })}
                    </span>
                ) : null}
                <Badge variant="secondary" className="flex-none">
                    {t('view.friend_groups.friends_count', {
                        count: entry.friends.length
                    })}
                </Badge>
            </div>

            {expanded ? (
                <div className="mb-2 ml-8 flex flex-col gap-1">
                    {members.map((player) => (
                        <button
                            key={player.userId}
                            type="button"
                            className="hover:bg-accent flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left text-sm"
                            onClick={() =>
                                onOpenUser(player.userId, player.displayName)
                            }
                        >
                            <span className="truncate">
                                {player.displayName}
                            </span>
                            <span className="text-muted-foreground flex-none text-xs">
                                {t('view.friend_groups.friend_tag')}
                            </span>
                        </button>
                    ))}
                    {totalMemberPages > 1 ? (
                        <div className="flex items-center justify-center gap-1 py-1">
                            <Button
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                aria-label={t('table.pagination.previous')}
                                title={t('table.pagination.previous')}
                                disabled={currentMemberPage <= 1}
                                onClick={() =>
                                    onSetMemberPage(
                                        entry.id,
                                        currentMemberPage - 1
                                    )
                                }
                            >
                                <ChevronLeftIcon />
                            </Button>
                            <span className="text-muted-foreground text-xs tabular-nums">
                                {t('view.friend_groups.page_info', {
                                    page: currentMemberPage,
                                    total: totalMemberPages
                                })}
                            </span>
                            <Button
                                type="button"
                                size="icon-sm"
                                variant="ghost"
                                aria-label={t('table.pagination.next')}
                                title={t('table.pagination.next')}
                                disabled={currentMemberPage >= totalMemberPages}
                                onClick={() =>
                                    onSetMemberPage(
                                        entry.id,
                                        currentMemberPage + 1
                                    )
                                }
                            >
                                <ChevronRightIcon />
                            </Button>
                        </div>
                    ) : null}
                    {entry.friends.length === 0 ? (
                        <div className="text-muted-foreground px-2 py-1 text-xs">
                            {t('view.friend_groups.no_players')}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
}
