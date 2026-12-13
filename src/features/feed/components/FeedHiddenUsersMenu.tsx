import { CheckIcon, SearchIcon, UserXIcon } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useVirtualSidebarRows } from '@/components/sidebar/useVirtualSidebarRows';
import type { FriendRecord } from '@/domain/friends/types';
import { cn } from '@/lib/utils';
import { userImage } from '@/services/entityMediaService';
import {
    addFeedHiddenUserPreference,
    removeFeedHiddenUserPreference,
    setBoolConfigPreference
} from '@/services/preferencesService';
import { toast } from '@/services/toastService';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    InputGroup,
    InputGroupAddon,
    InputGroupInput
} from '@/ui/shadcn/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';
import { Switch } from '@/ui/shadcn/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

const GROUP_ROW_HEIGHT = 28;
const FRIEND_ROW_HEIGHT = 36;
const EMPTY_ROWS: FeedHiddenUserRow[] = [];

type FeedHiddenUserRow =
    | { kind: 'group'; key: string; label: string }
    | {
          kind: 'friend';
          key: string;
          userId: string;
          label: string;
          friend?: FriendRecord;
      };

function FeedHiddenUserAvatar({
    friend,
    name
}: {
    friend?: FriendRecord;
    name: string;
}) {
    const imageUrl = friend ? userImage(friend, 64) : '';

    return (
        <Avatar size="sm">
            {imageUrl ? <AvatarImage src={imageUrl} alt="" /> : null}
            <AvatarFallback className="text-[10px]">
                {name.slice(0, 1).toUpperCase()}
            </AvatarFallback>
        </Avatar>
    );
}

/**
 * 「排除用户」入口（对齐 VRCX 的 UserX 按钮 + 好友多选）。
 *
 * 直接编辑设置页那份 `feedHiddenUsers` 名单（不新造第二份名单），
 * 列表消费侧走既有的 `useFeedHiddenUserFilters`，名单一变当前列表立刻重查。
 * 「隐藏全部动态 / 只隐藏位置变动」对应 `feedHiddenUsersHideAll`，语义与设置页一致。
 */
export function FeedHiddenUsersMenu() {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const feedHiddenUsers = usePreferencesStore(
        (state) => state.feedHiddenUsers
    );
    const hideAll = usePreferencesStore(
        (state) => state.feedHiddenUsersHideAll
    );
    const { activeIds, friendsById, offlineIds, onlineIds } =
        useFriendRosterStore(
            useShallow((state) => ({
                activeIds: state.activeIds,
                friendsById: state.friendsById,
                offlineIds: state.offlineIds,
                onlineIds: state.onlineIds
            }))
        );
    const favoriteFriendIds = useFavoriteStore(
        (state) => state.favoriteFriendIds
    );
    const localFriendFavoritesList = useFavoriteStore(
        (state) => state.localFriendFavoritesList
    );
    const hiddenUserIdSet = useMemo(
        () => new Set(feedHiddenUsers),
        [feedHiddenUsers]
    );

    const rows = useMemo(() => {
        if (!open) {
            return EMPTY_ROWS;
        }
        const normalizedQuery = query.trim().toLowerCase();
        const resolveName = (userId: string) =>
            friendsById[userId]?.displayName || userId;
        const matches = (userId: string) =>
            !normalizedQuery ||
            resolveName(userId).toLowerCase().includes(normalizedQuery);
        const nextRows: FeedHiddenUserRow[] = [];
        const pushSection = (
            key: string,
            label: string,
            userIds: readonly string[]
        ) => {
            const sectionIds = userIds.filter(matches);
            if (!sectionIds.length) {
                return;
            }
            nextRows.push({ kind: 'group', key: `group:${key}`, label });
            for (const userId of sectionIds) {
                nextRows.push({
                    kind: 'friend',
                    key: `friend:${userId}`,
                    userId,
                    label: resolveName(userId),
                    friend: friendsById[userId]
                });
            }
        };

        // 已排除的单独一组置顶（可能含已不是好友的 id，名字回落成 id）。
        pushSection(
            'excluded',
            t('view.feed.toolbar.exclude_users_excluded_group'),
            feedHiddenUsers
        );
        const notExcluded = (userId: string) => !hiddenUserIdSet.has(userId);
        const favoriteIds = [
            ...new Set([...favoriteFriendIds, ...localFriendFavoritesList])
        ].filter((userId) => Boolean(friendsById[userId]));
        pushSection(
            'favorite',
            t('side_panel.favorite'),
            favoriteIds.filter(notExcluded)
        );
        pushSection(
            'online',
            t('side_panel.online'),
            onlineIds.filter(notExcluded)
        );
        pushSection(
            'active',
            t('side_panel.active'),
            activeIds.filter(notExcluded)
        );
        pushSection(
            'offline',
            t('side_panel.offline'),
            offlineIds.filter(notExcluded)
        );
        return nextRows;
    }, [
        activeIds,
        favoriteFriendIds,
        feedHiddenUsers,
        friendsById,
        hiddenUserIdSet,
        localFriendFavoritesList,
        offlineIds,
        onlineIds,
        open,
        query,
        t
    ]);

    const estimateSize = useCallback(
        (row: FeedHiddenUserRow) =>
            row.kind === 'group' ? GROUP_ROW_HEIGHT : FRIEND_ROW_HEIGHT,
        []
    );
    const { getRowRef, totalSize, viewportRef, virtualItems } =
        useVirtualSidebarRows(rows, estimateSize, {
            resetKey: `${open}:${query.trim().toLowerCase()}`
        });

    const reportFailure = useCallback(
        (error: unknown) => {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t('view.settings.toast.failed_to_save_setting')
            });
        },
        [t]
    );

    const handleToggleUser = useCallback(
        (userId: string) => {
            const request = hiddenUserIdSet.has(userId)
                ? removeFeedHiddenUserPreference(userId)
                : addFeedHiddenUserPreference(userId);
            void request.catch(reportFailure);
        },
        [hiddenUserIdSet, reportFailure]
    );

    const handleHideAllChange = useCallback(
        (checked: boolean) => {
            void setBoolConfigPreference(
                'feedHiddenUsersHideAll',
                checked
            ).catch(reportFailure);
        },
        [reportFailure]
    );

    const selectedCount = feedHiddenUsers.length;
    const triggerLabel = selectedCount
        ? t('view.feed.toolbar.exclude_users_selected', {
              count: selectedCount
          })
        : t('view.feed.toolbar.exclude_users');

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <Tooltip>
                <TooltipTrigger
                    render={
                        <PopoverTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="outline"
                                    aria-label={triggerLabel}
                                    data-vrcx-0-control="toolbar"
                                    className={cn(
                                        'vrcx-0-toolbar-control shrink-0',
                                        selectedCount > 0 &&
                                            'vrcx-0-toolbar-control-active'
                                    )}
                                />
                            }
                        />
                    }
                >
                    <UserXIcon data-icon="inline-start" />
                    {selectedCount > 0 ? (
                        <Badge
                            variant="secondary"
                            className="h-4 min-w-4 rounded-full px-1 text-[11px] tabular-nums"
                        >
                            {selectedCount}
                        </Badge>
                    ) : null}
                </TooltipTrigger>
                <TooltipContent>{triggerLabel}</TooltipContent>
            </Tooltip>
            <PopoverContent align="start" className="w-72 gap-0 p-0">
                <div className="flex flex-col gap-2 border-b p-2">
                    <InputGroup className="h-8">
                        <InputGroupAddon>
                            <SearchIcon />
                        </InputGroupAddon>
                        <InputGroupInput
                            value={query}
                            placeholder={t(
                                'view.feed.toolbar.exclude_users_search'
                            )}
                            aria-label={t(
                                'view.feed.toolbar.exclude_users_search'
                            )}
                            onChange={(event) => setQuery(event.target.value)}
                        />
                    </InputGroup>
                    <div className="flex items-center justify-between gap-2 px-1">
                        <div className="flex min-w-0 flex-col">
                            <span className="text-sm">
                                {t('view.feed.toolbar.exclude_users_hide_all')}
                            </span>
                            <span className="text-muted-foreground text-xs">
                                {t(
                                    'view.feed.toolbar.exclude_users_hide_all_description'
                                )}
                            </span>
                        </div>
                        <Switch
                            checked={hideAll}
                            aria-label={t(
                                'view.feed.toolbar.exclude_users_hide_all'
                            )}
                            onCheckedChange={handleHideAllChange}
                        />
                    </div>
                </div>
                {rows.length ? (
                    <div
                        ref={viewportRef}
                        role="group"
                        aria-label={t('view.feed.toolbar.exclude_users')}
                        className="h-72 overflow-y-auto px-1 py-1"
                    >
                        <div className="relative" style={{ height: totalSize }}>
                            {virtualItems.map(({ key, row, start }) => (
                                <div
                                    key={key}
                                    ref={getRowRef(key)}
                                    className="absolute right-0 left-0"
                                    style={{
                                        transform: `translateY(${start}px)`
                                    }}
                                >
                                    {row.kind === 'group' ? (
                                        <div className="text-muted-foreground px-2 py-1.5 text-xs font-medium">
                                            {row.label}
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            aria-pressed={hiddenUserIdSet.has(
                                                row.userId
                                            )}
                                            className="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none focus-visible:ring-2"
                                            onClick={() =>
                                                handleToggleUser(row.userId)
                                            }
                                        >
                                            <FeedHiddenUserAvatar
                                                friend={row.friend}
                                                name={row.label}
                                            />
                                            <span className="min-w-0 flex-1 truncate">
                                                {row.label}
                                            </span>
                                            <CheckIcon
                                                className={cn(
                                                    'size-4 shrink-0',
                                                    hiddenUserIdSet.has(
                                                        row.userId
                                                    )
                                                        ? 'opacity-100'
                                                        : 'opacity-0'
                                                )}
                                            />
                                        </button>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <div className="text-muted-foreground px-3 py-6 text-center text-sm">
                        {t('view.feed.search_scope.no_friends')}
                    </div>
                )}
            </PopoverContent>
        </Popover>
    );
}
