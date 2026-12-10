import {
    MapPinIcon,
    TrendingDownIcon,
    TrendingUpIcon,
    UsersIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type {
    HotWorldFriendDetailRow,
    HotWorldRow
} from '@/repositories/hotWorldsRepository';
import { Separator } from '@/ui/shadcn/separator';
import {
    Sheet,
    SheetContent,
    SheetHeader,
    SheetTitle
} from '@/ui/shadcn/sheet';
import { Spinner } from '@/ui/shadcn/spinner';

/**
 * 「热门世界」好友详情 Sheet：点榜单行展开，列出访问过该世界的好友
 * （点击好友开用户详情，点标题开世界详情）。
 */
export function HotWorldFriendDetailSheet({
    friendDetail,
    isLoading,
    onClose,
    onOpenUser,
    onOpenWorld,
    selectedWorld
}: {
    friendDetail: HotWorldFriendDetailRow[];
    isLoading: boolean;
    onClose: () => void;
    onOpenUser: (userId: string) => void;
    onOpenWorld: (worldId: string) => void;
    selectedWorld: HotWorldRow | null;
}) {
    const { t } = useTranslation();
    const open = selectedWorld !== null;

    return (
        <Sheet modal="trap-focus" open={open} onOpenChange={onClose}>
            <SheetContent
                side="right"
                className="w-[340px] gap-0 sm:max-w-[340px]"
            >
                <SheetHeader className="px-5">
                    <SheetTitle className="text-left">
                        <button
                            type="button"
                            className="cursor-pointer text-left text-base font-semibold hover:underline"
                            onClick={() => {
                                if (selectedWorld?.worldId) {
                                    onOpenWorld(selectedWorld.worldId);
                                }
                            }}
                        >
                            {selectedWorld?.worldName}
                        </button>
                    </SheetTitle>
                </SheetHeader>

                {selectedWorld ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pb-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <span className="bg-primary/10 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium">
                                <UsersIcon className="size-3" />
                                {t(
                                    'view.charts.hot_worlds.stats_line.friends',
                                    { count: selectedWorld.uniqueFriends }
                                )}
                            </span>
                            <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs">
                                <MapPinIcon className="size-3" />
                                {t('view.charts.hot_worlds.stats_line.visits', {
                                    count: selectedWorld.visitCount
                                })}
                            </span>
                            {selectedWorld.trend === 'rising' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2.5 py-1 text-xs text-green-500/70">
                                    <TrendingUpIcon className="size-3" />
                                    {t('view.charts.hot_worlds.trend.rising')}
                                </span>
                            ) : null}
                            {selectedWorld.trend === 'cooling' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-blue-400/10 px-2.5 py-1 text-xs text-blue-400/70">
                                    <TrendingDownIcon className="size-3" />
                                    {t('view.charts.hot_worlds.trend.cooling')}
                                </span>
                            ) : null}
                        </div>

                        <Separator />

                        <div>
                            <div className="text-muted-foreground/70 mb-2 text-xs font-medium tracking-wide uppercase">
                                {t(
                                    'view.charts.hot_worlds.sheet.friends_who_visited'
                                )}
                            </div>
                            {isLoading ? (
                                <div className="flex items-center justify-center py-8">
                                    <Spinner className="text-muted-foreground size-4" />
                                </div>
                            ) : friendDetail.length === 0 ? (
                                <div className="text-muted-foreground py-6 text-center text-xs">
                                    {t('view.charts.hot_worlds.no_friend_data')}
                                </div>
                            ) : (
                                <div className="space-y-0.5">
                                    {friendDetail.map((friend) => (
                                        <button
                                            key={friend.userId}
                                            type="button"
                                            className="hover:bg-accent flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm transition-colors"
                                            onClick={() =>
                                                onOpenUser(friend.userId)
                                            }
                                        >
                                            <span className="min-w-0 flex-1 truncate">
                                                {friend.displayName}
                                            </span>
                                            <span className="bg-muted text-muted-foreground shrink-0 rounded-md px-1.5 py-0.5 text-[11px] tabular-nums">
                                                {friend.visitCount}×
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                ) : null}
            </SheetContent>
        </Sheet>
    );
}
