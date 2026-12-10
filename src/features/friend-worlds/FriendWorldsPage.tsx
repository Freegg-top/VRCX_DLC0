import { Globe, UsersRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { AccountBoundPageGate } from '@/components/accounts/AccountBoundPageGate';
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
    ToolbarRefreshButton
} from '@/components/layout/ToolbarControls';
import { FadeInImage } from '@/components/media/FadeInImage';
import { formatDateTime, timeToText } from '@/lib/dateTime';
import { openWorldDialog } from '@/services/dialogService';
import { userImage } from '@/shared/utils/entityMedia';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';

import type { FriendWorldsRow } from './friendWorldsModel';
import { useFriendWorldsPageController } from './useFriendWorldsPageController';

/** 世界缩略图：优先取本地补全结果的 128px 图。 */
function WorldThumb({ url, name }: { url: string; name: string }) {
    const placeholder = (
        <span className="bg-muted flex size-14 flex-none items-center justify-center rounded-md">
            <Globe className="text-muted-foreground size-6" />
        </span>
    );
    if (!url) {
        return placeholder;
    }
    return (
        <FadeInImage
            src={url}
            alt={name}
            loading="lazy"
            decoding="async"
            className="size-14 flex-none rounded-md object-cover"
            fallback={placeholder}
        />
    );
}

/**
 * 好友的世界页（账号绑定页面）。
 *
 * 聚合模式整页不可用（门挡住，页面主体的 hooks 全部不跑）；聚焦某个账号后
 * 显示**该账号**的好友。路由与导航项保持可见可点。
 */
export function FriendWorldsPage() {
    return (
        <AccountBoundPageGate>
            <FriendWorldsPageContent />
        </AccountBoundPageGate>
    );
}

function FriendWorldsPageContent() {
    const { t } = useTranslation();
    const controller = useFriendWorldsPageController();
    const {
        friendOptions,
        selectedFriendId,
        selectedFriendName,
        sort,
        output,
        rows,
        summaries,
        loading,
        error,
        visibleCount,
        hasMore
    } = controller;

    // 选择器选项：与「好友的模型」共用同一个带搜索的 FriendPicker。
    const pickerOptions = friendOptions.map((option) => ({
        userId: option.userId,
        label: option.label,
        avatarUrl: option.friend.iconUrl ? userImage(option.friend, 64) : null
    }));

    const visibleRows = rows.slice(0, visibleCount);
    const visibleWorlds = visibleRows.filter((row) => row.worldId);
    const totalTimeText = timeToText(output ? output.totalTimeMs / 1000 : 0);

    const openWorld = (row: FriendWorldsRow) => {
        const summary = summaries.get(row.worldId);
        openWorldDialog({
            worldId: row.worldId,
            title: summary?.name || row.worldName || row.worldId,
            seedData: summary
                ? {
                      name: summary.name,
                      thumbnailUrl: summary.thumbnailUrl,
                      imageUrl: summary.thumbnailUrl
                  }
                : null
        });
    };

    return (
        <PageScaffold>
            <PageToolbar>
                <PageHeader>
                    <PageTitle>{t('view.friend_worlds.header')}</PageTitle>
                    <PageDescription>
                        {t('view.friend_worlds.description')}
                    </PageDescription>
                </PageHeader>
                <PageToolbarRow>
                    <FriendPicker
                        options={pickerOptions}
                        value={selectedFriendId}
                        onValueChange={controller.selectFriend}
                        placeholder={t('view.friend_worlds.select_friend')}
                        emptyText={t('view.friend_worlds.no_matches')}
                    />
                    <ToolbarActions className="ms-auto">
                        <div className="flex items-center gap-1 rounded-lg border p-0.5">
                            {(['time', 'count'] as const).map((option) => (
                                <Button
                                    key={option}
                                    type="button"
                                    variant={
                                        sort === option ? 'secondary' : 'ghost'
                                    }
                                    size="sm"
                                    className="h-7"
                                    onClick={() => controller.setSort(option)}
                                >
                                    {t(`view.friend_worlds.sort_${option}`)}
                                </Button>
                            ))}
                        </div>
                        <ToolbarRefreshButton
                            onRefresh={controller.refresh}
                            loading={loading}
                            disabled={!selectedFriendId}
                        />
                    </ToolbarActions>
                </PageToolbarRow>
                {selectedFriendName ? (
                    <PageToolbarRow>
                        <span className="text-muted-foreground text-sm">
                            {t('view.friend_worlds.summary', {
                                name: selectedFriendName,
                                total: output?.rows.length ?? 0,
                                time: totalTimeText
                            })}
                        </span>
                    </PageToolbarRow>
                ) : null}
            </PageToolbar>

            <div className="mt-3 flex min-h-0 flex-1 flex-col">
                {!selectedFriendId ? (
                    <EmptyState
                        icon={UsersRound}
                        title={t('view.friend_worlds.select_hint')}
                    />
                ) : loading && !output ? (
                    <LoadingState />
                ) : error ? (
                    <EmptyState
                        icon={Globe}
                        title={t('view.friend_worlds.error')}
                        description={error}
                    />
                ) : !rows.length ? (
                    <EmptyState
                        icon={Globe}
                        title={t('view.friend_worlds.empty')}
                    />
                ) : (
                    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-1">
                        {visibleWorlds.map((row) => {
                            const summary = summaries.get(row.worldId);
                            return (
                                <button
                                    key={row.worldId}
                                    type="button"
                                    className="hover:bg-accent flex items-center gap-3 rounded-lg border p-2 text-left"
                                    onClick={() => openWorld(row)}
                                >
                                    <WorldThumb
                                        url={summary?.thumbnailUrl ?? ''}
                                        name={summary?.name || row.worldName}
                                    />
                                    <div className="min-w-0 flex-1">
                                        <div className="flex items-center gap-1.5">
                                            <span className="truncate text-sm font-medium">
                                                {summary?.name || row.worldName}
                                            </span>
                                            {row.isCurrent ? (
                                                <Badge variant="default">
                                                    {t(
                                                        'view.friend_worlds.current_badge'
                                                    )}
                                                </Badge>
                                            ) : null}
                                        </div>
                                        <div className="text-muted-foreground mt-1 text-xs tabular-nums">
                                            {t('view.friend_worlds.visits', {
                                                count: row.visitCount
                                            })}
                                            {' · '}
                                            {t('view.friend_worlds.col_last')}
                                            {formatDateTime(row.lastSeenAt, {
                                                year: 'numeric',
                                                month: '2-digit',
                                                day: '2-digit'
                                            })}
                                        </div>
                                    </div>
                                    <div className="flex-none text-sm font-medium tabular-nums">
                                        {timeToText(row.totalTimeMs / 1000)}
                                    </div>
                                </button>
                            );
                        })}
                        {hasMore ? (
                            <div className="py-2 text-center">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={controller.showMore}
                                >
                                    {t('view.friend_worlds.show_more')}
                                </Button>
                            </div>
                        ) : null}
                    </div>
                )}
            </div>
        </PageScaffold>
    );
}

export default FriendWorldsPage;
