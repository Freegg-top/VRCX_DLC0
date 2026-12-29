import {
    type ComponentProps,
    memo,
    type UIEvent,
    useLayoutEffect,
    useMemo,
    useRef
} from 'react';

import { FreezeWhenHidden } from '@/components/FreezeWhenHidden';
import { useVisitedTabs } from '@/lib/useVisitedTabs';
import { cn } from '@/lib/utils';

import {
    EntityDialogTabs,
    type EntityDialogTab
} from '../../EntityDialogScaffold';
import { useUserDialogThemeColors } from '../userDialogThemeContext';
import { formatUserDialogTabCount } from '../userDialogViewData';
import type { UserDialogBioHistorySectionProps } from './UserDialogBioHistoryPanel';
import { UserDialogBioHistoryTab } from './UserDialogBioHistoryTab';
import {
    UserDialogActivityTab,
    UserDialogAvatarsTab,
    UserDialogFavoriteWorldsTab,
    UserDialogInstanceHistoryTab,
    UserDialogJsonTab,
    UserDialogMutualTab,
    UserDialogWorldsTab
} from './UserDialogDataTabs';
import { UserDialogFeedTab } from './UserDialogFeedTab';
import { UserDialogGroupsTab } from './UserDialogGroupsTab';
import { useHasUserDialogProfileBackground } from './UserDialogInfoCard';
import {
    UserDialogInfoTab,
    type UserDialogActivitySummarySectionProps,
    type UserDialogBioSectionProps,
    type UserDialogHomeLocationSectionProps,
    type UserDialogNotesSectionProps,
    type UserDialogPresenceSectionProps,
    type UserDialogProfileInfoSectionProps
} from './UserDialogInfoTab';

const MemoMutualTab = memo(UserDialogMutualTab);
const MemoGroupsTab = memo(UserDialogGroupsTab);
const MemoWorldsTab = memo(UserDialogWorldsTab);
const MemoFavoriteWorldsTab = memo(UserDialogFavoriteWorldsTab);
const MemoAvatarsTab = memo(UserDialogAvatarsTab);
const MemoInstanceHistoryTab = memo(UserDialogInstanceHistoryTab);
const MemoBioHistoryTab = memo(UserDialogBioHistoryTab);
const MemoFeedTab = memo(UserDialogFeedTab);
const MemoActivityTab = memo(UserDialogActivityTab);
const MemoJsonTab = memo(UserDialogJsonTab);

/**
 * 有资料页背景时标签栏整行的卡片底色：与资料页其它卡片一致（`bg-card/80`），
 * 圆角用卡片同款 `rounded-xl`，左右内边距用 `size="sm"` 卡片的内容内边距（12px）。
 * 留出内边距后首个页签的活动指示条正好落在圆角弧线之后，不会被裁掉。
 */
const PROFILE_BACKGROUND_TAB_BAR_CLASS_NAME = 'bg-card/80 rounded-xl px-3';

type MutualTabProps = ComponentProps<typeof UserDialogMutualTab>;
type GroupsTabProps = ComponentProps<typeof UserDialogGroupsTab>;
type WorldsTabProps = ComponentProps<typeof UserDialogWorldsTab>;
type FavoriteWorldsTabProps = ComponentProps<
    typeof UserDialogFavoriteWorldsTab
>;
type AvatarsTabProps = ComponentProps<typeof UserDialogAvatarsTab>;
type HistoryTabProps = ComponentProps<typeof UserDialogInstanceHistoryTab>;

type UserDialogTabsSectionProps = {
    tabsModel: {
        root: {
            activeTab: string;
            tabCounts: Record<string, unknown>;
            tabs: Array<EntityDialogTab & { hidden?: boolean }>;
        };
        info: Omit<
            UserDialogProfileInfoSectionProps,
            'onCopyUserId' | 'onCopyUserUrl' | 'onOpenFeed' | 'onOpenUserUrl'
        > &
            Omit<UserDialogNotesSectionProps, 'onEditMemo'> &
            Omit<UserDialogBioSectionProps, 'onEditBio'> &
            Omit<
                UserDialogActivitySummarySectionProps,
                'onOpenBioHistory' | 'onOpenInstanceHistory'
            > &
            Omit<UserDialogHomeLocationSectionProps, 'isCurrentUser'>;
        presence: Omit<
            UserDialogPresenceSectionProps['presence'],
            'currentUserId' | 'locationInstance'
        > & {
            currentUserId?: string | null;
            locationInstance?: unknown;
        };
        remote: Pick<
            MutualTabProps,
            'remoteErrors' | 'remoteStatus' | 'search'
        > &
            Pick<FavoriteWorldsTabProps, 'remoteData'>;
        mutual: Pick<
            MutualTabProps,
            | 'cloudMutualStatus'
            | 'filteredCloudMutualFriends'
            | 'filteredMutualFriends'
            | 'mutualFriends'
            | 'mutualOfficialUnavailable'
            | 'mutualSort'
            | 'visibleMutualFriends'
        >;
        groups: Pick<
            GroupsTabProps,
            | 'effectiveGroupSort'
            | 'filteredProfileGroups'
            | 'groupSearchActive'
            | 'ownGroupCountText'
            | 'profileGroups'
            | 'remainingGroupCountText'
            | 'userGroupSections'
        >;
        worlds: Pick<
            WorldsTabProps,
            | 'filteredProfileWorlds'
            | 'profileWorlds'
            | 'worldOrder'
            | 'worldSort'
        >;
        favoriteWorlds: Pick<
            FavoriteWorldsTabProps,
            'favoriteWorlds' | 'filteredFavoriteWorlds'
        >;
        avatars: Pick<
            AvatarsTabProps,
            | 'avatarReleaseStatus'
            | 'avatarSort'
            | 'currentUserId'
            | 'profileAvatars'
            | 'visibleProfileAvatars'
        >;
        history: Pick<
            HistoryTabProps,
            | 'previousInstances'
            | 'previousInstancesError'
            | 'previousInstancesStatus'
        >;
    };
    tabsCommands: Pick<
        MutualTabProps,
        'loadTab' | 'setMutualSort' | 'setSearch'
    > &
        Pick<GroupsTabProps, 'setGroupSort'> &
        Pick<WorldsTabProps, 'changeWorldOrder' | 'changeWorldSort'> &
        Pick<
            AvatarsTabProps,
            'changeAvatarReleaseStatus' | 'changeAvatarSort'
        > & {
            changeTab: (value: string) => void;
            onBackToInfo: () => void;
            onCopyUserId: UserDialogProfileInfoSectionProps['onCopyUserId'];
            onCopyUserUrl: UserDialogProfileInfoSectionProps['onCopyUserUrl'];
            onEditMemo: UserDialogNotesSectionProps['onEditMemo'];
            onEditSelfProfileDetails: () => void;
            onOpenBioHistory: () => void;
            onOpenFeed: () => void;
            onOpenInstanceHistory: () => void;
            onOpenUserUrl: UserDialogProfileInfoSectionProps['onOpenUserUrl'];
            onPreviousInstancesChange: HistoryTabProps['onPreviousInstancesChange'];
            onRefreshLocation: UserDialogPresenceSectionProps['actions']['onRefreshLocation'];
        };
};

function useTabScrollMemory(activeTab: string, resetKey: string) {
    const containerRef = useRef<HTMLDivElement>(null);
    const positionsRef = useRef(new Map<string, number>());
    const resetKeyRef = useRef(resetKey);
    const activeTabRef = useRef(activeTab);

    useLayoutEffect(() => {
        if (resetKeyRef.current !== resetKey) {
            resetKeyRef.current = resetKey;
            positionsRef.current = new Map();
        }
        activeTabRef.current = activeTab;
        const panel = containerRef.current?.querySelector<HTMLElement>(
            '[data-slot="tabs-content"]:not([hidden]):not([hidden] *)'
        );
        // 列表类页签的滚动区在信息框内部（`UserDialogTabCard`），信息页仍是面板自己滚。
        const scroller =
            panel?.querySelector<HTMLElement>(
                '[data-user-dialog-tab-scroll]'
            ) ?? panel;
        if (scroller) {
            scroller.scrollTop = positionsRef.current.get(activeTab) ?? 0;
        }
    }, [activeTab, resetKey]);

    function onScrollCapture(event: UIEvent<HTMLDivElement>) {
        const target = event.target;
        if (
            target instanceof HTMLElement &&
            (target.dataset.slot === 'tabs-content' ||
                target.dataset.userDialogTabScroll !== undefined)
        ) {
            positionsRef.current.set(activeTabRef.current, target.scrollTop);
        }
    }

    return { containerRef, onScrollCapture };
}

export function UserDialogTabsSection({
    tabsModel: model,
    tabsCommands: commands
}: UserDialogTabsSectionProps) {
    const hasProfileBackground = useHasUserDialogProfileBackground();
    // 页签颜色（老版口径）：有玩家 VRC+ 主题色就用主题色，没有就统一用 `var(--primary)`；
    // 所有页签文字 + 活动指示条同色，激活态只靠指示条区分。
    const themeColors = useUserDialogThemeColors();
    const {
        root,
        info,
        presence,
        remote,
        mutual,
        groups,
        worlds,
        favoriteWorlds,
        avatars,
        history
    } = model;
    const { activeTab, tabCounts = {}, tabs = [] } = root;
    const {
        hideUserMemos,
        hideUserNotes,
        isCurrentUser,
        isFriend,
        isOnline,
        lastSeen,
        memo,
        friendedAt,
        relationshipHistory,
        offlineSince,
        offlineDurationMs,
        onlineDurationMs,
        onlineSinceMs,
        onlineSinceLowerBound,
        presenceActivityAt,
        profile,
        userJoinCount,
        userTimeSpent,
        userUrl,
        visibleHomeLocationTarget
    } = info;
    const { remoteData, remoteErrors, remoteStatus, search } = remote;
    const { containerRef: tabScrollContainerRef, onScrollCapture } =
        useTabScrollMemory(activeTab, String(profile?.id ?? ''));
    const visitedTabs = useVisitedTabs(activeTab, String(profile?.id ?? ''));
    const {
        cloudMutualStatus,
        filteredCloudMutualFriends,
        filteredMutualFriends,
        mutualFriends,
        mutualOfficialUnavailable,
        mutualSort,
        visibleMutualFriends
    } = mutual;
    const {
        effectiveGroupSort,
        filteredProfileGroups,
        groupSearchActive,
        ownGroupCountText,
        profileGroups,
        remainingGroupCountText,
        userGroupSections
    } = groups;
    const { filteredProfileWorlds, profileWorlds, worldOrder, worldSort } =
        worlds;
    const { favoriteWorlds: favoriteWorldRows, filteredFavoriteWorlds } =
        favoriteWorlds;
    const {
        avatarReleaseStatus,
        avatarSort,
        currentUserId,
        profileAvatars,
        visibleProfileAvatars
    } = avatars;
    const {
        previousInstances,
        previousInstancesError,
        previousInstancesStatus
    } = history;
    const {
        changeAvatarReleaseStatus,
        changeAvatarSort,
        changeTab,
        changeWorldOrder,
        changeWorldSort,
        loadTab,
        onBackToInfo,
        onCopyUserId,
        onCopyUserUrl,
        onEditMemo,
        onEditSelfProfileDetails,
        onOpenBioHistory,
        onOpenFeed,
        onOpenInstanceHistory,
        onOpenUserUrl,
        onPreviousInstancesChange,
        onRefreshLocation,
        setGroupSort,
        setMutualSort,
        setSearch
    } = commands;
    const presenceLocationInstance = presence.locationInstance;
    const locationInstance = useMemo(() => {
        const locationInstanceSource =
            presenceLocationInstance &&
            typeof presenceLocationInstance === 'object'
                ? Object.fromEntries(Object.entries(presenceLocationInstance))
                : undefined;
        return locationInstanceSource
            ? {
                  ...locationInstanceSource,
                  capacity:
                      typeof locationInstanceSource.capacity === 'number'
                          ? locationInstanceSource.capacity
                          : undefined,
                  groupName:
                      typeof locationInstanceSource.groupName === 'string'
                          ? locationInstanceSource.groupName
                          : undefined,
                  recommendedCapacity:
                      typeof locationInstanceSource.recommendedCapacity ===
                      'number'
                          ? locationInstanceSource.recommendedCapacity
                          : undefined,
                  shortName:
                      typeof locationInstanceSource.shortName === 'string'
                          ? locationInstanceSource.shortName
                          : undefined
              }
            : undefined;
    }, [presenceLocationInstance]);
    const tabsWithCounts = tabs
        .filter((tab: EntityDialogTab & { hidden?: boolean }) => !tab.hidden)
        .map((tab: EntityDialogTab & { hidden?: boolean }) => {
            const tabCount = formatUserDialogTabCount(
                tab.value,
                tabCounts[tab.value]
            );
            if (!tabCount) {
                return tab;
            }
            return {
                ...tab,
                label: (
                    <span className="inline-flex items-baseline gap-1.5">
                        <span>{tab.label}</span>
                        <span
                            className={cn(
                                'text-muted-foreground text-[11px] leading-none font-medium tabular-nums',
                                tabCount.isZero && 'opacity-50'
                            )}
                        >
                            {tabCount.text}
                        </span>
                    </span>
                )
            };
        });
    const presenceSection: UserDialogPresenceSectionProps = {
        presence: {
            ...presence,
            currentUserId: presence.currentUserId || '',
            locationInstance
        },
        actions: {
            onRefreshLocation,
            onShowInstanceHistory: onOpenInstanceHistory
        }
    };
    const notesSection: UserDialogNotesSectionProps = {
        profile,
        hideUserNotes,
        memo,
        hideUserMemos,
        onEditMemo
    };
    const bioSection: UserDialogBioSectionProps = {
        profile,
        onEditBio: isCurrentUser ? onEditSelfProfileDetails : undefined
    };
    // 简介变更历史只给自己看：后端按 owner 账号分表，读的就是资料页上这个账号。
    const bioHistorySection: UserDialogBioHistorySectionProps | undefined =
        isCurrentUser && profile?.id ? { userId: profile.id } : undefined;
    const profileInfoSection: UserDialogProfileInfoSectionProps = {
        isCurrentUser,
        isFriend,
        profile,
        presenceActivityAt,
        userUrl,
        onCopyUserId,
        onCopyUserUrl,
        onOpenFeed,
        onOpenUserUrl
    };
    const activitySummarySection: UserDialogActivitySummarySectionProps = {
        friendedAt,
        relationshipHistory,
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
    };
    const homeLocationSection: UserDialogHomeLocationSectionProps = {
        isCurrentUser,
        visibleHomeLocationTarget
    };

    return (
        <div
            ref={tabScrollContainerRef}
            className="contents"
            onScrollCapture={onScrollCapture}
        >
            <EntityDialogTabs
                value={activeTab}
                onValueChange={changeTab}
                tabs={tabsWithCounts}
                keptTabs={visitedTabs}
                barClassName={
                    hasProfileBackground
                        ? PROFILE_BACKGROUND_TAB_BAR_CLASS_NAME
                        : undefined
                }
                activeColor={themeColors?.buttonColor || 'var(--primary)'}
            >
                <FreezeWhenHidden active={activeTab === 'info'}>
                    <UserDialogInfoTab
                        presenceSection={presenceSection}
                        notesSection={notesSection}
                        bioSection={bioSection}
                        bioHistorySection={bioHistorySection}
                        profileInfoSection={profileInfoSection}
                        activitySummarySection={activitySummarySection}
                        homeLocationSection={homeLocationSection}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'mutual'}>
                    <MemoMutualTab
                        mutualFriends={mutualFriends}
                        filteredMutualFriends={filteredMutualFriends}
                        visibleMutualFriends={visibleMutualFriends}
                        filteredCloudMutualFriends={filteredCloudMutualFriends}
                        cloudMutualStatus={cloudMutualStatus}
                        mutualOfficialUnavailable={mutualOfficialUnavailable}
                        remoteStatus={remoteStatus}
                        remoteErrors={remoteErrors}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        mutualSort={mutualSort}
                        setMutualSort={setMutualSort}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'groups'}>
                    <MemoGroupsTab
                        profileGroups={profileGroups}
                        filteredProfileGroups={filteredProfileGroups}
                        remoteStatus={remoteStatus}
                        remoteErrors={remoteErrors}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        effectiveGroupSort={effectiveGroupSort}
                        setGroupSort={setGroupSort}
                        isCurrentUser={isCurrentUser}
                        groupSearchActive={groupSearchActive}
                        userGroupSections={userGroupSections}
                        ownGroupCountText={ownGroupCountText}
                        remainingGroupCountText={remainingGroupCountText}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'worlds'}>
                    <MemoWorldsTab
                        filteredProfileWorlds={filteredProfileWorlds}
                        profileWorlds={profileWorlds}
                        remoteStatus={remoteStatus}
                        remoteErrors={remoteErrors}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        worldSort={worldSort}
                        changeWorldSort={changeWorldSort}
                        worldOrder={worldOrder}
                        changeWorldOrder={changeWorldOrder}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'favorite-worlds'}>
                    <MemoFavoriteWorldsTab
                        remoteData={remoteData}
                        favoriteWorlds={favoriteWorldRows}
                        filteredFavoriteWorlds={filteredFavoriteWorlds}
                        remoteStatus={remoteStatus}
                        remoteErrors={remoteErrors}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'avatars'}>
                    <MemoAvatarsTab
                        visibleProfileAvatars={visibleProfileAvatars}
                        profileAvatars={profileAvatars}
                        remoteStatus={remoteStatus}
                        remoteErrors={remoteErrors}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        profile={profile}
                        currentUserId={currentUserId}
                        avatarSort={avatarSort}
                        changeAvatarSort={changeAvatarSort}
                        avatarReleaseStatus={avatarReleaseStatus}
                        changeAvatarReleaseStatus={changeAvatarReleaseStatus}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'instance-history'}>
                    <MemoInstanceHistoryTab
                        previousInstances={previousInstances}
                        previousInstancesError={previousInstancesError}
                        previousInstancesStatus={previousInstancesStatus}
                        profile={profile}
                        onPreviousInstancesChange={onPreviousInstancesChange}
                        onBack={isCurrentUser ? null : onBackToInfo}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'bio-history'}>
                    <MemoBioHistoryTab
                        active={activeTab === 'bio-history'}
                        isCurrentUser={isCurrentUser}
                        onBack={onBackToInfo}
                        userId={profile?.id || ''}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'feed'}>
                    <MemoFeedTab
                        active={activeTab === 'feed'}
                        currentUserId={presence.currentUserId || null}
                        profile={profile}
                        onBack={onBackToInfo}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'activity'}>
                    <MemoActivityTab
                        profile={profile}
                        active={activeTab === 'activity'}
                    />
                </FreezeWhenHidden>
                <FreezeWhenHidden active={activeTab === 'json'}>
                    <MemoJsonTab profile={profile} />
                </FreezeWhenHidden>
            </EntityDialogTabs>
        </div>
    );
}
