import { GlobeIcon, TagIcon, UserIcon, UsersIcon } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { convertFileUrlToImageUrl } from '@/shared/utils/entityMedia';
import {
    parseLocation,
    resolveRegion,
    translateAccessType
} from '@/shared/utils/location';
import { useRuntimeStore } from '@/state/runtimeStore';

import { BottomSheet } from '../feed/BottomSheet';
import {
    exploreAccessTypeLocaleKeyMap,
    exploreInstanceFriendCount,
    exploreRegionLabel,
    hiddenUserIconCount,
    visibleUserIcons,
    type MobileExploreInstanceRecord,
    type MobileExploreOption
} from './exploreInstancesModel';

/**
 * 探索实例卡片（桌面 `components/ExploreInstanceCard` 的移动端版本）。
 *
 * 逐条保留的字段：世界缩略图 / 世界名（点进世界页）、人数与容量、好友数、
 * 分类、区域、访问类型、主要语言、所有者（群组 / 用户）、实例显示名、
 * 用户头像栈 + 「+N」+ 好友名、氛围徽章。
 *
 * 移动端有意差异：
 * - 卡片**不放「进房」动作**（进房在实例详情页做），实例操作条退化成只读的人数 / 好友数；
 * - 分类从 tooltip 图标改成直接显示名字的胶囊（触屏没有 hover）；
 * - 头像栈点开是底部面板（全部头像 + 好友名），桌面那个「点开全屏看大图」的弹层不带；
 * - 点击区域按 44px 触控目标重排：缩略图 / 世界名 → 世界页，其余信息 → 实例页。
 */
export function ExploreInstanceCard({
    instance,
    friendNames,
    categories,
    vibes,
    onOpenInstance,
    onOpenWorld,
    onOpenGroup,
    onOpenUser
}: {
    instance: MobileExploreInstanceRecord;
    friendNames: readonly string[];
    categories: readonly MobileExploreOption[];
    vibes: readonly MobileExploreOption[];
    onOpenInstance(location: string): void;
    onOpenWorld(worldId: string): void;
    onOpenGroup(groupId: string): void;
    onOpenUser(userId: string): void;
}) {
    const { t } = useTranslation('mobile');
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const [usersOpen, setUsersOpen] = useState(false);

    const parsedLocation = useMemo(
        () => parseLocation(instance.location),
        [instance.location]
    );
    const region = exploreRegionLabel(resolveRegion(parsedLocation));
    const accessTypeLabel = translateAccessType(
        parsedLocation.accessTypeName,
        t,
        exploreAccessTypeLocaleKeyMap
    );
    const isGroupOwner = instance.ownerId.startsWith('grp_');
    const isUserOwner = !isGroupOwner && Boolean(instance.ownerId);
    const friendCount = exploreInstanceFriendCount(instance, friendNames);

    const category = useMemo(
        () =>
            categories.find((option) => option.id === instance.categoryId) ??
            null,
        [categories, instance.categoryId]
    );
    const vibeLabels = useMemo(() => {
        const nameById = new Map(vibes.map((vibe) => [vibe.id, vibe.name]));
        return instance.vibeIds
            .map((id) => nameById.get(id))
            .filter((name): name is string => Boolean(name));
    }, [instance.vibeIds, vibes]);

    const userIcons = visibleUserIcons(instance);
    const hiddenUserCount = hiddenUserIconCount(instance);
    const worldThumbnailUrl = convertFileUrlToImageUrl(
        instance.worldThumbnailUrl,
        512,
        endpoint || null
    );
    const ownerIconUrl = convertFileUrlToImageUrl(
        instance.ownerIconUrl,
        64,
        endpoint || null
    );
    const worldName = instance.worldName || t('explore.unknown_world');
    // 桌面 `openWorld` 的兜底：没有 worldId 时用位置串。
    const worldTarget = instance.worldId || instance.location;

    return (
        <article className="border-border bg-card flex min-w-0 flex-col overflow-hidden rounded-xl border">
            <button
                type="button"
                aria-label={t('explore.open_world')}
                onClick={() => onOpenWorld(worldTarget)}
                className="block w-full text-left"
            >
                <ExploreImage
                    url={worldThumbnailUrl}
                    name={worldName}
                    className="aspect-video w-full"
                    fallbackIcon={<GlobeIcon className="size-6" />}
                />
            </button>

            <div className="flex min-w-0 flex-col gap-1.5 p-3">
                <button
                    type="button"
                    aria-label={t('explore.open_world')}
                    onClick={() => onOpenWorld(worldTarget)}
                    className="mobile-pressable flex min-h-11 min-w-0 items-center rounded-lg text-left"
                >
                    <span className="truncate text-sm font-medium">
                        {worldName}
                    </span>
                </button>

                <button
                    type="button"
                    aria-label={t('explore.open_instance')}
                    onClick={() => onOpenInstance(instance.location)}
                    className="mobile-pressable flex min-w-0 flex-col gap-1.5 rounded-lg text-left"
                >
                    <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
                        <span className="flex items-center gap-1">
                            <UsersIcon className="size-3.5 shrink-0" />
                            {t('explore.occupants', {
                                count: instance.userCount,
                                capacity: instance.capacity
                            })}
                        </span>
                        {friendCount ? (
                            <span>
                                {t('explore.friends_count', {
                                    count: friendCount
                                })}
                            </span>
                        ) : null}
                    </span>

                    <span className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
                        {category ? (
                            <span className="border-border/70 bg-muted/70 flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5">
                                <TagIcon className="size-3" />
                                {category.name}
                            </span>
                        ) : null}
                        {region ? (
                            <span className="border-border/70 bg-muted/70 shrink-0 rounded border px-1 font-mono text-[10px] leading-none font-semibold">
                                {region}
                            </span>
                        ) : null}
                        {accessTypeLabel ? (
                            <span className="truncate">{accessTypeLabel}</span>
                        ) : null}
                        {instance.dominantLanguage ? (
                            <>
                                <span className="shrink-0">·</span>
                                <span className="shrink-0 uppercase">
                                    {instance.dominantLanguage}
                                </span>
                            </>
                        ) : null}
                    </span>

                    {instance.displayName ? (
                        <span className="truncate text-xs">
                            {instance.displayName}
                        </span>
                    ) : null}

                    {vibeLabels.length ? (
                        <span className="flex flex-wrap gap-1">
                            {vibeLabels.map((vibe) => (
                                <span
                                    key={vibe}
                                    className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[10px] leading-none"
                                >
                                    {vibe}
                                </span>
                            ))}
                        </span>
                    ) : null}
                </button>

                {instance.ownerName && (isGroupOwner || isUserOwner) ? (
                    <button
                        type="button"
                        aria-label={
                            isGroupOwner
                                ? t('explore.open_group')
                                : t('explore.open_user')
                        }
                        onClick={() =>
                            isGroupOwner
                                ? onOpenGroup(instance.ownerId)
                                : onOpenUser(instance.ownerId)
                        }
                        className="mobile-pressable text-muted-foreground flex min-h-11 min-w-0 items-center gap-1.5 rounded-lg text-left text-xs"
                    >
                        {ownerIconUrl ? (
                            <ExploreImage
                                url={ownerIconUrl}
                                name={instance.ownerName}
                                className="size-4 shrink-0 rounded-sm"
                                fallbackIcon={null}
                            />
                        ) : null}
                        <span className="truncate">{instance.ownerName}</span>
                    </button>
                ) : instance.ownerName ? (
                    <span className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                        <span className="truncate">{instance.ownerName}</span>
                    </span>
                ) : null}

                {userIcons.length ? (
                    <button
                        type="button"
                        aria-label={t('explore.open_users')}
                        onClick={() => setUsersOpen(true)}
                        className="mobile-pressable flex min-h-11 min-w-0 items-center gap-1 rounded-lg"
                    >
                        <span className="flex -space-x-1.5">
                            {userIcons.map((icon, index) => (
                                <ExploreImage
                                    key={`${icon}-${index}`}
                                    url={convertFileUrlToImageUrl(
                                        icon,
                                        64,
                                        endpoint || null
                                    )}
                                    name=""
                                    className="border-background size-5 rounded-full border-2"
                                    fallbackIcon={
                                        <UserIcon className="size-3" />
                                    }
                                />
                            ))}
                        </span>
                        {hiddenUserCount > 0 ? (
                            <span className="text-muted-foreground ml-1 text-xs tabular-nums">
                                +{hiddenUserCount}
                            </span>
                        ) : null}
                    </button>
                ) : null}
            </div>

            <BottomSheet
                open={usersOpen}
                title={t('explore.users_sheet_title')}
                closeLabel={t('common.close')}
                onClose={() => setUsersOpen(false)}
            >
                <div className="flex flex-col gap-3 px-2 pt-1">
                    {friendNames.length ? (
                        <div className="flex flex-col gap-1 text-sm">
                            <span className="font-medium">
                                {t('explore.friends_in_instance')}
                            </span>
                            {friendNames.map((name, index) => (
                                <span key={`${name}-${index}`}>{name}</span>
                            ))}
                        </div>
                    ) : null}
                    <div className="flex flex-wrap gap-2">
                        {instance.userIcons.map((icon, index) => (
                            <ExploreImage
                                key={`${icon}-${index}`}
                                url={convertFileUrlToImageUrl(
                                    icon,
                                    256,
                                    endpoint || null
                                )}
                                name=""
                                className="size-14 rounded-full"
                                fallbackIcon={<UserIcon className="size-5" />}
                            />
                        ))}
                    </div>
                </div>
            </BottomSheet>
        </article>
    );
}

/** 带失败兜底的图片（地址变了就重新给一次机会）。 */
function ExploreImage({
    url,
    name,
    className,
    fallbackIcon
}: {
    url: string;
    name: string;
    className: string;
    fallbackIcon: ReactNode;
}) {
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [url]);

    const showImage = Boolean(url) && !failed;
    return (
        <span
            className={cn(
                'bg-muted text-muted-foreground flex items-center justify-center overflow-hidden',
                className
            )}
        >
            {showImage ? (
                <img
                    src={url}
                    alt={name}
                    aria-label={name || undefined}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    onError={() => setFailed(true)}
                    className="size-full object-cover"
                />
            ) : (
                fallbackIcon
            )}
        </span>
    );
}
