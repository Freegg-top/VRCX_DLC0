import {
    CheckIcon,
    GlobeIcon,
    LockIcon,
    MoreVerticalIcon,
    PersonStandingIcon,
    UserIcon
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { parseLocation } from '@/shared/utils/location';

import { useMobileWorldName } from '../friends/useMobileWorldName';
import type { MobileFavoriteItem } from './favoritesModel';

/**
 * 好友收藏行的位置：只显示世界名（或「私人世界」），解析不到就不显示。
 *
 * 与第 0 波的 `FriendLocationLabel` 同一口径：原始实例 tag 在手机行里太吵，
 * 绝不回退到 `wrld_…:12345~region(us)` 这种原文。
 */
function FavoriteFriendLocation({ tag }: { tag: string }) {
    const { t } = useTranslation('mobile');
    const parsed = parseLocation(tag);
    const worldName = useMobileWorldName(parsed.worldId);

    if (parsed.isPrivate) {
        return (
            <span className="text-muted-foreground truncate text-xs">
                {t('friends.location_private')}
            </span>
        );
    }
    if (parsed.isTraveling) {
        return (
            <span className="text-muted-foreground truncate text-xs">
                {t('friends.location_traveling')}
            </span>
        );
    }
    if (!parsed.isRealInstance || !worldName) {
        return null;
    }
    return (
        <span className="text-muted-foreground truncate text-xs">
            {worldName}
        </span>
    );
}

/**
 * 收藏条目卡片（触屏重做版）。
 *
 * 桌面是虚拟网格里的一张卡（右键菜单 / 悬浮操作）；手机端：
 * - 整卡可点：普通态打开「条目动作面板」，多选态切换选中；
 * - 右侧 44px 的更多按钮在普通态给一个明确的入口（多选态换成 44px 勾选框）；
 * - 详情还在水合 / 远端不可用 / 私密 / 非好友都用行内小标记，不堆徽章。
 */
function FavoriteThumb({ item }: { item: MobileFavoriteItem }) {
    const [failed, setFailed] = useState(false);
    const url = item.imageSmallUrl || item.imageUrl || '';

    // 地址变了（详情水合后）就重新给一次机会。
    useEffect(() => {
        setFailed(false);
    }, [url]);

    const showImage = Boolean(url) && !failed;
    const Icon =
        item.kind === 'world'
            ? GlobeIcon
            : item.kind === 'avatar'
              ? PersonStandingIcon
              : UserIcon;

    return (
        <span className="bg-muted border-border flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border">
            {showImage ? (
                <img
                    src={url}
                    alt=""
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    className="size-full object-cover"
                />
            ) : (
                <Icon className="text-muted-foreground size-5" />
            )}
        </span>
    );
}

export function FavoriteCard({
    item,
    selectionActive = false,
    selected = false,
    busy = false,
    showGroupLabel = false,
    onOpen,
    onToggleSelect
}: {
    item: MobileFavoriteItem;
    selectionActive?: boolean;
    selected?: boolean;
    busy?: boolean;
    /** 搜索态：行上带分组名（桌面同口径）。 */
    showGroupLabel?: boolean;
    onOpen: (item: MobileFavoriteItem) => void;
    onToggleSelect: (item: MobileFavoriteItem) => void;
}) {
    const { t } = useTranslation('mobile');
    const title = item.title?.trim() || t('favorites.loading_detail');

    return (
        <div
            className={cn(
                'border-border bg-card flex items-center gap-3 rounded-xl border px-3 py-2',
                selected && 'border-primary'
            )}
        >
            <button
                type="button"
                onClick={() =>
                    selectionActive ? onToggleSelect(item) : onOpen(item)
                }
                className="mobile-pressable flex min-h-14 min-w-0 flex-1 items-center gap-3 text-left"
            >
                <FavoriteThumb item={item} />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex min-w-0 items-center gap-1.5">
                        <span
                            className={cn(
                                'truncate text-sm font-medium',
                                item.isLoadingDetail &&
                                    'text-muted-foreground italic'
                            )}
                        >
                            {title}
                        </span>
                    </span>
                    {item.subtitle ? (
                        <span className="text-muted-foreground truncate text-xs">
                            {item.subtitle}
                        </span>
                    ) : null}
                    {item.kind === 'friend' && item.location ? (
                        <FavoriteFriendLocation tag={item.location} />
                    ) : null}
                    <span className="flex flex-wrap items-center gap-1">
                        {showGroupLabel && item.groupLabel ? (
                            <span className="text-muted-foreground bg-muted rounded-full px-1.5 py-0.5 text-[10px] leading-none">
                                {item.groupLabel}
                            </span>
                        ) : null}
                        {item.isPrivate ? (
                            <span className="text-muted-foreground border-border inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                                <LockIcon className="size-2.5" />
                                {t('favorites.badge.private')}
                            </span>
                        ) : null}
                        {item.isDeleted ? (
                            <span className="text-destructive border-border rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                                {t('favorites.badge.deleted')}
                            </span>
                        ) : item.isUnavailable ? (
                            <span className="text-muted-foreground border-border rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                                {t('favorites.badge.unavailable')}
                            </span>
                        ) : null}
                        {item.isNonFriend ? (
                            <span className="text-muted-foreground border-border rounded-full border px-1.5 py-0.5 text-[10px] leading-none">
                                {t('favorites.friend.not_friend')}
                            </span>
                        ) : null}
                        {item.kind === 'world' && item.playerCount ? (
                            <span className="text-muted-foreground rounded-full px-1 text-[10px] leading-none tabular-nums">
                                {t('favorites.badge.players', {
                                    count: item.playerCount
                                })}
                            </span>
                        ) : null}
                    </span>
                </span>
            </button>

            {selectionActive ? (
                <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected}
                    aria-label={title}
                    onClick={() => onToggleSelect(item)}
                    className={cn(
                        'flex size-11 shrink-0 items-center justify-center rounded-full',
                        selected
                            ? 'bg-primary text-primary-foreground'
                            : 'border-border border'
                    )}
                >
                    <CheckIcon
                        className={cn('size-5', !selected && 'opacity-0')}
                    />
                </button>
            ) : (
                <button
                    type="button"
                    aria-label={t('favorites.item.actions')}
                    disabled={busy}
                    onClick={() => onOpen(item)}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    <MoreVerticalIcon className="size-5" />
                </button>
            )}
        </div>
    );
}
