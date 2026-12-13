import { ChevronRightIcon, MapPinIcon, UsersIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { Spinner } from '@/ui/shadcn/spinner';

import { useMobileAccountScopeStore } from '../../state/mobileAccountScopeStore';
import { MobileAccountMark } from '../accounts/MobileAccountMark';
import { useMobileAccountScopeMode } from '../accounts/useMobileAccountScope';
import { BottomSheet } from '../feed/BottomSheet';
import { SettingsFailure } from '../settings/SettingsPrimitives';
import {
    mobileHotWorldFriendRowKey,
    type MobileHotWorldFriendRow,
    type MobileHotWorldRow
} from './hotWorldsModel';
import { HotWorldTrendIcon } from './HotWorldTrendIcon';

/**
 * 「热门世界」好友详情面板：点榜单行展开，列出访问过该世界的好友。
 *
 * 桌面是右侧 340px 的 Sheet；手机上落到底部面板（`BottomSheet`）：
 * - 标题栏是面板标题，世界名在面板里单独成一行按钮 → 打开世界详情页
 *   （桌面是「点 Sheet 标题开世界详情」，手机端没有可点的标题栏）；
 * - 好友行点开用户详情；聚合态同一好友在两个账号下各占一行，多账号 UI 可见时
 *   用账号标识标出来源（单账号不显示，桌面同口径）；
 * - 名单按访问次数降序（后端口径），客户端分页 + 「加载更多」。
 */
export function HotWorldFriendDetailSheet({
    detailError,
    detailStatus,
    friendDetail,
    onClose,
    onOpenUser,
    onOpenWorld,
    onShowMore,
    visibleCount,
    world
}: {
    detailError: string | null;
    detailStatus: 'idle' | 'loading' | 'ready' | 'error';
    friendDetail: readonly MobileHotWorldFriendRow[];
    onClose: () => void;
    onOpenUser: (userId: string) => void;
    onOpenWorld: (worldId: string) => void;
    onShowMore: () => void;
    visibleCount: number;
    world: MobileHotWorldRow | null;
}) {
    const { t } = useTranslation('mobile');
    const { multiAccountUi } = useMobileAccountScopeMode();
    const identitiesById = useMobileAccountScopeStore(
        (state) => state.identitiesById
    );
    const accounts = useMobileAccountScopeStore((state) => state.accounts);
    const ownerNamesById = useMemo(() => {
        const names: Record<string, string> = {};
        for (const account of accounts) {
            names[account.userId] = account.displayName;
        }
        return names;
    }, [accounts]);

    const visibleFriends = friendDetail.slice(0, visibleCount);
    const hasMore = friendDetail.length > visibleCount;

    return (
        <BottomSheet
            open={world !== null}
            title={t('hotworlds.detail_title')}
            closeLabel={t('common.close')}
            onClose={onClose}
        >
            {world ? (
                <div className="flex min-h-0 flex-1 flex-col gap-3 px-2">
                    <button
                        type="button"
                        onClick={() => onOpenWorld(world.worldId)}
                        className="mobile-pressable border-border flex min-h-11 w-full items-center gap-2 rounded-xl border px-3 text-left"
                    >
                        <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-base font-medium">
                                {world.worldName}
                            </span>
                            {world.worldNameIsId ? (
                                <span className="text-muted-foreground text-[11px]">
                                    {t('hotworlds.name_not_cached')}
                                </span>
                            ) : null}
                        </span>
                        <ChevronRightIcon className="text-muted-foreground size-4 shrink-0" />
                    </button>

                    <div className="flex flex-wrap items-center gap-2">
                        <span className="bg-primary/10 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium">
                            <UsersIcon className="size-3" />
                            {t('hotworlds.stats_line.friends', {
                                count: world.uniqueFriends
                            })}
                        </span>
                        <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs">
                            <MapPinIcon className="size-3" />
                            {t('hotworlds.stats_line.visits', {
                                count: world.visitCount
                            })}
                        </span>
                        {world.trend === 'rising' ||
                        world.trend === 'cooling' ? (
                            <span className="bg-muted text-muted-foreground inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs">
                                <HotWorldTrendIcon
                                    trend={world.trend}
                                    label={t(
                                        world.trend === 'cooling'
                                            ? 'hotworlds.trend.cooling'
                                            : 'hotworlds.trend.rising'
                                    )}
                                />
                                {t(
                                    world.trend === 'cooling'
                                        ? 'hotworlds.trend.cooling'
                                        : 'hotworlds.trend.rising'
                                )}
                            </span>
                        ) : null}
                    </div>

                    <div className="border-border border-t pt-3">
                        <div className="text-muted-foreground mb-2 px-1 text-xs font-medium">
                            {t('hotworlds.friends_who_visited')}
                        </div>

                        {detailStatus === 'loading' ? (
                            <div className="flex items-center justify-center py-8">
                                <Spinner className="text-muted-foreground size-4" />
                            </div>
                        ) : detailStatus === 'error' ? (
                            <SettingsFailure
                                message={t('hotworlds.detail_error')}
                                detail={detailError}
                            />
                        ) : visibleFriends.length === 0 ? (
                            <p className="text-muted-foreground py-6 text-center text-xs">
                                {t('hotworlds.no_friend_data')}
                            </p>
                        ) : (
                            <div className="flex flex-col gap-0.5">
                                {visibleFriends.map((friend) => {
                                    const ownerUserId = friend.ownerUserId;
                                    const identity = ownerUserId
                                        ? identitiesById[ownerUserId]
                                        : undefined;
                                    return (
                                        <button
                                            key={mobileHotWorldFriendRowKey(
                                                friend
                                            )}
                                            type="button"
                                            onClick={() =>
                                                onOpenUser(friend.userId)
                                            }
                                            className="mobile-pressable flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left text-sm"
                                        >
                                            {multiAccountUi && identity ? (
                                                <MobileAccountMark
                                                    identity={identity}
                                                    label={
                                                        ownerNamesById[
                                                            ownerUserId
                                                        ] || ownerUserId
                                                    }
                                                />
                                            ) : null}
                                            <span className="min-w-0 flex-1 truncate">
                                                {friend.displayName}
                                            </span>
                                            <span className="bg-muted text-muted-foreground shrink-0 rounded-md px-1.5 py-0.5 text-[11px] tabular-nums">
                                                {friend.visitCount}×
                                            </span>
                                        </button>
                                    );
                                })}

                                <div className="flex justify-center pt-2">
                                    {hasMore ? (
                                        <button
                                            type="button"
                                            onClick={onShowMore}
                                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                        >
                                            {t('hotworlds.show_more')}
                                        </button>
                                    ) : (
                                        <span className="text-muted-foreground text-xs">
                                            {t('hotworlds.all_loaded')}
                                        </span>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            ) : null}
        </BottomSheet>
    );
}
