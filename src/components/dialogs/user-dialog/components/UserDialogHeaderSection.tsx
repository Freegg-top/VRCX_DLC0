import type { TFunction } from 'i18next';
import {
    ClockIcon,
    CopyIcon,
    ExternalLinkIcon,
    GemIcon,
    GlobeIcon,
    UserPlusIcon,
    UserRoundIcon
} from 'lucide-react';
import {
    isValidElement,
    type ComponentType,
    type CSSProperties,
    type ReactNode,
    useLayoutEffect,
    useRef
} from 'react';
import { useTranslation } from 'react-i18next';

import { useLanguageNames } from '@/components/language/useLanguageNames';
import { UserStatusDot } from '@/components/UserStatusDot';
import type { UserBadgeRecord } from '@/domain/entities/user';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { cn } from '@/lib/utils';
import type { RecentActionType } from '@/services/recentActionService';
import { useResolvedThemeMode } from '@/services/themeService';
import { OWNER_USER_ID } from '@/shared/constants/user';
import { Button } from '@/ui/shadcn/button';
import { CardTitle } from '@/ui/shadcn/card';
import { Separator } from '@/ui/shadcn/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import {
    EntityFactAction,
    EntityFactList,
    EntityFactRow,
    EntityFactValue,
    EntityLinkFactRow,
    EntityOverviewCard
} from '../../EntityDialogScaffold';
import { resolveProfileThemeColors } from '../profileThemeColors';
import { useProfileDecorationPlayback } from '../useProfileDecorationPlayback';
import { useProfileThemeDisplayPreferences } from '../useProfileThemeDisplayPreferences';
import type {
    resolveFriendRequestState,
    resolvePlatformMeta
} from '../userDialogContentHelpers';
import {
    normalizeProfileAppearanceColor,
    resolveProfileDecorationAssetUrls,
    type UserDialogProfileAppearance,
    type UserDialogProfileAppearanceVisibility
} from '../userDialogProfileAppearance';
import {
    formatStatsDuration,
    normalizePreviousDisplayNames
} from '../userDialogRows';
import { PreviousDisplayNamesBadge } from '../UserDialogViewParts';
import { deriveUserRelationshipBadges } from '../userRelationshipBadges';
import type {
    AvatarOverrideState,
    ExtendedModerationState,
    ModerationState
} from '../useUserDialogModerationState';
import { useUserDialogProfileBackground } from '../useUserDialogProfileBackground';
import type { UserDialogProfileRecord } from '../useUserDialogProfileResource';
import type {
    AvatarOverrideType,
    ExtendedModerationType,
    ModerationType
} from '../useUserModerationActions';
import { UserDialogHeaderActions } from './UserDialogHeaderActions';
import {
    hasRenderableUserProfileBadges,
    UserDialogHeaderAttributes,
    UserDialogHeaderFlags,
    UserDialogHeaderMediaBadges
} from './UserDialogHeaderBadges';
import { UserDialogHeaderMedia } from './UserDialogHeaderMedia';
import { UserDialogProfileDecorationImage } from './UserDialogProfileDecorationImage';

const displayNameMaxFontSizePx = 18;
const displayNameMinFontSizePx = 12;

// 名牌 / 资料特效装扮压在名字上时给名字加的轻微文字阴影（Tailwind 任意值工具类）。
// 只在有装扮时套用：没有任何装扮的名字保持原样。
// 要直接挂在承载名字的元素上：浏览器默认样式给 <button> 设了 text-shadow: none，
// 挂在名字行容器上的话，按钮里的名字继承不到。
const decoratedNameShadowClassName =
    'text-shadow-[0_1px_2px_rgba(0,0,0,0.55),0_0_3px_rgba(0,0,0,0.35)]';
// 只有资料特效、没有名牌时，名字用的是主题的文字色：浅色主题下是深色字，配黑色阴影
// 会发糊，改成浅色光晕把它从特效图上衬出来。有名牌时文字固定是白色，两种主题都用上面的黑色阴影。
const decoratedNameLightGlowClassName =
    'text-shadow-[0_1px_2px_rgba(255,255,255,0.75),0_0_3px_rgba(255,255,255,0.65)]';
// 有名牌时名字固定是白色：给名字加一圈贴字的深色描边 + 多层深色阴影，把白字从浅色名牌上衬出来。
// 只描字、完全没有整块衬底 —— 名牌自己的图案 / 高光（尤其左端）不再被盖掉一块；
// 名牌图片本身的大小 / 位置 / 圆角不变。
const nameplateNameOutlineClassName =
    'text-shadow-[0_0_1px_rgba(0,0,0,0.75),0_1px_2px_rgba(0,0,0,0.6),0_0_4px_rgba(0,0,0,0.45)] [-webkit-text-stroke:0.06em_rgba(0,0,0,0.35)] [paint-order:stroke_fill]';

function AutoFitDisplayName({ text }: { text: string }) {
    const textRef = useRef<HTMLSpanElement>(null);

    useLayoutEffect(() => {
        const element = textRef.current;
        if (!element) {
            return undefined;
        }

        const updateFontSize = () => {
            element.style.fontSize = `${displayNameMaxFontSizePx}px`;
            const availableWidth = element.clientWidth;
            const requiredWidth = element.scrollWidth;
            if (
                !availableWidth ||
                !requiredWidth ||
                requiredWidth <= availableWidth
            ) {
                return;
            }

            const fontSize = Math.max(
                displayNameMinFontSizePx,
                Math.floor(
                    (displayNameMaxFontSizePx * availableWidth) / requiredWidth
                )
            );
            element.style.fontSize = `${fontSize}px`;
        };

        updateFontSize();
        if (typeof ResizeObserver === 'function') {
            const resizeObserver = new ResizeObserver(updateFontSize);
            resizeObserver.observe(element);
            return () => resizeObserver.disconnect();
        }

        window.addEventListener('resize', updateFontSize);
        return () => window.removeEventListener('resize', updateFontSize);
    }, [text]);

    return (
        <span
            ref={textRef}
            // 与外层按钮同理：裁切框放宽 3px 并用反向边距抵消，第一个字的左边不被切掉
            className="-mx-[3px] min-w-0 flex-1 truncate px-[3px]"
        >
            {text}
        </span>
    );
}

function linearGradientStyle(
    angle: number,
    start: string,
    end: string
): CSSProperties | undefined {
    if (!start || !end) {
        return undefined;
    }
    return {
        backgroundImage: `linear-gradient(${angle}deg, ${start}, ${end})`
    };
}

export interface UserHeaderModel {
    actionStatus: string;
    appearanceVisibility: UserDialogProfileAppearanceVisibility;
    avatarOverrideState: AvatarOverrideState;
    bioLinks: string[];
    bannerColor: string;
    bannerFallbackUrl: string;
    canInviteFromCurrentLocation: boolean;
    currentAvatarTarget: string;
    currentUserAccountStanding: string;
    currentUserBoopingEnabled: boolean;
    detail: string;
    extendedModerationState: ExtendedModerationState;
    fallbackAvatarTarget: string;
    estimatedOnlineDurationMs?: number;
    /**
     * 在线起点只是**下界**（只知道「现在在线」，起点是第一次看到他在线的时刻）。
     * 为 true 时标题行改用「至少已在线 X」，否则保持「已在线约 X」。
     */
    onlineSinceLowerBound?: boolean;
    friendNumber?: number | string;
    /** 「重编序号」开关（当前会话账号）：决定 #N 徽标的悬停提示。 */
    friendNumberRemap: boolean;
    friendRequestState: ReturnType<typeof resolveFriendRequestState>;
    imageUrl: string;
    isCurrentUser: boolean;
    isFriend: boolean;
    isWatched: boolean;
    watchStatus: 'idle' | 'loading' | 'ready';
    loadStatus: string;
    moderationState: ModerationState;
    platform: ReturnType<typeof resolvePlatformMeta>;
    PlatformIcon: ComponentType | null;
    previousDisplayNames: ReturnType<typeof normalizePreviousDisplayNames>;
    profile: UserDialogProfileRecord;
    profileAppearance: UserDialogProfileAppearance;
    profileIconUrl: string;
    profileLanguages: { key: string; value: string }[];
    profileTitle: string;
    pronounsText?: string;
    recentDialogShortcut: (actionType: RecentActionType) => ReactNode;
    statusDotClassName: string;
    statusStateText: string;
    username: string;
    userUrl: string;
}

export interface UserHeaderCommands {
    onAvatarOverride: (type: AvatarOverrideType) => void;
    onBoop: () => void;
    onCopyDisplayName: (displayName: string) => void;
    onCopyUserId: () => void;
    onCopyUsername?: () => void;
    onCopyUserUrl: () => void;
    onCopyLink: (url: string) => void;
    onOpenLink: (url: string) => void;
    onEditMemo: () => void;
    onEditSelfProfile: () => void;
    onEditSelfStatus: () => void;
    onExtendedModeration: (
        type: ExtendedModerationType,
        enabled: boolean
    ) => void;
    onFriendRequest: (action: string) => void;
    onGroupModeration: () => void;
    onImageClick: () => void;
    onInvite: () => void;
    onInviteMessage: () => void;
    onInviteRequest: () => void;
    onInviteRequestMessage: () => void;
    onInviteToGroup: () => void;
    onModeration: (type: ModerationType, enabled: boolean) => void;
    onOpenDiscordProfile: (discordId: string) => void | Promise<void>;
    onOpenFallbackAvatar: () => void;
    onOpenImagePreview: (options?: Record<string, unknown>) => void;
    onOpenUserIcon: () => void;
    onOpenUserUrl: () => void;
    onRefresh: () => void;
    onReportUser: () => void;
    onShowVrchatAccount: () => void;
    onShowAvatarAuthor: () => void;
    onShowInstanceHistory: () => void;
    onToggleBadgeShowcased: (
        badge: UserBadgeRecord,
        showcased: boolean
    ) => void;
    onToggleBadgeVisibility: (badge: UserBadgeRecord, hidden: boolean) => void;
    onToggleSelfAgeVerification: () => void;
    onToggleSelfAvatarCopying: () => void;
    onToggleSelfBooping: () => void;
    onToggleSelfDiscordConnections: () => void;
    onToggleSelfSharedConnections: () => void;
    onToggleWatch: () => void;
    onUnfriend: () => void;
}

function preferenceLabel(value: boolean, t: TFunction) {
    return value
        ? t('dialog.user.info.avatar_cloning_allow')
        : t('dialog.user.info.avatar_cloning_deny');
}

function HeaderRowIcon({
    icon,
    className,
    color
}: {
    icon: ReactNode;
    className?: string;
    color?: string;
}) {
    return (
        <span
            style={color ? { color } : undefined}
            className={cn(
                'flex size-4 shrink-0 items-center justify-center opacity-70 [&_svg]:size-3.5',
                className
            )}
        >
            {icon}
        </span>
    );
}

function HeaderMetaRow({
    icon,
    iconColor,
    align = 'start',
    children
}: {
    icon?: ReactNode;
    iconColor?: string;
    /**
     * `start`（默认）：图标槽对齐第一行文字，内容换行时图标不会跑到两行中间；
     * `center`：内容本身是带内边距的徽标（曾用名）时用，图标跟徽标居中。
     */
    align?: 'start' | 'center';
    children: ReactNode;
}) {
    return (
        <div
            className={cn(
                'flex min-w-0 gap-2',
                align === 'center' ? 'items-center' : 'items-start'
            )}
        >
            {icon ? <HeaderRowIcon icon={icon} color={iconColor} /> : null}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-0.5">
                {children}
            </div>
        </div>
    );
}

function HeaderPreferenceRow({
    checked,
    disabled,
    label,
    onToggle
}: {
    checked: boolean;
    disabled: boolean;
    label: ReactNode;
    onToggle?: () => void;
}) {
    const { t } = useTranslation();
    const value = preferenceLabel(checked, t);

    if (!onToggle) {
        return <EntityFactRow label={label} value={value} />;
    }

    return (
        <EntityFactRow label={label}>
            <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={checked}
                disabled={disabled}
                onClick={onToggle}
                className="text-muted-foreground hover:text-foreground h-auto min-w-0 px-1 py-0 text-xs"
            >
                <span className="min-w-0 truncate text-right">{value}</span>
            </Button>
        </EntityFactRow>
    );
}

function UserDialogHeaderFacts({
    factsModel: model,
    factsCommands: commands
}: {
    factsModel: Pick<
        UserHeaderModel,
        'actionStatus' | 'bioLinks' | 'isCurrentUser' | 'profile' | 'username'
    >;
    factsCommands: Pick<
        UserHeaderCommands,
        | 'onCopyUsername'
        | 'onCopyLink'
        | 'onOpenLink'
        | 'onOpenDiscordProfile'
        | 'onToggleSelfAgeVerification'
        | 'onToggleSelfAvatarCopying'
        | 'onToggleSelfBooping'
        | 'onToggleSelfDiscordConnections'
        | 'onToggleSelfSharedConnections'
    >;
}) {
    const { t } = useTranslation();
    const {
        actionStatus = 'idle',
        bioLinks,
        isCurrentUser,
        profile = {},
        username
    } = model;
    const {
        onCopyUsername,
        onCopyLink,
        onOpenLink,
        onOpenDiscordProfile,
        onToggleSelfAgeVerification,
        onToggleSelfAvatarCopying,
        onToggleSelfBooping,
        onToggleSelfDiscordConnections,
        onToggleSelfSharedConnections
    } = commands;
    const actionsDisabled = actionStatus !== 'idle';
    const discordId =
        typeof profile.discordId === 'string' ? profile.discordId : '';

    return (
        <EntityFactList className="border-stroke-subtle border-t pt-3">
            {isCurrentUser ? (
                <>
                    <HeaderPreferenceRow
                        label={t('dialog.user.info.avatar_cloning')}
                        checked={Boolean(profile.allowAvatarCopying)}
                        disabled={actionsDisabled}
                        onToggle={onToggleSelfAvatarCopying}
                    />
                    <HeaderPreferenceRow
                        label={t('dialog.user.info.booping')}
                        checked={profile.isBoopingEnabled !== false}
                        disabled={actionsDisabled}
                        onToggle={onToggleSelfBooping}
                    />
                    <HeaderPreferenceRow
                        label={t('dialog.user.info.show_mutual_friends')}
                        checked={!profile.hasSharedConnectionsOptOut}
                        disabled={actionsDisabled}
                        onToggle={onToggleSelfSharedConnections}
                    />
                    {profile.ageVerified === true ? (
                        <HeaderPreferenceRow
                            label={t('dialog.user.info.show_age_verification')}
                            checked={profile.ageVerificationStatus === '18+'}
                            disabled={actionsDisabled}
                            onToggle={onToggleSelfAgeVerification}
                        />
                    ) : null}
                    <HeaderPreferenceRow
                        label={t('dialog.user.info.show_discord_connections')}
                        checked={!profile.hasDiscordFriendsOptOut}
                        disabled={actionsDisabled}
                        onToggle={onToggleSelfDiscordConnections}
                    />
                </>
            ) : null}
            {username ? (
                <EntityFactRow label={t('dialog.user.info.username')}>
                    <EntityFactValue display={username} title={username}>
                        {onCopyUsername ? (
                            <EntityFactAction
                                label={t('common.actions.copy')}
                                icon={CopyIcon}
                                onClick={onCopyUsername}
                            />
                        ) : null}
                    </EntityFactValue>
                </EntityFactRow>
            ) : null}
            {discordId ? (
                <EntityFactRow label="Discord">
                    <EntityFactValue
                        display={t('common.actions.open')}
                        mono={false}
                    >
                        <EntityFactAction
                            label={t('dialog.user.tags.open_in_discord')}
                            icon={ExternalLinkIcon}
                            onClick={() => onOpenDiscordProfile(discordId)}
                        />
                    </EntityFactValue>
                </EntityFactRow>
            ) : null}
            {bioLinks.map((link) => (
                <EntityLinkFactRow
                    key={link}
                    link={link}
                    onOpen={onOpenLink}
                    onCopy={onCopyLink}
                />
            ))}
        </EntityFactList>
    );
}

export function UserDialogHeaderSection({
    headerModel: model,
    headerCommands: commands
}: {
    headerModel: UserHeaderModel;
    headerCommands: UserHeaderCommands;
}) {
    const { t } = useTranslation();
    const { languageName, languageDetail } = useLanguageNames();
    const resolvedThemeMode = useResolvedThemeMode();
    // 机器级展示偏好：VRC+ 资料主题配色开关（旧版在「设置 → 界面」）。
    const { displayThemes } = useProfileThemeDisplayPreferences();
    const isDarkTheme = resolvedThemeMode === 'dark';
    const {
        actionStatus = 'idle',
        appearanceVisibility,
        avatarOverrideState,
        bioLinks,
        bannerColor,
        bannerFallbackUrl,
        canInviteFromCurrentLocation,
        currentAvatarTarget,
        currentUserAccountStanding,
        currentUserBoopingEnabled,
        detail,
        extendedModerationState,
        fallbackAvatarTarget,
        estimatedOnlineDurationMs,
        onlineSinceLowerBound,
        friendNumber,
        friendNumberRemap,
        friendRequestState,
        imageUrl,
        isCurrentUser,
        isFriend,
        isWatched,
        watchStatus,
        loadStatus,
        moderationState,
        platform,
        PlatformIcon,
        previousDisplayNames,
        profile,
        profileAppearance,
        profileIconUrl,
        profileLanguages,
        profileTitle,
        pronounsText,
        recentDialogShortcut,
        statusDotClassName,
        statusStateText,
        username
    } = model;
    const {
        onAvatarOverride,
        onBoop,
        onCopyDisplayName,
        onCopyUsername,
        onCopyLink,
        onOpenLink,
        onEditMemo,
        onEditSelfProfile,
        onEditSelfStatus,
        onExtendedModeration,
        onFriendRequest,
        onGroupModeration,
        onImageClick,
        onInvite,
        onInviteMessage,
        onInviteRequest,
        onInviteRequestMessage,
        onInviteToGroup,
        onModeration,
        onOpenDiscordProfile,
        onOpenFallbackAvatar,
        onOpenImagePreview,
        onOpenUserIcon,
        onRefresh,
        onReportUser,
        onShowVrchatAccount,
        onShowAvatarAuthor,
        onShowInstanceHistory,
        onToggleBadgeShowcased,
        onToggleBadgeVisibility,
        onToggleSelfAgeVerification,
        onToggleSelfAvatarCopying,
        onToggleSelfBooping,
        onToggleSelfDiscordConnections,
        onToggleSelfSharedConnections,
        onToggleWatch,
        onUnfriend
    } = commands;
    const actionMenuModel = {
        actionStatus,
        avatarOverrideState,
        canInviteFromCurrentLocation,
        currentAvatarTarget,
        currentUserAccountStanding,
        currentUserBoopingEnabled,
        extendedModerationState,
        fallbackAvatarTarget,
        friendRequestState,
        isCurrentUser,
        isFriend,
        isWatched,
        watchStatus,
        loadStatus,
        moderationState,
        profile,
        recentDialogShortcut
    };
    const actionMenuCommands = {
        onAvatarOverride,
        onBoop,
        onEditMemo,
        onEditSelfProfile,
        onEditSelfStatus,
        onExtendedModeration,
        onFriendRequest,
        onGroupModeration,
        onInvite,
        onInviteMessage,
        onInviteRequest,
        onInviteRequestMessage,
        onInviteToGroup,
        onModeration,
        onOpenFallbackAvatar,
        onRefresh,
        onReportUser,
        onShowVrchatAccount,
        onShowAvatarAuthor,
        onShowInstanceHistory,
        onToggleWatch,
        onUnfriend
    };
    const factsModel = {
        actionStatus,
        bioLinks,
        isCurrentUser,
        profile,
        username
    };
    const factsCommands = {
        onCopyUsername,
        onCopyLink,
        onOpenLink,
        onOpenDiscordProfile,
        onToggleSelfAgeVerification,
        onToggleSelfAvatarCopying,
        onToggleSelfBooping,
        onToggleSelfDiscordConnections,
        onToggleSelfSharedConnections
    };
    const hasTitleMeta = Boolean(profileLanguages?.length);
    // 代词已经挪到名字正下方（老版位置），身份行只剩曾用名。
    const hasIdentityMeta = previousDisplayNames.length > 0;
    const statusDescriptionText =
        typeof profile.statusDescription === 'string'
            ? profile.statusDescription
            : '';
    // 社交状态行（老版口径）：有状态签名显示签名，没有就显示状态文字。
    const statusLineText = statusDescriptionText || statusStateText;
    const canEditSelfStatus = Boolean(isCurrentUser && onEditSelfStatus);
    const estimatedOnlineForText = estimatedOnlineDurationMs
        ? formatStatsDuration(estimatedOnlineDurationMs)
        : '';
    const hasProfileBadges = hasRenderableUserProfileBadges(profile);
    const isOwner = profile.id === OWNER_USER_ID;
    // 背景铺在整张资料页上（UserDialogTabbedView），这里只取同一份结果决定卡片底色
    // （有背景 → 80% 卡片底色；无背景 → 组件默认的实底）。
    const profileBackgroundStyle = useUserDialogProfileBackground(
        profile,
        appearanceVisibility.profileBackground
    );
    // 旧版：displayVRCProfileThemes 关闭时完全不套用主题配色（保持默认外观）。
    const profileThemeColors = displayThemes
        ? resolveProfileThemeColors(profile, isDarkTheme)
        : null;
    const profileSubtextColor = profileThemeColors?.subtextColor || undefined;
    const profileIconColor = profileThemeColors?.iconColor || undefined;
    // 代词 / 社交状态行不在弱化色容器里，主题副文字色要自己套。
    const subtextStyle = profileSubtextColor
        ? { color: profileSubtextColor }
        : undefined;
    const nameplateEffect = appearanceVisibility.nameplateEffect
        ? profileAppearance.nameplateEffect
        : undefined;
    const nameplateGradientStart = normalizeProfileAppearanceColor(
        nameplateEffect?.metadata?.gradientStart
    );
    const nameplateGradientEnd = normalizeProfileAppearanceColor(
        nameplateEffect?.metadata?.gradientEnd
    );
    const nameplateStyle = linearGradientStyle(
        90,
        nameplateGradientStart,
        nameplateGradientEnd
    );
    const nameplateAssets = resolveProfileDecorationAssetUrls(nameplateEffect);
    const hasNameplateAppearance = Boolean(
        nameplateStyle ||
        nameplateAssets.animatedUrl ||
        nameplateAssets.staticUrl
    );
    // 资料特效是一张盖在资料头上部的动画图，会压在名字上；和名牌一样只取
    // 「真的渲染得出来」的情况（装扮被隐藏或没有素材时名字保持原样）。
    const profileEffectAssets = resolveProfileDecorationAssetUrls(
        appearanceVisibility.profileEffect
            ? profileAppearance.profileEffect
            : undefined
    );
    const hasProfileEffectAppearance = Boolean(
        profileEffectAssets.animatedUrl || profileEffectAssets.staticUrl
    );
    const hasDecoratedName =
        hasNameplateAppearance || hasProfileEffectAppearance;
    const decoratedNameClassName = !hasDecoratedName
        ? undefined
        : hasNameplateAppearance
          ? nameplateNameOutlineClassName
          : isDarkTheme
            ? decoratedNameShadowClassName
            : decoratedNameLightGlowClassName;
    const copyableDisplayName = String(
        profile.displayName || profile.username || ''
    ).trim();
    const showIncomingRequestBanner =
        !isCurrentUser && !isFriend && friendRequestState.incoming;
    const relationshipBadges = isCurrentUser
        ? []
        : deriveUserRelationshipBadges({
              isFriend,
              isWatched,
              friendRequestState,
              moderationState,
              avatarOverrideState,
              extendedModerationState
          }).filter(
              (badge) =>
                  !showIncomingRequestBanner || badge !== 'request-received'
          );
    const hasHeaderMedia = Boolean(
        bannerColor || imageUrl || bannerFallbackUrl || profileIconUrl
    );
    const collapseHeaderMedia =
        !hasHeaderMedia && (loadStatus === 'ready' || loadStatus === 'error');
    const fallbackInitial = Array.from(copyableDisplayName)[0] ?? '';
    const decorationPlayback = useProfileDecorationPlayback(profile.id ?? '');
    return (
        <EntityOverviewCard
            // 悬停重播装饰动画（上游）：8 秒片头播完后只有悬停才再播。
            {...decorationPlayback.hoverProps}
            className={cn(
                'relative isolate overflow-hidden',
                // 有背景时按老版 `--profile-card` 口径用 80% 卡片底色（与资料页其它卡片一致），
                // 不用透明：资料头这几行文字直接压在背景上会读不清。
                profileBackgroundStyle && 'bg-card/80'
            )}
            media={
                <UserDialogHeaderMedia
                    key={profile.id}
                    bannerAlt={profile.displayName || profile.id || 'User'}
                    bannerColor={bannerColor}
                    bannerFallbackUrl={bannerFallbackUrl}
                    bannerUrl={imageUrl}
                    collapsed={collapseHeaderMedia}
                    fallbackInitial={fallbackInitial.toUpperCase()}
                    iconFrame={
                        appearanceVisibility.avatarFrame
                            ? profileAppearance.iconFrame
                            : undefined
                    }
                    iconFrameAnimated={decorationPlayback.active}
                    onBannerClick={onImageClick}
                    onOpenUserIcon={onOpenUserIcon}
                    userIconLabel={t('dialog.user.action.open_user_icon')}
                    userIconUrl={profileIconUrl}
                />
            }
        >
            <UserDialogProfileDecorationImage
                item={
                    appearanceVisibility.profileEffect
                        ? profileAppearance.profileEffect
                        : undefined
                }
                animated={decorationPlayback.active}
                className="absolute inset-x-0 top-0 z-20 aspect-[4/5] overflow-hidden rounded-t-lg"
                imageClassName="object-cover"
            />
            {/* 身份块：名字行 → 代词 → 社交状态行（老版 UserSummaryHeader 的顺序）。 */}
            {/* 名字之后的每一行统一 6px 行距；状态圆点 / 关系徽标 / 属性排 / 曾用名 / */}
            {/* 语言都走同一个图标槽（16px + 8px），文字左边界对齐。 */}
            <div className="flex min-w-0 flex-col gap-1.5">
                <div className="flex min-w-0 items-center gap-2">
                    <div
                        style={nameplateStyle}
                        className="relative isolate -ml-1.5 min-h-9 min-w-0 flex-1 overflow-hidden rounded-md"
                    >
                        <UserDialogProfileDecorationImage
                            item={nameplateEffect}
                            animated={decorationPlayback.active}
                            className="absolute inset-0 z-0"
                            imageClassName="object-cover"
                            staticResolution={256}
                        />
                        <CardTitle
                            className={cn(
                                'relative z-10 flex min-h-9 min-w-0 items-center gap-x-2 px-1.5 py-1 text-lg leading-tight',
                                hasNameplateAppearance && 'text-white'
                            )}
                        >
                            {copyableDisplayName ? (
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                className={cn(
                                                    // 裁切框左右各放宽 3px、再用反向边距抵消（文字位置不变）：
                                                    // 省略号的裁切边缘原来正好压在第一个字的笔画上，
                                                    // 伪粗体与描边超出字身的那一点会被竖着切掉，名字第一个字左边就缺一块。
                                                    '-mx-[3px] h-auto min-w-0 flex-1 shrink justify-start overflow-hidden px-[3px] py-0 text-left text-lg leading-tight font-semibold shadow-none hover:bg-transparent hover:text-inherit hover:shadow-none dark:hover:bg-transparent',
                                                    decoratedNameClassName
                                                )}
                                                onClick={() =>
                                                    onCopyDisplayName(
                                                        copyableDisplayName
                                                    )
                                                }
                                            >
                                                <AutoFitDisplayName
                                                    text={profileTitle}
                                                />
                                            </Button>
                                        }
                                    />
                                    <TooltipContent>
                                        {t('common.actions.copy')}
                                    </TooltipContent>
                                </Tooltip>
                            ) : (
                                <span
                                    className={cn(
                                        '-mx-[3px] min-w-0 truncate px-[3px]',
                                        decoratedNameClassName
                                    )}
                                    title={profileTitle}
                                >
                                    {profileTitle}
                                </span>
                            )}
                            {isOwner ? (
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <span
                                                className="owner-badge"
                                                role="img"
                                                aria-label={t(
                                                    'dialog.user.badges.developer',
                                                    {
                                                        defaultValue:
                                                            'VRCX_DLC0 Developer'
                                                    }
                                                )}
                                            >
                                                <GemIcon aria-hidden="true" />
                                            </span>
                                        }
                                    />
                                    <TooltipContent>
                                        {t('dialog.user.badges.developer', {
                                            defaultValue: 'VRCX_DLC0 Developer'
                                        })}
                                    </TooltipContent>
                                </Tooltip>
                            ) : null}
                        </CardTitle>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                        <UserDialogHeaderActions
                            actionMenuModel={actionMenuModel}
                            actionMenuCommands={actionMenuCommands}
                        />
                    </div>
                </div>
                {pronounsText ? (
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                <span
                                    className="text-muted-foreground w-fit max-w-full cursor-default truncate font-mono text-xs leading-snug"
                                    style={subtextStyle}
                                >
                                    {pronounsText}
                                </span>
                            }
                        />
                        <TooltipContent>
                            {t('dialog.user.pronouns')}
                        </TooltipContent>
                    </Tooltip>
                ) : null}
                {statusLineText ? (
                    <Tooltip>
                        <TooltipTrigger
                            render={
                                canEditSelfStatus ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        className="text-muted-foreground hover:text-foreground h-auto w-full min-w-0 items-start justify-start gap-2 p-0 text-left text-xs font-normal whitespace-normal hover:bg-transparent"
                                        onClick={onEditSelfStatus}
                                    >
                                        <span className="flex size-4 shrink-0 items-center justify-center">
                                            <UserStatusDot
                                                aria-label={
                                                    statusStateText || undefined
                                                }
                                                role={
                                                    statusStateText
                                                        ? 'img'
                                                        : undefined
                                                }
                                                statusDotClassName={
                                                    statusDotClassName
                                                }
                                                className="size-2.5 shrink-0"
                                                variant="inline"
                                            />
                                        </span>
                                        <span
                                            className="min-w-0 break-words whitespace-pre-wrap"
                                            style={subtextStyle}
                                        >
                                            {statusLineText}
                                        </span>
                                    </Button>
                                ) : (
                                    <div className="text-muted-foreground flex min-w-0 items-start gap-2 text-xs">
                                        <span className="flex size-4 shrink-0 items-center justify-center">
                                            <UserStatusDot
                                                aria-label={
                                                    statusStateText || undefined
                                                }
                                                role={
                                                    statusStateText
                                                        ? 'img'
                                                        : undefined
                                                }
                                                statusDotClassName={
                                                    statusDotClassName
                                                }
                                                className="size-2.5 shrink-0"
                                                variant="inline"
                                            />
                                        </span>
                                        <span
                                            className="min-w-0 break-words whitespace-pre-wrap"
                                            style={subtextStyle}
                                        >
                                            {statusLineText}
                                        </span>
                                    </div>
                                )
                            }
                        />
                        <TooltipContent>
                            {statusStateText || statusLineText}
                            {canEditSelfStatus ? (
                                <span className="text-muted-foreground block">
                                    {t('dialog.user.actions.edit_status')}
                                </span>
                            ) : null}
                        </TooltipContent>
                    </Tooltip>
                ) : null}
                {showIncomingRequestBanner ? (
                    <div
                        role="group"
                        aria-label={t(
                            'dialog.user.friend_request.incoming_banner'
                        )}
                        className="border-stroke-subtle bg-muted/40 flex min-w-0 flex-col gap-2 rounded-md border p-2.5"
                    >
                        <div className="flex min-w-0 items-center gap-2 text-sm">
                            <HeaderRowIcon icon={<UserPlusIcon />} />
                            <span className="min-w-0">
                                {t(
                                    'dialog.user.friend_request.incoming_banner'
                                )}
                            </span>
                        </div>
                        <div className="flex min-w-0 gap-2">
                            <Button
                                type="button"
                                size="sm"
                                className="min-w-0 flex-1"
                                disabled={actionStatus !== 'idle'}
                                onClick={() => onFriendRequest('accept')}
                            >
                                {t('common.actions.accept')}
                            </Button>
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="min-w-0 flex-1"
                                disabled={actionStatus !== 'idle'}
                                onClick={() => onFriendRequest('decline')}
                            >
                                {t('common.actions.decline')}
                            </Button>
                        </div>
                    </div>
                ) : null}
                <UserDialogHeaderFlags
                    profile={profile}
                    relationshipBadges={relationshipBadges}
                />
                <div
                    className="text-muted-foreground flex min-w-0 flex-col gap-1.5 text-xs"
                    style={
                        profileSubtextColor
                            ? { color: profileSubtextColor }
                            : undefined
                    }
                >
                    {estimatedOnlineForText ? (
                        <HeaderMetaRow
                            icon={<ClockIcon />}
                            iconColor={profileIconColor}
                        >
                            <span className="min-w-0 truncate">
                                {t(
                                    onlineSinceLowerBound
                                        ? 'dialog.user.info.estimated_online_for_at_least'
                                        : 'dialog.user.info.estimated_online_for',
                                    {
                                        duration: estimatedOnlineForText
                                    }
                                )}
                            </span>
                        </HeaderMetaRow>
                    ) : null}
                    <HeaderMetaRow>
                        <UserDialogHeaderAttributes
                            profile={profile}
                            friendNumber={isFriend ? friendNumber : undefined}
                            friendNumberRemap={friendNumberRemap}
                            platform={platform}
                            PlatformIcon={PlatformIcon}
                        />
                    </HeaderMetaRow>
                    {hasIdentityMeta ? (
                        <HeaderMetaRow
                            icon={<UserRoundIcon />}
                            iconColor={profileIconColor}
                            align="center"
                        >
                            <PreviousDisplayNamesBadge
                                names={previousDisplayNames}
                                onCopyName={onCopyDisplayName}
                            />
                        </HeaderMetaRow>
                    ) : null}
                    {hasTitleMeta ? (
                        <HeaderMetaRow
                            icon={<GlobeIcon />}
                            iconColor={profileIconColor}
                        >
                            {profileLanguages.map((language, index) => {
                                return (
                                    <span
                                        key={language.key}
                                        className="inline-flex shrink-0 items-center"
                                    >
                                        <Tooltip>
                                            <TooltipTrigger
                                                render={
                                                    <span className="cursor-default">
                                                        {languageName(
                                                            language.key
                                                        )}
                                                    </span>
                                                }
                                            />
                                            <TooltipContent>
                                                {languageDetail(
                                                    language.key,
                                                    language.value
                                                )}
                                            </TooltipContent>
                                        </Tooltip>
                                        {index < profileLanguages.length - 1 ? (
                                            <span className="mx-1 opacity-50">
                                                ·
                                            </span>
                                        ) : null}
                                    </span>
                                );
                            })}
                        </HeaderMetaRow>
                    ) : null}
                </div>
            </div>

            {hasProfileBadges ? (
                <>
                    <Separator />
                    <div className="flex flex-wrap items-center gap-1.5">
                        <UserDialogHeaderMediaBadges
                            profile={profile}
                            profileTitle={profileTitle}
                            actionStatus={actionStatus}
                            isCurrentUser={isCurrentUser}
                            onOpenImagePreview={onOpenImagePreview}
                            onToggleBadgeVisibility={onToggleBadgeVisibility}
                            onToggleBadgeShowcased={onToggleBadgeShowcased}
                        />
                    </div>
                </>
            ) : null}

            {detail ? (
                <div
                    className="text-muted-foreground text-xs"
                    style={
                        profileSubtextColor
                            ? { color: profileSubtextColor }
                            : undefined
                    }
                >
                    {isValidElement(detail)
                        ? detail
                        : userFacingErrorMessage(
                              detail,
                              t('common.error.failed_to_load_data')
                          )}
                </div>
            ) : null}

            <UserDialogHeaderFacts
                factsModel={factsModel}
                factsCommands={factsCommands}
            />
        </EntityOverviewCard>
    );
}
