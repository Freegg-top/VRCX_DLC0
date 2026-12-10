/**
 * 探索实例卡片（旧版 `components/ExploreInstanceCard.vue` 的移植）。
 *
 * 逐条保留的旧版机制：
 * - 世界缩略图 / 世界名点击进世界对话框；
 * - 实例操作条 + 实例信息（新版 InstanceActionBar 同时覆盖旧版
 *   InstanceActionBar 与 InstanceInfo：加入 / 自我邀请 / 刷新 / 人数 / 好友数）；
 * - 分类（tooltip）、区域、访问类型、主要语言；
 * - 所有者（群组 / 用户）可点进对应对话框；
 * - 实例显示名；
 * - 用户头像栈 + 好友名 tooltip + 头像弹层（点开全屏看图）；
 * - 氛围（vibe）徽章。
 *
 * 显式放弃：分类**图标**。旧版图标来自 `instanceCategoryIcons[category.iconUrl]`，
 * 新版 `instanceCategories` 命令（`InstanceCreateOption`）只带 `id` / `name`，
 * 没有 iconUrl，所以这里用通用图标 + 分类名 tooltip 代替。
 */

import { ImageIcon, TagIcon } from 'lucide-react';
import { useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { InstanceActionBar } from '@/components/instances/InstanceActionBar';
import { RegionCodeBadge } from '@/components/location/RegionCodeBadge';
import { FadeInImage } from '@/components/media/FadeInImage';
import { cn } from '@/lib/utils';
import {
    openGroupDialog,
    openUserDialog,
    openWorldDialog
} from '@/services/dialogService';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { accessTypeLocaleKeyMap } from '@/shared/constants/accessType';
import {
    parseLocation,
    resolveRegion,
    translateAccessType
} from '@/shared/utils/location';
import { useModalStore } from '@/state/modalStore';
import { IntentTooltip } from '@/ui/hint-tooltip';
import { Badge } from '@/ui/shadcn/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';

import {
    exploreInstanceFriendCount,
    hiddenUserIconCount,
    visibleUserIcons,
    type ExploreInstanceRecord
} from '../exploreInstancesModel';

export type ExploreInstanceOption = {
    id: string;
    name: string;
};

export function ExploreInstanceCard({
    instance,
    friendNames,
    categories,
    vibes
}: {
    instance: ExploreInstanceRecord;
    friendNames: readonly string[];
    categories: readonly ExploreInstanceOption[];
    vibes: readonly ExploreInstanceOption[];
}) {
    const { t } = useTranslation();
    const [isUserIconsOpen, setIsUserIconsOpen] = useState(false);

    const parsedLocation = useMemo(
        () => parseLocation(instance.location),
        [instance.location]
    );
    const region = resolveRegion(parsedLocation);
    const accessTypeLabel = translateAccessType(
        parsedLocation.accessTypeName,
        t,
        accessTypeLocaleKeyMap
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
        512
    );
    const ownerIconUrl = convertFileUrlToImageUrl(instance.ownerIconUrl, 64);

    function openWorld() {
        openWorldDialog({
            worldId: instance.worldId || instance.location,
            title: instance.worldName,
            seedData: {
                name: instance.worldName,
                thumbnailUrl: instance.worldThumbnailUrl,
                imageUrl: instance.worldThumbnailUrl
            }
        });
    }

    function openOwner() {
        if (isGroupOwner) {
            openGroupDialog({
                groupId: instance.ownerId,
                title: instance.ownerName
            });
        } else if (isUserOwner) {
            openUserDialog({
                userId: instance.ownerId,
                title: instance.ownerName
            });
        }
    }

    function openUserIcon(icon: string) {
        setIsUserIconsOpen(false);
        useModalStore.getState().openImagePreview({
            url: convertFileUrlToImageUrl(icon, 512),
            title: instance.worldName
        });
    }

    const worldThumb = worldThumbnailUrl ? (
        <FadeInImage
            src={worldThumbnailUrl}
            alt={instance.worldName}
            loading="lazy"
            className="aspect-video w-full object-cover"
            fallback={
                <div className="bg-muted flex aspect-video w-full items-center justify-center">
                    <ImageIcon className="text-muted-foreground size-6" />
                </div>
            }
        />
    ) : (
        <div className="bg-muted flex aspect-video w-full items-center justify-center">
            <ImageIcon className="text-muted-foreground size-6" />
        </div>
    );

    const userIconStack = (
        <div className="flex cursor-pointer items-center">
            <div className="flex -space-x-1.5">
                {userIcons.map((icon, index) => (
                    <img
                        key={`${icon}-${index}`}
                        src={convertFileUrlToImageUrl(icon, 64)}
                        alt=""
                        loading="lazy"
                        className="border-background size-5 rounded-full border-2 object-cover"
                    />
                ))}
            </div>
            {hiddenUserCount > 0 ? (
                <span className="text-muted-foreground ml-1 text-xs">
                    +{hiddenUserCount}
                </span>
            ) : null}
        </div>
    );

    /** 可点击区域（旧版是 div + @click，这里补上键盘可达性）。 */
    function clickableProps(label: string, onClick: () => void) {
        return {
            role: 'button' as const,
            tabIndex: 0,
            'aria-label': label,
            onClick,
            onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
                if (
                    event.target === event.currentTarget &&
                    (event.key === 'Enter' || event.key === ' ')
                ) {
                    event.preventDefault();
                    onClick();
                }
            }
        };
    }

    return (
        <div className="border-border flex min-w-0 flex-col overflow-hidden rounded-md border text-sm">
            <div
                className="relative cursor-pointer"
                {...clickableProps(instance.worldName, openWorld)}
            >
                {worldThumb}
            </div>

            <div className="flex min-w-0 flex-1 flex-col gap-1 p-2">
                <div
                    className="cursor-pointer truncate font-medium"
                    title={instance.worldName}
                    {...clickableProps(instance.worldName, openWorld)}
                >
                    {instance.worldName}
                </div>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <InstanceActionBar
                        target={{
                            location: instance.location,
                            worldName: instance.worldName
                        }}
                        instance={instance}
                        friendCount={friendCount || undefined}
                    />
                </div>
                <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
                    {category ? (
                        <IntentTooltip
                            side="top"
                            content={category.name}
                            aria-label={category.name}
                        >
                            <span className="shrink-0">
                                <TagIcon className="size-3.5 leading-none" />
                            </span>
                        </IntentTooltip>
                    ) : null}
                    {region ? <RegionCodeBadge region={region} /> : null}
                    <span className="truncate">{accessTypeLabel}</span>
                    {instance.dominantLanguage ? (
                        <>
                            <span className="shrink-0">·</span>
                            <span className="shrink-0 uppercase">
                                {instance.dominantLanguage}
                            </span>
                        </>
                    ) : null}
                </div>
                {instance.ownerName ? (
                    <div
                        className={cn(
                            'text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs',
                            (isGroupOwner || isUserOwner) &&
                                'cursor-pointer hover:underline'
                        )}
                        {...(isGroupOwner || isUserOwner
                            ? clickableProps(instance.ownerName, openOwner)
                            : {})}
                    >
                        {ownerIconUrl ? (
                            <img
                                src={ownerIconUrl}
                                alt=""
                                loading="lazy"
                                className="size-4 shrink-0 rounded-sm object-cover"
                            />
                        ) : null}
                        <span className="truncate">{instance.ownerName}</span>
                    </div>
                ) : null}
                {instance.displayName ? (
                    <div
                        className="truncate text-xs"
                        title={instance.displayName}
                    >
                        {instance.displayName}
                    </div>
                ) : null}
                {userIcons.length ? (
                    <Popover
                        open={isUserIconsOpen}
                        onOpenChange={setIsUserIconsOpen}
                    >
                        <PopoverTrigger
                            render={<div className="w-fit pt-0.5" />}
                        >
                            {friendNames.length && !isUserIconsOpen ? (
                                <IntentTooltip
                                    side="top"
                                    content={
                                        <div className="flex flex-col">
                                            {friendNames.map((name, index) => (
                                                <span key={`${name}-${index}`}>
                                                    {name}
                                                </span>
                                            ))}
                                        </div>
                                    }
                                >
                                    {userIconStack}
                                </IntentTooltip>
                            ) : (
                                userIconStack
                            )}
                        </PopoverTrigger>
                        <PopoverContent
                            side="top"
                            className="w-auto max-w-[32.5rem] p-3"
                        >
                            <div className="flex flex-col gap-3">
                                <div className="flex flex-wrap gap-2">
                                    {instance.userIcons.map((icon, index) => (
                                        <button
                                            key={`${icon}-${index}`}
                                            type="button"
                                            className="size-24 cursor-pointer overflow-hidden rounded-full hover:opacity-80"
                                            aria-label={t(
                                                'accessibility.preview_image',
                                                { item: instance.worldName }
                                            )}
                                            onClick={() => openUserIcon(icon)}
                                        >
                                            <img
                                                src={convertFileUrlToImageUrl(
                                                    icon,
                                                    256
                                                )}
                                                alt=""
                                                loading="lazy"
                                                className="size-full rounded-full object-cover"
                                            />
                                        </button>
                                    ))}
                                </div>
                                {friendNames.length ? (
                                    <div className="flex flex-col text-sm">
                                        <span className="font-medium">
                                            {t(
                                                'view.explore_instances.friends_in_instance'
                                            )}
                                        </span>
                                        {friendNames.map((name, index) => (
                                            <span key={`${name}-${index}`}>
                                                {name}
                                            </span>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                        </PopoverContent>
                    </Popover>
                ) : null}
                {vibeLabels.length ? (
                    <div className="flex flex-wrap gap-1">
                        {vibeLabels.map((vibe) => (
                            <Badge
                                key={vibe}
                                variant="secondary"
                                className="px-1.5 py-0 text-[10px]"
                            >
                                {vibe}
                            </Badge>
                        ))}
                    </div>
                ) : null}
            </div>
        </div>
    );
}
