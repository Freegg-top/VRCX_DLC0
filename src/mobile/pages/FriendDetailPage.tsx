import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAvatar } from '../components/MobileAvatar';
import { ProfileAvatarsTab } from '../components/profile/ProfileAvatarsTab';
import {
    buildFriendDetailView,
    buildProfileDetailView
} from '../components/profile/profileDetailView';
import { ProfileGroupsTab } from '../components/profile/ProfileGroupsTab';
import { ProfileInfoTab } from '../components/profile/ProfileInfoTab';
import { ProfileMemoTab } from '../components/profile/ProfileMemoTab';
import { ProfileMutualTab } from '../components/profile/ProfileMutualTab';
import { isProfileMemoEmpty } from '../components/profile/profileRows';
import {
    loadProfileAvatars,
    loadProfileAvatarUsage,
    loadProfileFavoriteWorlds,
    loadProfileGroups,
    loadProfileMemo,
    loadProfileMutualFriends,
    loadProfileVisitedWorlds,
    type ProfileTabLoadContext
} from '../components/profile/profileTabLoaders';
import {
    resolveActiveProfileTab,
    resolveVisibleProfileTabs,
    sameProfileTabSet,
    type ProfileTabId
} from '../components/profile/profileTabs';
import { ProfileTabBar } from '../components/profile/ProfileTabViews';
import {
    ProfileWorldsTab,
    type ProfileWorldsSection
} from '../components/profile/ProfileWorldsTab';
import { useProfileRemoteDetail } from '../components/profile/useProfileRemoteDetail';
import { useProfileRowScope } from '../components/profile/useProfileRowScope';
import {
    useProfileTabCounts,
    useProfileTabData
} from '../components/profile/useProfileTabData';

function isLoadedEmptyArray(state: { status: string; data: unknown }): boolean {
    return (
        state.status === 'ready' &&
        Array.isArray(state.data) &&
        state.data.length === 0
    );
}

/**
 * 好友 / 用户资料页（推入页）：顶部资料摘要 + 下方页签。
 *
 * - 「资料」页签是第 1 波的只读资料卡，字段不变；
 * - 其余页签（共同好友 / 群组 / 世界 / 模型 / 备注）**按需加载**：第一次点开才发
 *   命令，切回来用缓存；任何一个页签失败只显示它自己的内联错误 + 重试，
 *   不会把整页变成错误页；
 * - 非好友（名册里没有、按 userId 拉资料）只显示**有数据**的页签，其余隐藏；
 * - 名册里没有且拉不到档案时显示「找不到该用户」，不是错误页；
 * - 多账号：资料按**这一行属于哪个账号**取数 —— 聚合态只读（不显示写操作入口），
 *   聚焦态以聚焦账号身份取数，拿不到行归属账号就拒绝（不回退到当前会话账号）。
 */
export function FriendDetailPage() {
    const { t, i18n } = useTranslation('mobile');
    const { userId } = useParams();
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const targetId = userId ?? '';
    // 行归属账号 + 取数身份（与好友列表同一份合流名册）。
    const { friend, identity, scopeHydrated } = useProfileRowScope(targetId);
    const isFriend = Boolean(friend);
    const detail = useProfileRemoteDetail({
        userId: targetId,
        ownerUserId: identity.ok ? identity.ownerUserId : '',
        // 远端档案的动作身份：有行归属账号的行按行取（聚合态的行 owner / 聚焦副号）；
        // 非好友（名册里没有这一行）没有行归属账号，按当前会话取（零回归）。
        actingUserId: isFriend && identity.ok ? identity.actingUserId : null,
        isFriend,
        // 拿不到行归属账号时整页拒绝：一条取数命令都不发。
        enabled: identity.ok
    });

    const locale = i18n.resolvedLanguage || i18n.language;
    const readOnly = identity.ok && identity.readOnly;
    const actingUserId = identity.ok ? identity.actingUserId : null;
    const ownerUserIds = identity.ok ? identity.ownerUserIds : null;
    const loadContext = useMemo<ProfileTabLoadContext>(
        () => ({
            userId: targetId,
            actingUserId,
            ownerUserIds,
            endpoint: endpoint ?? ''
        }),
        [targetId, actingUserId, ownerUserIds, endpoint]
    );

    const [activeTab, setActiveTab] = useState<ProfileTabId>('info');
    const [hiddenTabs, setHiddenTabs] = useState<ProfileTabId[]>([]);
    const [worldsSection, setWorldsSection] =
        useState<ProfileWorldsSection>('visited');

    // 换了一个人：回到资料页签，清掉上一个人的隐藏记录。
    useEffect(() => {
        setActiveTab('info');
        setHiddenTabs([]);
        setWorldsSection(isFriend ? 'visited' : 'favorites');
    }, [targetId, isFriend]);

    const tabCounts = useProfileTabCounts({
        // 拿不到行归属账号时一个命令都不发（不给当前会话账号去猜）。
        userId: identity.ok ? targetId : '',
        actingUserId
    });

    const mutual = useProfileTabData({
        cacheKey: `${targetId}::mutual`,
        active: identity.ok && activeTab === 'mutual',
        load: () => loadProfileMutualFriends(loadContext)
    });
    const groups = useProfileTabData({
        cacheKey: `${targetId}::groups`,
        active: identity.ok && activeTab === 'groups',
        load: () => loadProfileGroups(loadContext)
    });
    const visitedWorlds = useProfileTabData({
        cacheKey: `${targetId}::worlds-visited`,
        active:
            identity.ok &&
            activeTab === 'worlds' &&
            worldsSection === 'visited',
        // 「去过的世界」是本机观察数据，只对好友展示。
        enabled: isFriend,
        load: () => loadProfileVisitedWorlds(loadContext)
    });
    const favoriteWorlds = useProfileTabData({
        cacheKey: `${targetId}::worlds-favorites`,
        active:
            identity.ok &&
            activeTab === 'worlds' &&
            worldsSection === 'favorites',
        load: () => loadProfileFavoriteWorlds(loadContext)
    });
    const avatars = useProfileTabData({
        cacheKey: `${targetId}::avatars`,
        active: identity.ok && activeTab === 'avatars',
        load: () => loadProfileAvatars(loadContext)
    });
    const avatarUsage = useProfileTabData({
        cacheKey: `${targetId}::avatar-usage`,
        active: identity.ok && activeTab === 'avatars',
        enabled: isFriend,
        load: () => loadProfileAvatarUsage(loadContext)
    });
    // 非好友的备注页签要靠「有没有备注」决定是否显示：本地读一次（很便宜）。
    // 聚合态不读备注：备注表按会话账号存，聚合视图里给别的账号的行显示它没有意义。
    const memo = useProfileTabData({
        cacheKey: `${targetId}::memo`,
        active: identity.ok && !readOnly && (activeTab === 'memo' || !isFriend),
        load: () => loadProfileMemo(loadContext)
    });

    // 非好友：页签加载完是空的就隐藏（计数命令不覆盖的页签只有这一条证据）。
    useEffect(() => {
        if (isFriend) {
            return;
        }
        const emptyTabs: ProfileTabId[] = [];
        if (isLoadedEmptyArray(mutual.state)) {
            emptyTabs.push('mutual');
        }
        if (isLoadedEmptyArray(groups.state)) {
            emptyTabs.push('groups');
        }
        if (isLoadedEmptyArray(favoriteWorlds.state)) {
            emptyTabs.push('worlds');
        }
        if (isLoadedEmptyArray(avatars.state)) {
            emptyTabs.push('avatars');
        }
        setHiddenTabs((current) =>
            sameProfileTabSet(current, emptyTabs) ? current : emptyTabs
        );
    }, [
        isFriend,
        mutual.state,
        groups.state,
        favoriteWorlds.state,
        avatars.state
    ]);

    const memoAvailable =
        !readOnly &&
        memo.state.status === 'ready' &&
        !isProfileMemoEmpty(memo.state.data);

    const visibleTabs = resolveVisibleProfileTabs({
        isFriend,
        countsState: tabCounts.state,
        counts: tabCounts.counts,
        memoAvailable,
        hiddenTabs
    }).filter((tab) => !(readOnly && tab === 'memo'));
    const currentTab = resolveActiveProfileTab(activeTab, visibleTabs);

    // 账号范围还没水合完：先不猜身份（否则会先按会话账号渲染一遍再切）。
    if (!scopeHydrated) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 items-center justify-center gap-2 px-6">
                <Spinner className="size-4" />
                <p className="text-muted-foreground text-sm">
                    {t('friends.detail_profile_loading')}
                </p>
            </div>
        );
    }

    // 聚合态拿不到行归属账号：拒绝，不回退到当前会话账号。
    if (!identity.ok) {
        return (
            <div className="mobile-scroll flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                <h2 className="text-base font-semibold">
                    {t('friends.detail_owner_missing')}
                </h2>
                <p className="text-muted-foreground text-sm leading-relaxed">
                    {t('friends.detail_owner_missing_hint')}
                </p>
            </div>
        );
    }

    // 非好友：等远端档案；拉不到就是「找不到该用户」。
    if (!friend) {
        if (detail.profileStatus === 'error') {
            return (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <h2 className="text-base font-semibold">
                        {t('friends.detail_not_found')}
                    </h2>
                    <p className="text-muted-foreground text-sm leading-relaxed">
                        {t('friends.detail_not_found_hint')}
                    </p>
                </div>
            );
        }
        if (!detail.profile) {
            return (
                <div className="mobile-scroll flex min-h-0 flex-1 items-center justify-center gap-2 px-6">
                    <Spinner className="size-4" />
                    <p className="text-muted-foreground text-sm">
                        {t('friends.detail_profile_loading')}
                    </p>
                </div>
            );
        }
    }

    const view = friend
        ? buildFriendDetailView(friend, detail, locale, t)
        : buildProfileDetailView(targetId, detail, locale, t);

    const worldsSections: ProfileWorldsSection[] = isFriend
        ? ['visited', 'favorites']
        : ['favorites'];

    return (
        <div className="mobile-scroll flex min-h-0 flex-1 flex-col pb-6">
            <div className="flex flex-col items-center gap-3 px-4 pt-6 pb-2">
                <MobileAvatar
                    imageUrl={view.avatarUrl}
                    name={view.displayName}
                    statusDotClassName={view.statusDotClassName}
                    className="size-20 [&_img]:size-full"
                />
                <div className="flex flex-col items-center gap-1">
                    <h2 className="text-lg font-semibold">
                        {view.displayName}
                    </h2>
                    {view.username ? (
                        <p className="text-muted-foreground text-sm">
                            @{view.username}
                        </p>
                    ) : null}
                    {!friend ? (
                        <span className="border-border text-muted-foreground mt-1 rounded-full border px-2 py-0.5 text-xs">
                            {t('friends.detail_not_friend')}
                        </span>
                    ) : null}
                    {readOnly ? (
                        <span className="border-border text-muted-foreground mt-1 rounded-full border px-2 py-0.5 text-xs">
                            {t('friends.detail_readonly')}
                        </span>
                    ) : null}
                </div>
                {friend && detail.profileStatus === 'loading' ? (
                    <p className="text-muted-foreground flex items-center gap-2 text-xs">
                        <Spinner className="size-3.5" />
                        {t('friends.detail_profile_loading')}
                    </p>
                ) : friend && detail.profileStatus === 'error' ? (
                    <p className="text-muted-foreground px-2 text-center text-xs">
                        {t('friends.detail_profile_unavailable')}
                    </p>
                ) : null}
            </div>

            <ProfileTabBar
                tabs={visibleTabs}
                activeTab={currentTab}
                counts={tabCounts.counts}
                onChange={setActiveTab}
            />

            <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
                {currentTab === 'info' ? (
                    <ProfileInfoTab
                        view={view}
                        friend={friend}
                        readOnly={readOnly}
                    />
                ) : null}
                {currentTab === 'mutual' ? (
                    <ProfileMutualTab
                        state={mutual.state}
                        onRetry={mutual.reload}
                    />
                ) : null}
                {currentTab === 'groups' ? (
                    <ProfileGroupsTab
                        state={groups.state}
                        onRetry={groups.reload}
                    />
                ) : null}
                {currentTab === 'worlds' ? (
                    <ProfileWorldsTab
                        section={worldsSection}
                        sections={worldsSections}
                        onSectionChange={setWorldsSection}
                        visited={visitedWorlds.state}
                        favorites={favoriteWorlds.state}
                        onRetryVisited={visitedWorlds.reload}
                        onRetryFavorites={favoriteWorlds.reload}
                        locale={locale}
                    />
                ) : null}
                {currentTab === 'avatars' ? (
                    <ProfileAvatarsTab
                        avatars={avatars.state}
                        usage={avatarUsage.state}
                        onRetryAvatars={avatars.reload}
                        onRetryUsage={avatarUsage.reload}
                        showUsage={isFriend}
                        locale={locale}
                    />
                ) : null}
                {currentTab === 'memo' ? (
                    <ProfileMemoTab
                        state={memo.state}
                        onRetry={memo.reload}
                        locale={locale}
                    />
                ) : null}
            </div>
        </div>
    );
}
