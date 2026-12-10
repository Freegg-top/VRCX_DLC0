import { LockIcon, PersonStandingIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import { FriendPicker } from '@/components/friends/FriendPicker';
import {
    EmptyState,
    LoadingState,
    PageDescription,
    PageHeader,
    PageScaffold,
    PageTitle,
    PageToolbar,
    PageToolbarRow
} from '@/components/layout/PageScaffold';
import {
    ToolbarActions,
    ToolbarRefreshButton,
    ToolbarSearch,
    ToolbarTabs
} from '@/components/layout/ToolbarControls';
import { FadeInImage } from '@/components/media/FadeInImage';
import { userImage } from '@/shared/utils/entityMedia';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import { Tabs } from '@/ui/shadcn/tabs';

import { countFriendAvatarVisibility } from './friendAvatarsModel';
import { useFriendAvatars, useFriendAvatarsRoster } from './useFriendAvatars';

/** 使用日期展示：YYYY-MM-DD（与原版 FriendAvatars 的 dayjs 格式一致）。 */
function formatSeenDate(iso: string): string {
    const date = new Date(iso);
    if (!iso || Number.isNaN(date.getTime())) {
        return '-';
    }
    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * 好友的模型页：每个好友用过的模型历史。
 *
 * 账号绑定页面：聚合模式整页不可用（门挡住）；聚焦某个账号后显示**该账号**的好友。
 *
 * 数据来自 feed_avatar 换模动态的按好友聚合；公开/私模分类、当前置顶、
 * 已删除标记（懒探测 + 缓存，弱化样式——删除线 + 虚线徽章，不做大红叉）。
 * 封面图走 FadeInImage 浏览器直载（在线好友的封面已由 Rust 侧 image_cache
 * 预热，命中本地 HTTP 缓存，无需前端另建 LRU）。
 */
export function FriendAvatarsPage({
    embedded = false
}: { embedded?: boolean } = {}) {
    return (
        <AccountBoundPageGate>
            <FriendAvatarsPageContent embedded={embedded} />
        </AccountBoundPageGate>
    );
}

function FriendAvatarsPageContent({ embedded }: { embedded: boolean }) {
    const { t } = useTranslation();
    const [selectedFriendId, setSelectedFriendId] = useState('');
    const friends = useFriendAvatarsRoster();
    // 聚焦账号切换：清空选中好友（上一个视角的好友在新视角里可能不存在）。
    const multiAccountUi = useMultiAccountUi();
    const scopeFocusedUserId = useAccountScopeStore(
        (state) => state.focusedUserId
    );
    const viewUserId = (multiAccountUi ? scopeFocusedUserId : null) || '';
    useEffect(() => {
        setSelectedFriendId('');
    }, [viewUserId]);

    const sortedFriends = useMemo(
        () =>
            Object.values(friends)
                .filter((friend) => friend?.id && friend?.displayName)
                .sort((left, right) =>
                    String(left.displayName).localeCompare(
                        String(right.displayName)
                    )
                ),
        [friends]
    );

    // 选择器选项：与「好友的世界」共用同一个带搜索的 FriendPicker。
    const pickerOptions = useMemo(
        () =>
            sortedFriends.map((friend) => ({
                userId: String(friend.id),
                label: String(friend.displayName),
                avatarUrl: friend.iconUrl ? userImage(friend, 64) : null
            })),
        [sortedFriends]
    );

    const selectedFriendName = selectedFriendId
        ? friends[selectedFriendId]?.displayName
        : '';

    const {
        rows,
        visibleRows,
        filteredRows,
        loading,
        filter,
        setFilter,
        search,
        setSearch,
        showMore,
        hasMore,
        refresh
    } = useFriendAvatars(selectedFriendId);

    // 切换好友时清空搜索与筛选，避免上一个好友的关键词遮住新好友的记录。
    useEffect(() => {
        setSearch('');
        setFilter('all');
    }, [selectedFriendId, setFilter, setSearch]);

    const counts = useMemo(
        () => countFriendAvatarVisibility(filteredRows),
        [filteredRows]
    );

    const filterOptions = useMemo(
        () =>
            [
                { value: 'all', label: t('view.friend_avatars.filter.all') },
                {
                    value: 'public',
                    label: t('view.friend_avatars.public_badge')
                },
                {
                    value: 'private',
                    label: t('view.friend_avatars.private_badge')
                }
            ] as const,
        [t]
    );

    return (
        <PageScaffold embedded={embedded}>
            <Tabs
                value={filter}
                onValueChange={(value) => {
                    const option = filterOptions.find(
                        (entry) => entry.value === value
                    );
                    if (option) setFilter(option.value);
                }}
                className="flex min-h-0 flex-1 flex-col gap-0"
            >
                <PageToolbar>
                    <PageHeader>
                        <PageTitle>{t('view.friend_avatars.header')}</PageTitle>
                        <PageDescription>
                            {t('view.friend_avatars.description')}
                        </PageDescription>
                    </PageHeader>
                    <PageToolbarRow>
                        <FriendPicker
                            options={pickerOptions}
                            value={selectedFriendId}
                            onValueChange={setSelectedFriendId}
                            placeholder={t('view.friend_avatars.select_friend')}
                            emptyText={t(
                                'view.friend_avatars.no_friend_matches'
                            )}
                            className="min-w-52"
                        />
                        <ToolbarSearch
                            value={search}
                            onValueChange={setSearch}
                            placeholder={t('view.friend_avatars.search_avatar')}
                            disabled={!selectedFriendId}
                        />
                        <ToolbarActions>
                            <ToolbarRefreshButton
                                disabled={!selectedFriendId}
                                onRefresh={() => void refresh()}
                            />
                        </ToolbarActions>
                    </PageToolbarRow>
                    <PageToolbarRow>
                        <ToolbarTabs options={filterOptions} />
                        {selectedFriendName ? (
                            <span className="text-muted-foreground text-sm">
                                {t('view.friend_avatars.summary', {
                                    name: selectedFriendName,
                                    total: filteredRows.length
                                })}
                            </span>
                        ) : null}
                        {counts.publicCount ? (
                            <Badge variant="outline" className="text-xs">
                                {t('view.friend_avatars.public_count', {
                                    count: counts.publicCount
                                })}
                            </Badge>
                        ) : null}
                        {counts.privateCount ? (
                            <Badge variant="secondary" className="text-xs">
                                {t('view.friend_avatars.private_count', {
                                    count: counts.privateCount
                                })}
                            </Badge>
                        ) : null}
                    </PageToolbarRow>
                </PageToolbar>
                <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
                    {!selectedFriendId ? (
                        <EmptyState
                            title={t('view.friend_avatars.select_hint_title')}
                            description={t('view.friend_avatars.select_hint')}
                        />
                    ) : loading ? (
                        <LoadingState
                            label={t('view.friend_avatars.loading')}
                        />
                    ) : !filteredRows.length && rows.length ? (
                        // 有记录但被搜索/筛选挡住：与「没有记录」区分，并给出清空入口。
                        <EmptyState
                            title={t('view.friend_avatars.no_results_title')}
                            description={t('view.friend_avatars.no_results')}
                        >
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => {
                                    setSearch('');
                                    setFilter('all');
                                }}
                            >
                                {t('common.actions.clear')}
                            </Button>
                        </EmptyState>
                    ) : !filteredRows.length ? (
                        <EmptyState
                            title={t('view.friend_avatars.empty_title')}
                            description={t('view.friend_avatars.empty')}
                        />
                    ) : (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
                            {visibleRows.map((row) => (
                                <FriendAvatarCard key={row.key} row={row} />
                            ))}
                        </div>
                    )}
                    {hasMore ? (
                        <div className="py-2 text-center">
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={showMore}
                            >
                                {t('view.friend_avatars.show_more')}
                            </Button>
                        </div>
                    ) : null}
                </div>
            </Tabs>
        </PageScaffold>
    );
}

type FriendAvatarCardRow = ReturnType<
    typeof useFriendAvatars
>['visibleRows'][number];

function FriendAvatarCard({ row }: { row: FriendAvatarCardRow }) {
    const { t } = useTranslation();
    return (
        <div
            className="hover:bg-accent/50 flex cursor-pointer items-start gap-3 rounded-lg border p-2 transition-colors"
            data-testid={
                row.isDeleted ? 'friend-avatar-card-deleted' : undefined
            }
        >
            <div className="size-14 flex-none">
                {row.thumbnailUrl ? (
                    <FadeInImage
                        src={row.thumbnailUrl}
                        alt={row.avatarName}
                        className="size-14 flex-none rounded-md object-cover"
                        loading="lazy"
                        fallback={<AvatarCardThumbFallback />}
                    />
                ) : (
                    <AvatarCardThumbFallback />
                )}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                    <span
                        className={
                            row.isDeleted
                                ? 'text-muted-foreground decoration-muted-foreground/60 truncate text-sm font-medium line-through'
                                : 'truncate text-sm font-medium'
                        }
                    >
                        {row.avatarName}
                    </span>
                    {row.visibility === 'private' ? (
                        <LockIcon className="text-muted-foreground size-3.5 flex-none" />
                    ) : null}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                    {row.isCurrent ? (
                        <Badge variant="default" className="text-xs">
                            {t('view.friend_avatars.current_badge')}
                        </Badge>
                    ) : null}
                    {row.isDeleted ? (
                        <Badge
                            variant="outline"
                            className="text-muted-foreground border-dashed text-xs"
                            data-testid="deleted-avatar-badge"
                        >
                            {t('view.friend_avatars.deleted_badge')}
                        </Badge>
                    ) : null}
                    <Badge
                        variant={
                            row.visibility === 'public'
                                ? 'outline'
                                : 'secondary'
                        }
                        className="text-xs"
                    >
                        {row.visibility === 'public'
                            ? t('view.friend_avatars.public_badge')
                            : t('view.friend_avatars.private_badge')}
                    </Badge>
                    {row.useCount > 1 ? (
                        <Badge variant="secondary" className="text-xs">
                            ×{row.useCount}
                        </Badge>
                    ) : null}
                </div>
                <div className="text-muted-foreground mt-2 text-xs">
                    {t('view.friend_avatars.seen_range', {
                        first: formatSeenDate(row.firstSeenAt),
                        last: formatSeenDate(row.lastSeenAt)
                    })}
                </div>
            </div>
        </div>
    );
}

function AvatarCardThumbFallback() {
    return (
        <div className="bg-muted text-muted-foreground flex size-14 flex-none items-center justify-center rounded-md">
            <PersonStandingIcon className="size-6" />
        </div>
    );
}
