import {
    ChevronRightIcon,
    CopyIcon,
    ExternalLinkIcon,
    ImageIcon,
    PencilIcon
} from 'lucide-react';
import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { shallow } from 'zustand/shallow';

import { formatCredits } from '@/components/economy/economyDisplay';
import { useEconomyBalance } from '@/components/economy/useEconomyBalance';
import { InstanceActionBar } from '@/components/instances/InstanceActionBar';
import { Location } from '@/components/Location';
import { LocationWorld } from '@/components/LocationWorld';
import { FadeInImage } from '@/components/media/FadeInImage';
import {
    Timeline,
    TimelineDate,
    TimelineHeader,
    TimelineIndicator,
    TimelineItem,
    TimelineSeparator,
    TimelineTitle
} from '@/components/reui/timeline';
import { TranslatableText } from '@/components/translation/TranslatableText';
import type { EntityRecord } from '@/domain/entities/shared';
import type { UserProfileEntity } from '@/domain/entities/user';
import {
    formatDateFilter,
    formatDateTime,
    formatRelativeTime
} from '@/lib/dateTime';
import { useWorldSummaries } from '@/lib/useWorldSummaries';
import { cn } from '@/lib/utils';
import { openWorldDialog } from '@/services/dialogService';
import {
    getCloudObservationSummary,
    isDLCXLicenseAvailable,
    type CloudObservationSummary
} from '@/services/dlcxUserCardData';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import type { UserDialogPreviousInstance } from '@/services/userDialogSessionCacheService';
import type { UserDialogRelationshipEvent } from '@/services/userDialogSessionCacheService';
import { parseLocation } from '@/shared/utils/location';
import { replaceBioSymbols } from '@/shared/utils/string';
import {
    useDLCXSettingsStore,
    type DLCXSettingsStoreState
} from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import {
    Popover,
    PopoverContent,
    PopoverTitle,
    PopoverTrigger
} from '@/ui/shadcn/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import { EntityDialogTabContent } from '../../EntityDialogScaffold';
import { formatStatsDuration } from '../userDialogRows';
import { useUserDialogThemeColors } from '../userDialogThemeContext';
import { EntityList } from '../UserDialogViewParts';
import {
    UserDialogBioHistoryPanel,
    type UserDialogBioHistorySectionProps
} from './UserDialogBioHistoryPanel';
import { loadBioHistoryCount } from './userDialogBioHistorySource';
import {
    INFO_DASH,
    UserDialogInfoCard,
    UserDialogInfoRow
} from './UserDialogInfoCard';
import { UserProfileViewsRow } from './UserProfileViewsRow';

type PresenceModel = {
    presenceLocation?: string;
    visiblePresenceLocation?: string;
    locationInstance?: EntityRecord & {
        capacity?: number;
        groupName?: string;
        recommendedCapacity?: number;
        shortName?: string;
    };
    locationOwnerId?: string;
    locationPlayerCount?: number;
    currentUserId?: string;
    currentEndpoint?: string;
    locationWorldTitle?: string;
    locationFriendCount?: number;
    previousInstances?: UserDialogPreviousInstance[];
    locationInstanceUsers?: EntityRecord[];
};

export type UserDialogPresenceSectionProps = {
    presence: PresenceModel;
    actions: {
        onRefreshLocation?: (requestLocation: string) => void;
        onShowInstanceHistory?: () => void;
    };
};

export type UserDialogNotesSectionProps = {
    profile: UserProfileEntity;
    hideUserNotes: boolean;
    memo: string;
    hideUserMemos: boolean;
    onEditMemo?: () => void;
};

export type UserDialogBioSectionProps = {
    profile: UserProfileEntity;
    onEditBio?: () => void;
};

export type UserDialogProfileInfoSectionProps = {
    isCurrentUser: boolean;
    isFriend: boolean;
    profile: UserProfileEntity;
    presenceActivityAt: string | null | undefined;
    userUrl: string;
    onCopyUserId?: () => void;
    onCopyUserUrl?: () => void;
    onOpenFeed?: () => void;
    onOpenUserUrl?: () => void;
};

export type UserDialogActivitySummarySectionProps = {
    friendedAt: string | null | undefined;
    relationshipHistory?: UserDialogRelationshipEvent[];
    isCurrentUser: boolean;
    isOnline: boolean;
    lastSeen: string | null | undefined;
    offlineSince?: string | null;
    offlineDurationMs: number | null | undefined;
    onlineDurationMs: number | null | undefined;
    onlineSinceMs?: number | null;
    /**
     * 在线起点只是**下界**（只知道「现在在线」，起点是第一次看到他在线的时刻）。
     *
     * 为 true 时这一行的标签换成「至少在线 X」，悬停提示换成「首次看到在线：日期」。
     */
    onlineSinceLowerBound?: boolean;
    onOpenBioHistory?: () => void;
    onOpenInstanceHistory?: () => void;
    profile: UserProfileEntity;
    userTimeSpent: number | null | undefined;
    userJoinCount: number | null | undefined;
};

export type UserDialogHomeLocationSectionProps = {
    isCurrentUser: boolean;
    visibleHomeLocationTarget: string;
};

export type UserDialogInfoTabProps = {
    presenceSection: UserDialogPresenceSectionProps;
    notesSection: UserDialogNotesSectionProps;
    bioSection: UserDialogBioSectionProps;
    /** 只在看自己资料时传入：简介变更历史紧跟在简介卡片下面。 */
    bioHistorySection?: UserDialogBioHistorySectionProps;
    profileInfoSection: UserDialogProfileInfoSectionProps;
    activitySummarySection: UserDialogActivitySummarySectionProps;
    homeLocationSection: UserDialogHomeLocationSectionProps;
};

function formatLocalizedActivityDate(
    value: unknown,
    locale: string | null | undefined,
    dateOnly = false
) {
    return formatDateTime(
        value,
        {
            dateStyle: 'medium',
            ...(dateOnly ? {} : { timeStyle: 'medium' })
        },
        {
            appLocale: locale || undefined,
            fallback: INFO_DASH
        }
    );
}

/**
 * 窄列（230px）里的时间行按老版显示相对时间，绝对时间放 tooltip
 * （`formatDateFilter(..., 'long')`，空值显示 `-`）。
 */
function formatRelativeActivityDate(
    value: unknown,
    locale: string | null | undefined
) {
    return formatRelativeTime(value, {
        appLocale: locale || undefined,
        fallback: INFO_DASH
    });
}

function TextScroll({
    children,
    className
}: {
    children?: ReactNode;
    className?: string;
}) {
    return (
        <div className={cn('max-h-52 overflow-auto', className)}>
            <pre className="text-muted-foreground m-0 min-w-0 font-sans text-xs whitespace-pre-wrap">
                {children || INFO_DASH}
            </pre>
        </div>
    );
}

function compactUrl(url: string) {
    if (!url) {
        return '';
    }

    const displayUrl = url.replace(/^https?:\/\//, '');
    if (displayUrl.length <= 18) {
        return displayUrl;
    }

    return `${displayUrl.slice(0, 12)}\u2026${displayUrl.slice(-4)}`;
}

function handlePanelKeyDown(
    event: { key: string; preventDefault(): void },
    onClick: (() => void) | undefined
) {
    if (event.key !== 'Enter' && event.key !== ' ') {
        return;
    }
    event.preventDefault();
    onClick?.();
}

export function UserDialogPresenceSection({
    presence,
    actions
}: UserDialogPresenceSectionProps) {
    const { t } = useTranslation();
    const {
        presenceLocation = '',
        visiblePresenceLocation = '',
        locationInstance = null,
        locationOwnerId = '',
        locationPlayerCount = 0,
        currentUserId = '',
        currentEndpoint = '',
        locationWorldTitle = '',
        locationFriendCount = 0,
        previousInstances = [],
        locationInstanceUsers = []
    } = presence || {};

    const isInstanceLocation = visiblePresenceLocation.includes(':');
    const worldId = isInstanceLocation
        ? parseLocation(visiblePresenceLocation).worldId
        : '';
    const worldIds = useMemo(() => (worldId ? [worldId] : []), [worldId]);
    const worldSummary = useWorldSummaries(worldIds).get(worldId);
    const worldThumbnailUrl = convertFileUrlToImageUrl(
        worldSummary?.thumbnailUrl,
        256
    );
    const worldTitle = locationWorldTitle || worldSummary?.name || worldId;
    const normalizedPresenceLocation = presenceLocation.trim().toLowerCase();
    const presencePlaceholder =
        !normalizedPresenceLocation || normalizedPresenceLocation === 'offline'
            ? t('location.offline')
            : normalizedPresenceLocation === 'private'
              ? t('location.private')
              : normalizedPresenceLocation === 'traveling'
                ? t('location.traveling')
                : '';

    function openPresenceWorld() {
        openWorldDialog({
            worldId: visiblePresenceLocation,
            title: worldTitle || undefined
        });
    }

    return (
        <UserDialogInfoCard title={t('dialog.user.info.current_instance')}>
            {!visiblePresenceLocation ? (
                <span className="text-muted-foreground text-sm">
                    {presencePlaceholder || INFO_DASH}
                </span>
            ) : isInstanceLocation ? (
                <InstanceActionBar
                    target={{
                        location: visiblePresenceLocation,
                        shortName:
                            locationInstance?.shortName ||
                            parseLocation(visiblePresenceLocation).shortName ||
                            '',
                        worldName: locationWorldTitle
                    }}
                    instance={locationInstance}
                    friendCount={locationFriendCount}
                    playerCount={locationPlayerCount}
                    capacity={
                        locationInstance?.capacity ??
                        locationInstance?.recommendedCapacity
                    }
                    refreshTooltip={t('dialog.user.info.refresh_instance_info')}
                    disableInstanceInfoTooltip={false}
                    instanceCountAlign="left"
                    actionVariant="prominent"
                    showHistory={Boolean(previousInstances.length)}
                    onRefresh={() =>
                        actions?.onRefreshLocation?.(visiblePresenceLocation)
                    }
                    onHistory={actions?.onShowInstanceHistory}
                    renderLayout={({ summary, actions: instanceActions }) => (
                        <div className="flex min-w-0 gap-3">
                            <button
                                type="button"
                                aria-label={worldTitle}
                                className="bg-muted focus-visible:ring-ring/50 flex h-18 w-24 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-md transition-[filter] outline-none hover:brightness-110 focus-visible:ring-3"
                                onClick={openPresenceWorld}
                            >
                                {worldThumbnailUrl ? (
                                    <FadeInImage
                                        src={worldThumbnailUrl}
                                        alt=""
                                        className="size-full object-cover"
                                        fallback={
                                            <ImageIcon className="text-muted-foreground size-6 opacity-50" />
                                        }
                                    />
                                ) : (
                                    <ImageIcon className="text-muted-foreground size-6 opacity-50" />
                                )}
                            </button>
                            <div className="flex min-h-18 min-w-0 flex-1 flex-col justify-between gap-1.5">
                                <div className="flex min-w-0 flex-col gap-1">
                                    <button
                                        type="button"
                                        className="text-foreground/90 hover:text-foreground line-clamp-1 cursor-pointer text-left text-sm font-medium break-words transition-colors outline-none focus-visible:underline"
                                        title={worldTitle}
                                        onClick={openPresenceWorld}
                                    >
                                        {worldTitle}
                                    </button>
                                    <div className="text-muted-foreground flex min-w-0 items-center gap-3 text-xs">
                                        <LocationWorld
                                            className="min-w-0 shrink"
                                            locationObject={{
                                                ...locationInstance,
                                                tag: visiblePresenceLocation,
                                                location:
                                                    visiblePresenceLocation,
                                                userId: locationOwnerId,
                                                playerCount:
                                                    locationPlayerCount,
                                                capacity:
                                                    locationInstance?.capacity ??
                                                    locationInstance?.recommendedCapacity
                                            }}
                                            currentUserId={currentUserId}
                                            grouphint={
                                                locationInstance?.groupName ||
                                                ''
                                            }
                                            endpoint={currentEndpoint}
                                            hint={locationWorldTitle}
                                            instanceClickAction="world"
                                            showPlayerSummary={false}
                                            showWorldName={false}
                                        />
                                        <span className="shrink-0">
                                            {summary}
                                        </span>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5">
                                    {instanceActions}
                                </div>
                            </div>
                        </div>
                    )}
                />
            ) : (
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                    <Location
                        location={visiblePresenceLocation}
                        hint={locationWorldTitle}
                        disableTooltip
                        enableContextMenu
                        showLaunchActions
                    />
                </div>
            )}
            {locationInstanceUsers.length ? (
                <div className="-mx-2 max-h-60 min-h-10 overflow-auto rounded-md">
                    <EntityList
                        rows={locationInstanceUsers}
                        kind="user"
                        instanceLocation={visiblePresenceLocation}
                        showInstanceDuration
                    />
                </div>
            ) : null}
        </UserDialogInfoCard>
    );
}

export function UserDialogNotePanel({
    profile,
    hideUserNotes,
    memo,
    hideUserMemos,
    onEditMemo
}: UserDialogNotesSectionProps) {
    const { t } = useTranslation();
    // 老版信息页里的小图标用玩家主题的 iconColor（没有主题色时保持默认）。
    const themeColors = useUserDialogThemeColors();
    const themedIconStyle = themeColors?.iconColor
        ? { color: themeColors.iconColor }
        : undefined;
    const editLabel = t('dialog.user.actions.edit_note_memo');
    const panels = [
        {
            key: 'note',
            hidden: hideUserNotes,
            title: t('dialog.user.info.note'),
            value: profile.note || ''
        },
        {
            key: 'memo',
            hidden: hideUserMemos,
            title: t('dialog.user.info.memo'),
            value: memo || ''
        }
    ].filter((panel) => !panel.hidden);

    if (!panels.length) {
        return null;
    }

    return (
        <>
            {panels.map((panel) => (
                <UserDialogInfoCard
                    key={panel.key}
                    title={panel.title}
                    contentClassName="gap-0"
                    action={
                        <Button
                            type="button"
                            size="icon-xs"
                            variant="ghost"
                            className="text-muted-foreground"
                            aria-label={editLabel}
                            onClick={onEditMemo}
                        >
                            <PencilIcon
                                data-icon="inline-start"
                                style={themedIconStyle}
                            />
                        </Button>
                    }
                >
                    <div
                        role="button"
                        tabIndex={0}
                        className="focus-visible:border-ring focus-visible:ring-ring/50 -mx-2 rounded-md p-2 text-left transition-colors outline-none hover:bg-(--state-hover-surface) focus-visible:ring-3"
                        onClick={onEditMemo}
                        onKeyDown={(event) =>
                            handlePanelKeyDown(event, onEditMemo)
                        }
                    >
                        <TextScroll className="min-w-0">
                            {panel.value}
                        </TextScroll>
                    </div>
                </UserDialogInfoCard>
            ))}
        </>
    );
}

export function UserDialogBioPanel({
    profile,
    onEditBio
}: UserDialogBioSectionProps) {
    const { t } = useTranslation();
    // 老版信息页里的小图标用玩家主题的 iconColor（没有主题色时保持默认）。
    const themeColors = useUserDialogThemeColors();
    const themedIconStyle = themeColors?.iconColor
        ? { color: themeColors.iconColor }
        : undefined;
    const editLabel = t('dialog.user.actions.edit_profile');

    return (
        <TranslatableText
            source={replaceBioSymbols(profile.bio)}
            entityId={profile.id || ''}
            density="button"
        >
            {({ action, meta, error, text }) => (
                <UserDialogInfoCard
                    title={t('dialog.user.info.bio')}
                    action={
                        onEditBio ? (
                            <div className="flex items-center gap-1">
                                {action}
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <Button
                                                type="button"
                                                size="icon-xs"
                                                variant="ghost"
                                                className="text-muted-foreground"
                                                aria-label={editLabel}
                                                onClick={onEditBio}
                                            >
                                                <PencilIcon
                                                    data-icon="inline-start"
                                                    style={themedIconStyle}
                                                />
                                            </Button>
                                        }
                                    />
                                    <TooltipContent>{editLabel}</TooltipContent>
                                </Tooltip>
                            </div>
                        ) : (
                            action
                        )
                    }
                >
                    {meta}
                    <div className="min-w-0">
                        <TextScroll className="min-w-0">{text}</TextScroll>
                        {error}
                    </div>
                </UserDialogInfoCard>
            )}
        </TranslatableText>
    );
}

function UserRelationshipStat({
    friendedAt,
    history
}: {
    friendedAt: string | null | undefined;
    history: UserDialogRelationshipEvent[];
}) {
    const { i18n, t } = useTranslation();
    const locale = i18n.resolvedLanguage || i18n.language;
    const latest = history[0];
    const dateText = formatRelativeActivityDate(
        latest?.created_at || friendedAt,
        locale
    );
    const label = t(
        latest?.type === 'Unfriend'
            ? 'dialog.user.info.unfriended'
            : 'dialog.user.info.friended'
    );
    if (!latest) {
        return <UserDialogInfoRow label={label} value={dateText} />;
    }
    return (
        <Popover>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="ghost"
                        className="group/info-stat -mx-2 h-auto justify-start p-0 text-left font-normal"
                    />
                }
            >
                <div className="min-w-0 flex-1">
                    <UserDialogInfoRow
                        label={label}
                        value={dateText}
                        className="mx-0"
                    />
                </div>
                <ChevronRightIcon
                    aria-hidden="true"
                    className="text-muted-foreground mr-2 shrink-0 opacity-40 transition-[opacity,transform] group-hover/info-stat:translate-x-0.5 group-hover/info-stat:opacity-80 group-focus-visible/info-stat:opacity-80 group-aria-expanded/info-stat:opacity-80"
                />
            </PopoverTrigger>
            <PopoverContent
                align="end"
                className="w-64 max-w-[calc(100vw-2rem)] gap-3 p-3"
            >
                <PopoverTitle className="text-xs">
                    {t('dialog.user.info.relationship_history')}
                </PopoverTitle>
                <Timeline
                    value={0}
                    className="max-h-72 overflow-y-auto overscroll-contain"
                    render={<ol />}
                >
                    {history.map((entry, index) => (
                        <TimelineItem
                            key={entry.rowId}
                            step={index + 1}
                            render={<li />}
                            className="group-data-[orientation=vertical]/timeline:ms-5 group-data-[orientation=vertical]/timeline:not-last:pb-3"
                        >
                            <TimelineHeader>
                                <TimelineTitle className="text-xs">
                                    {t(`view.friend_log.filters.${entry.type}`)}
                                </TimelineTitle>
                                <TimelineDate
                                    dateTime={entry.created_at}
                                    className="mt-0.5 mb-0 font-normal group-data-[orientation=vertical]/timeline:max-sm:h-auto"
                                >
                                    {formatLocalizedActivityDate(
                                        entry.created_at,
                                        locale
                                    )}
                                </TimelineDate>
                            </TimelineHeader>
                            <TimelineIndicator className="size-2 group-data-[orientation=vertical]/timeline:top-1 group-data-[orientation=vertical]/timeline:-left-3.5" />
                            <TimelineSeparator className="group-data-[orientation=vertical]/timeline:-left-3.5 group-data-[orientation=vertical]/timeline:h-[calc(100%-0.75rem)] group-data-[orientation=vertical]/timeline:translate-y-3.5" />
                        </TimelineItem>
                    ))}
                </Timeline>
            </PopoverContent>
        </Popover>
    );
}

function UserCreditsStat({ userId }: { userId: string }) {
    const { t } = useTranslation();
    const balance = useEconomyBalance(userId, true);

    return (
        <UserDialogInfoRow
            label={t('dialog.user.info.vrc_credits')}
            value={
                typeof balance.data === 'number'
                    ? formatCredits(balance.data)
                    : ''
            }
            onClick={() => {
                void balance.refetch();
                useRuntimeStore
                    .getState()
                    .setSystemHostOpen('purchaseHistoryOpen', true);
            }}
        />
    );
}

/**
 * 云端观测摘要行 (移植自旧版 UserDialogInfoTab.vue):
 * getUserHistory(id, 1) → first/last seen + count, 5 分钟 TTL 缓存, 隔离名单 fail-closed。
 * 受 DLCX「云端追踪」开关与 license 门控: 关闭或未授权时整行不渲染。
 */
function UserCloudObservationStat({ userId }: { userId: string }) {
    const { t } = useTranslation();
    // enableTrace 由设置页写入, 可能尚未落地: 可选链兜底, 缺省视为开启。
    const enableTrace = useDLCXSettingsStore(
        (state) =>
            (state as DLCXSettingsStoreState & { enableTrace?: boolean })
                .enableTrace ?? true
    );
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const licenseStatus = useDLCXSettingsStore((state) => state.licenseStatus);
    const enabled =
        enableTrace && isDLCXLicenseAvailable({ licenseKey, licenseStatus });
    const [summary, setSummary] = useState<CloudObservationSummary | null>(
        null
    );

    useEffect(() => {
        if (!enabled || !userId) {
            setSummary(null);
            return;
        }
        let cancelled = false;
        setSummary(null);
        void getCloudObservationSummary(userId)
            .then((result) => {
                if (!cancelled) {
                    setSummary(result);
                }
            })
            .catch(() => {
                // 请求失败静默: 保持「暂无记录」, 下次打开资料卡可重试。
                if (!cancelled) {
                    setSummary(null);
                }
            });
        return () => {
            cancelled = true;
        };
    }, [enabled, userId]);

    if (!enabled) {
        return null;
    }

    const lastLabel = summary?.lastSeen
        ? formatRelativeTime(summary.lastSeen, { minUnit: 'minute' })
        : '';
    const count = summary?.count;
    const tooltip = lastLabel
        ? Number.isFinite(count)
            ? t('dialog.user.info.cloud_observation_tooltip', {
                  last: lastLabel,
                  count
              })
            : t('dialog.user.info.cloud_observation_tooltip_last', {
                  last: lastLabel
              })
        : t('dialog.user.info.cloud_observation_none');

    return (
        <UserDialogInfoRow
            label={t('dialog.user.info.cloud_observation')}
            value={
                lastLabel
                    ? t('dialog.user.info.cloud_observation_last', {
                          last: lastLabel
                      })
                    : ''
            }
            tooltip={tooltip}
        />
    );
}

/**
 * 「简介变更历史」入口行（对所有玩家开放）：值是已记录的条数，点整行进详情页。
 *
 * 读数失败静默：值留破折号（与相邻行的空值同一口径），不弹提示，资料页照常可用。
 */
function UserBioHistoryStat({
    isCurrentUser,
    onOpen,
    userId
}: {
    isCurrentUser: boolean;
    onOpen?: () => void;
    userId: string;
}) {
    const { t } = useTranslation();
    // null = 读取中 / 读取失败：两种情况都只显示破折号。
    const [count, setCount] = useState<number | null>(null);

    useEffect(() => {
        let active = true;
        setCount(null);
        if (!userId) {
            return () => {
                active = false;
            };
        }
        loadBioHistoryCount(userId, isCurrentUser)
            .then((nextCount) => {
                if (active) {
                    setCount(nextCount);
                }
            })
            .catch((error: unknown) => {
                console.debug(
                    '[user-dialog] load bio history count failed:',
                    error
                );
                if (active) {
                    setCount(null);
                }
            });
        return () => {
            active = false;
        };
    }, [isCurrentUser, userId]);

    return (
        <UserDialogInfoRow
            label={t('dialog.user.info.bio_history_title')}
            value={
                count === null
                    ? ''
                    : t('dialog.user.info.bio_history_count', { count })
            }
            onClick={onOpen}
            tooltip={t('dialog.user.info.open_bio_history')}
        />
    );
}

/** 窄列第 1 张：VRCX 信息（老版「活动摘要」）。 */
export function UserDialogActivitySummaryPanel({
    friendedAt,
    relationshipHistory = [],
    isCurrentUser,
    isOnline,
    lastSeen,
    offlineSince,
    offlineDurationMs,
    onlineDurationMs,
    onlineSinceMs,
    onlineSinceLowerBound,
    onOpenBioHistory,
    onOpenInstanceHistory,
    profile,
    userTimeSpent,
    userJoinCount
}: UserDialogActivitySummarySectionProps) {
    const { i18n, t } = useTranslation();
    const dateLocale = i18n.resolvedLanguage || i18n.language;
    const lastSeenText = formatRelativeActivityDate(lastSeen, dateLocale);
    const lastSeenAbsoluteText = formatDateFilter(lastSeen, 'long');
    const timeSpentText = formatStatsDuration(userTimeSpent);
    const presenceStartText = isOnline
        ? formatDateFilter(onlineSinceMs, 'long')
        : formatDateFilter(offlineSince, 'long');
    // 起点只是下界（「现在在线，但不知道确切上线时间」）：时长是「至少」这么久，
    // 悬停提示改成「首次看到在线」的时刻 —— 起点确切时保持原来的日期提示。
    const isOnlineLowerBound = isOnline && onlineSinceLowerBound === true;
    const onlineTooltip = isOnlineLowerBound
        ? t('dialog.user.info.online_since_lower_bound', {
              date: presenceStartText
          })
        : presenceStartText;

    return (
        <UserDialogInfoCard
            title={t('dialog.user.info.vrcx_info')}
            contentClassName="gap-1"
        >
            <UserDialogInfoRow
                label={t(
                    isOnlineLowerBound
                        ? 'dialog.user.info.online_for_at_least_label'
                        : isOnline
                          ? 'dialog.user.info.online_for'
                          : 'dialog.user.info.offline_for'
                )}
                value={formatStatsDuration(
                    isOnline ? onlineDurationMs : offlineDurationMs
                )}
                tooltip={onlineTooltip}
            />
            {isCurrentUser ? (
                <UserDialogInfoRow
                    label={t('dialog.user.info.play_time')}
                    value={timeSpentText}
                    onClick={onOpenInstanceHistory}
                    tooltip={t('dialog.user.info.open_previous_instance')}
                />
            ) : (
                <>
                    <UserDialogInfoRow
                        label={t('dialog.user.info.last_seen')}
                        value={lastSeenText}
                        tooltip={lastSeenAbsoluteText}
                    />
                    <UserRelationshipStat
                        friendedAt={friendedAt}
                        history={relationshipHistory}
                    />
                    <UserDialogInfoRow
                        label={t('dialog.user.info.time_together')}
                        value={timeSpentText}
                    />
                    {profile.id ? (
                        <UserCloudObservationStat userId={profile.id} />
                    ) : null}
                    <UserDialogInfoRow
                        label={t('dialog.user.info.join_count')}
                        value={
                            typeof userJoinCount === 'number' && userJoinCount
                                ? String(userJoinCount)
                                : INFO_DASH
                        }
                        onClick={onOpenInstanceHistory}
                        tooltip={t('dialog.user.info.open_previous_instance')}
                    />
                </>
            )}
            {profile.id ? (
                <UserBioHistoryStat
                    isCurrentUser={isCurrentUser}
                    onOpen={onOpenBioHistory}
                    userId={profile.id}
                />
            ) : null}
            {profile.id ? (
                <UserProfileViewsRow
                    isCurrentUser={isCurrentUser}
                    userId={profile.id}
                />
            ) : null}
        </UserDialogInfoCard>
    );
}

/** 窄列第 2 张：信息（老版「个人资料详情」）。 */
export function UserDialogProfileInfoPanel({
    isCurrentUser,
    isFriend,
    profile,
    presenceActivityAt,
    userUrl,
    onCopyUserId,
    onCopyUserUrl,
    onOpenFeed,
    onOpenUserUrl
}: UserDialogProfileInfoSectionProps) {
    const { i18n, t } = useTranslation();
    const locale = i18n.resolvedLanguage || i18n.language;
    const lastActivityText = formatRelativeActivityDate(
        presenceActivityAt,
        locale
    );
    const dateJoinedText = formatLocalizedActivityDate(
        profile.date_joined,
        locale,
        true
    );
    const lastLoginText = formatDateFilter(profile.last_login, 'long');
    const lastActivityLongText = formatDateFilter(presenceActivityAt, 'long');

    return (
        <UserDialogInfoCard
            title={t('dialog.user.info.header')}
            contentClassName="gap-1"
        >
            <UserDialogInfoRow
                label={t('dialog.user.info.last_activity')}
                value={lastActivityText}
                onClick={isFriend ? onOpenFeed : undefined}
                tooltip={
                    <span className="block">
                        <span className="block">
                            {t('dialog.user.info.last_login')} {lastLoginText}
                        </span>
                        <span className="block">
                            {t('dialog.user.info.last_activity')}{' '}
                            {lastActivityLongText}
                        </span>
                    </span>
                }
            />
            <UserDialogInfoRow
                label={t('dialog.user.info.date_joined')}
                value={dateJoinedText}
            />
            {isCurrentUser && profile.id ? (
                <UserCreditsStat userId={profile.id} />
            ) : null}
            {isCurrentUser ? null : (
                <UserDialogInfoRow
                    label={t('dialog.user.info.avatar_cloning')}
                    value={t(
                        profile.allowAvatarCopying
                            ? 'dialog.user.info.avatar_cloning_allow'
                            : 'dialog.user.info.avatar_cloning_deny'
                    )}
                />
            )}
            <UserDialogInfoRow label={t('dialog.user.info.id')}>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground -ml-1.5 h-5 gap-1 px-1.5 text-xs font-normal has-[>svg]:px-1.5"
                    onClick={onCopyUserId}
                >
                    <CopyIcon data-icon="inline-start" className="size-3" />
                    {t('dialog.user.info.copy_id')}
                </Button>
            </UserDialogInfoRow>
            <UserDialogInfoRow label={t('dialog.user.info.url')}>
                <span className="flex min-w-0 items-center gap-1">
                    <span
                        className="text-content-secondary min-w-0 truncate text-sm leading-snug"
                        title={userUrl}
                    >
                        {compactUrl(userUrl) || INFO_DASH}
                    </span>
                    <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground size-5 shrink-0"
                        aria-label={t('common.actions.open_link')}
                        disabled={!userUrl}
                        onClick={onOpenUserUrl}
                    >
                        <ExternalLinkIcon />
                    </Button>
                    <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="text-muted-foreground size-5 shrink-0"
                        aria-label={t('dialog.user.info.copy_url')}
                        disabled={!userUrl}
                        onClick={onCopyUserUrl}
                    >
                        <CopyIcon />
                    </Button>
                </span>
            </UserDialogInfoRow>
        </UserDialogInfoCard>
    );
}

/** 窄列第 3 张：出生点（仅自己且设了出生点时出现）。 */
function UserDialogHomeLocationPanel({
    isCurrentUser,
    visibleHomeLocationTarget
}: UserDialogHomeLocationSectionProps) {
    const { t } = useTranslation();

    if (!isCurrentUser || !visibleHomeLocationTarget) {
        return null;
    }

    return (
        <UserDialogInfoCard
            title={t('dialog.user.info.home_location')}
            contentClassName="gap-0"
        >
            <div className="flex min-w-0 items-center justify-between gap-2 text-xs">
                <Location
                    location={visibleHomeLocationTarget}
                    disableTooltip
                    enableContextMenu
                    showLaunchActions
                />
            </div>
        </UserDialogInfoCard>
    );
}

const MemoPresenceSection = memo(
    UserDialogPresenceSection,
    (prev, next) =>
        shallow(prev.presence, next.presence) &&
        shallow(prev.actions, next.actions)
);
const MemoNotesPanel = memo(UserDialogNotePanel);
const MemoBioPanel = memo(UserDialogBioPanel);
const MemoBioHistoryPanel = memo(UserDialogBioHistoryPanel);
const MemoProfileInfoPanel = memo(UserDialogProfileInfoPanel);
const MemoActivitySummaryPanel = memo(UserDialogActivitySummaryPanel);
const MemoHomeLocationPanel = memo(UserDialogHomeLocationPanel);

export function UserDialogInfoTab({
    presenceSection,
    notesSection,
    bioSection,
    bioHistorySection,
    profileInfoSection,
    activitySummarySection,
    homeLocationSection
}: UserDialogInfoTabProps) {
    const { profile, onEditBio } = bioSection;

    return (
        <EntityDialogTabContent value="info" className="pt-3">
            <div className="@container/info">
                <div className="grid grid-cols-1 items-start gap-2.5 @min-[560px]/info:grid-cols-[minmax(0,1fr)_230px]">
                    <div className="flex min-w-0 flex-col gap-2.5">
                        {/* 当前房间属于主列：排在个人简介上方，不横跨到右侧窄列。 */}
                        <MemoPresenceSection
                            presence={presenceSection.presence}
                            actions={presenceSection.actions}
                        />
                        <MemoBioPanel profile={profile} onEditBio={onEditBio} />
                        {bioHistorySection ? (
                            <MemoBioHistoryPanel
                                userId={bioHistorySection.userId}
                            />
                        ) : null}
                        <MemoNotesPanel
                            profile={notesSection.profile}
                            hideUserNotes={notesSection.hideUserNotes}
                            memo={notesSection.memo}
                            hideUserMemos={notesSection.hideUserMemos}
                            onEditMemo={notesSection.onEditMemo}
                        />
                    </div>
                    <div className="flex min-w-0 flex-col gap-2.5">
                        <MemoActivitySummaryPanel
                            friendedAt={activitySummarySection.friendedAt}
                            relationshipHistory={
                                activitySummarySection.relationshipHistory
                            }
                            isCurrentUser={activitySummarySection.isCurrentUser}
                            isOnline={activitySummarySection.isOnline}
                            lastSeen={activitySummarySection.lastSeen}
                            offlineSince={activitySummarySection.offlineSince}
                            offlineDurationMs={
                                activitySummarySection.offlineDurationMs
                            }
                            onlineDurationMs={
                                activitySummarySection.onlineDurationMs
                            }
                            onlineSinceMs={activitySummarySection.onlineSinceMs}
                            onlineSinceLowerBound={
                                activitySummarySection.onlineSinceLowerBound
                            }
                            onOpenBioHistory={
                                activitySummarySection.onOpenBioHistory
                            }
                            onOpenInstanceHistory={
                                activitySummarySection.onOpenInstanceHistory
                            }
                            profile={activitySummarySection.profile}
                            userTimeSpent={activitySummarySection.userTimeSpent}
                            userJoinCount={activitySummarySection.userJoinCount}
                        />
                        <MemoProfileInfoPanel
                            isCurrentUser={profileInfoSection.isCurrentUser}
                            isFriend={profileInfoSection.isFriend}
                            profile={profileInfoSection.profile}
                            presenceActivityAt={
                                profileInfoSection.presenceActivityAt
                            }
                            userUrl={profileInfoSection.userUrl}
                            onCopyUserId={profileInfoSection.onCopyUserId}
                            onCopyUserUrl={profileInfoSection.onCopyUserUrl}
                            onOpenFeed={profileInfoSection.onOpenFeed}
                            onOpenUserUrl={profileInfoSection.onOpenUserUrl}
                        />
                        <MemoHomeLocationPanel
                            isCurrentUser={homeLocationSection.isCurrentUser}
                            visibleHomeLocationTarget={
                                homeLocationSection.visibleHomeLocationTarget
                            }
                        />
                    </div>
                </div>
            </div>
        </EntityDialogTabContent>
    );
}
