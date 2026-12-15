import { ImageIcon, InfoIcon, UsersRoundIcon } from 'lucide-react';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import { AvatarInfoLine } from '@/components/feed/FeedAvatarInfoLine';
import { useAvatarImageInfo } from '@/components/feed/useAvatarImageInfo';
import { FadeInImage } from '@/components/media/FadeInImage';
import type { EntityRecord } from '@/domain/entities/shared';
import type { UserProfileEntity } from '@/domain/entities/user';
import { cn } from '@/lib/utils';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { Button } from '@/ui/shadcn/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import { useUserDialogThemeColors } from '../userDialogThemeContext';
import { INFO_DASH, UserDialogInfoCard } from './UserDialogInfoCard';

type OpenGroupDialog =
    (typeof import('@/services/dialogService'))['openGroupDialog'];

export type UserDialogRepresentedGroup = NonNullable<
    Awaited<
        ReturnType<
            typeof import('@/repositories/userProfileRepository').default.getRepresentedGroup
        >
    >
> & {
    id?: string;
    name?: string;
    iconUrl?: string;
    bannerUrl?: string;
    ownerId?: string;
    memberCount?: number;
    myMember?: EntityRecord;
    isRepresenting?: boolean;
    isSubscribedToAnnouncements?: boolean;
    visibility?: string;
    memberVisibility?: string;
    membershipStatus?: string;
};

type OpenImagePreview = (options?: Record<string, unknown>) => void;

export type UserDialogCurrentAvatarCardProps = {
    profile: UserProfileEntity;
    currentAvatarDisplayName: string;
    isCurrentUser: boolean;
    onOpenImagePreview: OpenImagePreview;
};

/**
 * 左栏第 2 张卡：正在使用的模型（模型名 + 标签 + 缩略图）。
 * 他人资料按老版机制推断：资料背景（模型封面）优先，其次资料头像。
 */
export function UserDialogCurrentAvatarCard({
    profile,
    currentAvatarDisplayName,
    isCurrentUser,
    onOpenImagePreview
}: UserDialogCurrentAvatarCardProps) {
    const { t } = useTranslation();
    const inferredBannerUrl =
        !isCurrentUser && profile?.bannerType === 'avatarBanner'
            ? (profile.bannerUrl ?? '')
            : '';
    const inferredIconUrl = isCurrentUser ? '' : (profile?.iconUrl ?? '');
    const bannerInfo = useAvatarImageInfo({ imageUrl: inferredBannerUrl });
    const iconInfo = useAvatarImageInfo({ imageUrl: inferredIconUrl });
    const inferredAvatar =
        bannerInfo.status === 'ready' && bannerInfo.ownerId
            ? {
                  imageUrl: inferredBannerUrl,
                  avatarName: bannerInfo.avatarName,
                  ownerId: bannerInfo.ownerId
              }
            : iconInfo.status === 'ready' && iconInfo.ownerId
              ? {
                    imageUrl: inferredIconUrl,
                    avatarName: iconInfo.avatarName,
                    ownerId: iconInfo.ownerId
                }
              : null;
    const selfImageUrl = isCurrentUser
        ? profile?.currentAvatarImageUrl ||
          profile?.currentAvatarThumbnailImageUrl ||
          ''
        : '';
    const avatarImageUrl = isCurrentUser
        ? selfImageUrl
        : inferredAvatar?.imageUrl;
    // 老版：拿不到模型图片时整块只显示破折号（名字取不到但有图时显示「未知模型」）。
    const avatarInfo = isCurrentUser
        ? selfImageUrl
            ? {
                  avatarName: currentAvatarDisplayName,
                  ownerId: '',
                  imageUrl: selfImageUrl
              }
            : null
        : inferredAvatar;
    const showInferredHint = !isCurrentUser && !inferredAvatar;
    // 老版「头像会盖住模型」提示图标用玩家主题的 iconColor（没有主题色时保持默认）。
    const themeColors = useUserDialogThemeColors();
    const themedIconStyle = themeColors?.iconColor
        ? { color: themeColors.iconColor }
        : undefined;

    return (
        <UserDialogInfoCard
            title={
                <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate">
                        {t('dialog.user.info.avatar_info')}
                    </span>
                    {showInferredHint ? (
                        <Tooltip>
                            <TooltipTrigger
                                render={
                                    <span className="inline-flex shrink-0 items-center">
                                        <InfoIcon
                                            className="size-3"
                                            style={themedIconStyle}
                                        />
                                    </span>
                                }
                            />
                            <TooltipContent side="right">
                                {t('dialog.user.info.icon_hides_avatar')}
                            </TooltipContent>
                        </Tooltip>
                    ) : null}
                </span>
            }
            contentClassName="gap-0"
        >
            {avatarInfo ? (
                <div className="flex min-w-0 items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                        <AvatarInfoLine
                            {...avatarInfo}
                            avatarTags={profile?.currentAvatarTags}
                            compact
                            userId={profile?.id}
                        />
                    </div>
                    {avatarImageUrl ? (
                        <button
                            type="button"
                            aria-label={
                                avatarInfo.avatarName ||
                                t('dialog.user.info.avatar_info')
                            }
                            className="bg-muted focus-visible:ring-ring/50 h-12 w-16 shrink-0 cursor-pointer overflow-hidden rounded-lg transition-[filter] outline-none hover:brightness-110 focus-visible:ring-3"
                            onClick={() =>
                                onOpenImagePreview({
                                    url: convertFileUrlToImageUrl(
                                        avatarImageUrl,
                                        1024
                                    ),
                                    title:
                                        avatarInfo.avatarName ||
                                        t('dialog.user.info.avatar_info')
                                })
                            }
                        >
                            <FadeInImage
                                src={convertFileUrlToImageUrl(
                                    avatarImageUrl,
                                    256
                                )}
                                alt=""
                                className="size-full object-cover"
                                fallback={
                                    <ImageIcon className="text-muted-foreground size-4 opacity-50" />
                                }
                            />
                        </button>
                    ) : null}
                </div>
            ) : (
                <span className="text-muted-foreground text-xs">
                    {INFO_DASH}
                </span>
            )}
        </UserDialogInfoCard>
    );
}

function buildRepresentedGroupSeedData(
    representedGroup: UserDialogRepresentedGroup
) {
    return {
        ...representedGroup,
        $memberId: representedGroup.id,
        id: representedGroup.groupId,
        myMember: {
            ...representedGroup.myMember,
            id: representedGroup.id,
            groupId: representedGroup.groupId,
            isRepresenting: Boolean(representedGroup.isRepresenting),
            isSubscribedToAnnouncements: Boolean(
                representedGroup.isSubscribedToAnnouncements
            ),
            visibility:
                representedGroup.visibility ||
                representedGroup.memberVisibility ||
                'visible',
            membershipStatus: representedGroup.membershipStatus || ''
        }
    };
}

export type UserDialogRepresentedGroupCardProps = {
    profileId: string | undefined;
    representedGroup: UserDialogRepresentedGroup | null;
    representedGroupStatus: string;
    openGroupDialog: OpenGroupDialog;
    onOpenImagePreview: OpenImagePreview;
};

/**
 * 左栏第 3 张卡：展示群组（群名 + 成员数 + 图标 + banner），整行点击进群组页。
 */
export function UserDialogRepresentedGroupCard({
    profileId,
    representedGroup,
    representedGroupStatus,
    openGroupDialog,
    onOpenImagePreview
}: UserDialogRepresentedGroupCardProps) {
    const { t } = useTranslation();
    const isLoading = representedGroupStatus === 'running';
    const group =
        representedGroup?.isRepresenting && representedGroup.groupId
            ? representedGroup
            : null;
    const iconUrl = representedGroup?.iconUrl ?? '';
    const bannerUrl = representedGroup?.bannerUrl ?? '';
    const memberCount = representedGroup?.memberCount;
    const hasMemberCount =
        typeof memberCount === 'number' && Number.isFinite(memberCount);
    const iconFallback = (
        <span className="bg-muted text-muted-foreground flex size-10 shrink-0 items-center justify-center rounded-lg">
            <UsersRoundIcon aria-hidden="true" className="size-4" />
        </span>
    );

    return (
        <UserDialogInfoCard
            title={t('dialog.user.info.represented_group')}
            contentClassName="gap-2"
        >
            {group ? (
                <div className="flex min-w-0 items-center gap-2.5">
                    <Button
                        type="button"
                        variant="ghost"
                        className="hover:text-foreground h-auto min-w-0 flex-1 justify-start p-0 text-left text-xs font-normal hover:bg-transparent"
                        onClick={() =>
                            openGroupDialog({
                                groupId: group.groupId,
                                title: group.name || undefined,
                                seedData: buildRepresentedGroupSeedData(group)
                            })
                        }
                    >
                        <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-medium">
                                {group.ownerId === profileId ? (
                                    <span
                                        role="img"
                                        className="mr-1"
                                        title={t('dialog.group.label.owner_2')}
                                        aria-label={t(
                                            'dialog.group.label.owner_2'
                                        )}
                                    >
                                        {'\u{1F451}'}
                                    </span>
                                ) : null}
                                {group.name || '—'}
                            </span>
                            {hasMemberCount ? (
                                <span className="text-muted-foreground block text-xs">
                                    ({memberCount})
                                </span>
                            ) : null}
                        </span>
                    </Button>
                    {iconUrl ? (
                        <button
                            type="button"
                            aria-label={
                                group.name ||
                                t('dialog.user.info.represented_group')
                            }
                            className="bg-muted focus-visible:ring-ring/50 block shrink-0 cursor-pointer overflow-hidden rounded-lg outline-none focus-visible:ring-3"
                            onClick={() =>
                                onOpenImagePreview({
                                    url: convertFileUrlToImageUrl(
                                        iconUrl,
                                        1024
                                    ),
                                    title: group.name || undefined
                                })
                            }
                        >
                            <FadeInImage
                                src={convertFileUrlToImageUrl(iconUrl, 128)}
                                alt=""
                                className="size-10 rounded-lg object-cover"
                                fallback={iconFallback}
                            />
                        </button>
                    ) : (
                        iconFallback
                    )}
                </div>
            ) : isLoading ? (
                <span className="text-muted-foreground text-xs">
                    {t('dialog.user.loading.loading')}
                </span>
            ) : (
                <span className="text-muted-foreground text-xs">
                    {INFO_DASH}
                </span>
            )}
            {bannerUrl ? (
                <button
                    type="button"
                    className="focus-visible:ring-ring/50 block h-20 w-full cursor-pointer overflow-hidden rounded-lg outline-none focus-visible:ring-3"
                    onClick={() =>
                        onOpenImagePreview({
                            url: convertFileUrlToImageUrl(bannerUrl, 1024),
                            title: representedGroup?.name || undefined
                        })
                    }
                >
                    <FadeInImage
                        src={convertFileUrlToImageUrl(bannerUrl, 512)}
                        alt=""
                        className="size-full object-cover"
                        fallback={null}
                    />
                </button>
            ) : null}
        </UserDialogInfoCard>
    );
}

export type UserDialogRailCardsProps = UserDialogCurrentAvatarCardProps &
    Omit<UserDialogRepresentedGroupCardProps, 'profileId'> & {
        profileId: string | undefined;
    };

/** 左栏资料头下面的两张卡：正在使用的模型 + 展示群组。 */
export function UserDialogRailCards({
    profile,
    currentAvatarDisplayName,
    isCurrentUser,
    onOpenImagePreview,
    profileId,
    representedGroup,
    representedGroupStatus,
    openGroupDialog
}: UserDialogRailCardsProps) {
    return (
        <div className={cn('flex min-w-0 flex-col gap-2 pt-2')}>
            <UserDialogCurrentAvatarCard
                profile={profile}
                currentAvatarDisplayName={currentAvatarDisplayName}
                isCurrentUser={isCurrentUser}
                onOpenImagePreview={onOpenImagePreview}
            />
            <UserDialogRepresentedGroupCard
                profileId={profileId}
                representedGroup={representedGroup}
                representedGroupStatus={representedGroupStatus}
                openGroupDialog={openGroupDialog}
                onOpenImagePreview={onOpenImagePreview}
            />
        </div>
    );
}

export const MemoUserDialogRailCards = memo(UserDialogRailCards);
