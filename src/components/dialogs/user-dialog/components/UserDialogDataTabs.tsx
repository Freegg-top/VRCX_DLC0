import {
    ArrowDownWideNarrowIcon,
    ArrowUpNarrowWideIcon,
    ListIcon,
    WaypointsIcon
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { DialogInstanceHistoryList } from '@/components/dialogs/previous-instances-table/DialogInstanceHistoryList';
import { DIALOG_INSTANCE_HISTORY_LIMIT } from '@/components/dialogs/previous-instances-table/previousInstancesRows';
import { DialogErrorState } from '@/components/dialogs/previous-instances-table/PreviousInstancesViewParts';
import { UserActivityPanel } from '@/components/dialogs/UserActivityPanel';
import { useHasLicensedAvatars } from '@/components/economy/useHasLicensedAvatars';
import {
    ToolbarIconButton,
    ToolbarSegmented,
    type ToolbarSegmentOption
} from '@/components/layout/ToolbarControls';
import type { UserProfileEntity } from '@/domain/entities/user';
import { formatRelativeTime } from '@/lib/dateTime';
import { useDialogStore } from '@/state/dialogStore';
import { Badge } from '@/ui/shadcn/badge';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    EntityDialogTabContent,
    EntityRawJson
} from '../../EntityDialogScaffold';
import {
    userDialogAvatarReleaseStatusOptions,
    userDialogAvatarSortingOptions,
    userDialogMutualFriendSortingOptions,
    userDialogWorldSortingOptions,
    readUserDialogMutualView,
    writeUserDialogMutualView,
    type UserDialogMutualView
} from '../userDialogListOptions';
import { EntityList, FavoriteWorldGroups } from '../UserDialogViewParts';
import type { UserDialogProfileRecord } from '../useUserDialogProfileResource';
import type { useUserDialogSupplementalData } from '../useUserDialogSupplementalData';
import type { useUserDialogTabData } from '../useUserDialogTabData';
import { UserDialogMutualGraph } from './UserDialogMutualGraph';
import {
    UserDialogSearchHeader,
    UserDialogSortSelect
} from './UserDialogSearchHeader';
import { UserDialogTabCard } from './UserDialogTabCard';

type UserTabData = ReturnType<typeof useUserDialogTabData>;
type SupplementalData = ReturnType<typeof useUserDialogSupplementalData>;
type RemoteTabProps = Pick<
    UserTabData,
    'remoteStatus' | 'remoteErrors' | 'loadTab' | 'search' | 'setSearch'
>;

export function UserDialogMutualTab({
    mutualFriends,
    filteredMutualFriends,
    visibleMutualFriends,
    filteredCloudMutualFriends,
    cloudMutualStatus,
    mutualOfficialUnavailable,
    remoteStatus,
    remoteErrors,
    loadTab,
    search,
    setSearch,
    mutualSort,
    setMutualSort
}: RemoteTabProps &
    Pick<
        UserTabData,
        | 'mutualFriends'
        | 'filteredMutualFriends'
        | 'visibleMutualFriends'
        | 'filteredCloudMutualFriends'
        | 'cloudMutualStatus'
        | 'mutualOfficialUnavailable'
        | 'mutualSort'
        | 'setMutualSort'
    >) {
    const { t } = useTranslation();
    const [view, setView] = useState(readUserDialogMutualView);
    const showGraph =
        view === 'graph' &&
        (remoteStatus.mutual !== 'running' || mutualFriends.length > 0) &&
        !remoteErrors.mutual &&
        filteredMutualFriends.length > 0;
    const viewOptions = [
        {
            value: 'list',
            label: t('dialog.user.mutual_friends.view.list'),
            icon: ListIcon
        },
        {
            value: 'graph',
            label: t('view.charts.mutual_friend.tab_label'),
            icon: WaypointsIcon
        }
    ] satisfies ToolbarSegmentOption<UserDialogMutualView>[];
    // 云端行只在官方不可用（403/404）且没有历史行时出现；两者同时存在时，
    // 官方分区也挂上来源徽标，避免「混在一起不说明」。
    const cloudRows = useMemo(
        () =>
            filteredCloudMutualFriends.map((row) => ({
                id: row.id,
                displayName: row.displayName,
                iconUrl: row.iconUrl,
                $subtitle: t(
                    'dialog.user.mutual_friends.cloud_connection_stats',
                    {
                        count: row.coSeenCount,
                        lastSeen: row.lastSeen
                            ? formatRelativeTime(row.lastSeen, {
                                  minUnit: 'minute'
                              })
                            : t(
                                  'dialog.user.mutual_friends.cloud_last_seen_unknown'
                              )
                    }
                )
            })),
        [filteredCloudMutualFriends, t]
    );
    // 搜索把云端行全部过滤掉时不留空分区。
    const hasCloudRows = cloudRows.length > 0;
    const officialLoading = remoteStatus.mutual === 'running';
    // 官方不可用且一条历史行都没有时，不能落到「无共同好友」空态：
    // 那个空态会把「对方未公开」说成「确实没有」。
    const showOfficialList =
        !mutualOfficialUnavailable || visibleMutualFriends.length > 0;

    return (
        <EntityDialogTabContent value="mutual" frame>
            <UserDialogTabCard
                toolbar={
                    <UserDialogSearchHeader
                        searchKey="mutual"
                        tab="mutual"
                        rows={mutualFriends}
                        filteredRows={filteredMutualFriends}
                        placeholder={t(
                            'dialog.user.action.search_mutual_friends'
                        )}
                        remoteStatus={remoteStatus}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        views={
                            <>
                                <ToolbarSegmented
                                    iconOnly
                                    value={view}
                                    options={viewOptions}
                                    onValueChange={(nextView) => {
                                        setView(nextView);
                                        writeUserDialogMutualView(nextView);
                                    }}
                                />
                                {view === 'graph' ? null : (
                                    <UserDialogSortSelect
                                        value={mutualSort}
                                        options={
                                            userDialogMutualFriendSortingOptions
                                        }
                                        onValueChange={setMutualSort}
                                        disabled={
                                            remoteStatus.mutual === 'running'
                                        }
                                    />
                                )}
                            </>
                        }
                    />
                }
            >
                {showGraph ? (
                    <UserDialogMutualGraph rows={filteredMutualFriends} />
                ) : (
                    <>
                        {mutualOfficialUnavailable ? (
                            <div
                                role="note"
                                className="text-muted-foreground flex flex-col gap-1 text-xs"
                            >
                                <span>
                                    {t(
                                        'dialog.user.mutual_friends.official_unavailable_notice'
                                    )}
                                </span>
                                {cloudMutualStatus === 'running' ? (
                                    <span>{t('common.loading')}</span>
                                ) : null}
                                {cloudMutualStatus === 'unavailable' ? (
                                    <span>
                                        {t(
                                            'dialog.user.mutual_friends.cloud_unavailable_notice'
                                        )}
                                    </span>
                                ) : null}
                            </div>
                        ) : null}
                        {showOfficialList ? (
                            <section className="flex flex-col gap-2">
                                {hasCloudRows ? (
                                    <MutualSourceHeader
                                        hint={t(
                                            'dialog.user.mutual_friends.official_source_hint'
                                        )}
                                        badge={t(
                                            'dialog.user.mutual_friends.official_badge'
                                        )}
                                        official
                                    />
                                ) : null}
                                <EntityList
                                    rows={visibleMutualFriends}
                                    kind="user"
                                    loading={officialLoading}
                                    error={remoteErrors.mutual}
                                />
                            </section>
                        ) : null}
                        {hasCloudRows ? (
                            <section className="flex flex-col gap-2">
                                <MutualSourceHeader
                                    hint={t(
                                        'dialog.user.mutual_friends.cloud_fallback_hint'
                                    )}
                                    badge={t(
                                        'dialog.user.mutual_friends.cloud_badge'
                                    )}
                                />
                                <EntityList rows={cloudRows} kind="user" />
                            </section>
                        ) : null}
                    </>
                )}
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}

/** 共同好友分区的来源标注：官方行与云端行必须各自挂标签，不能混在一起。 */
function MutualSourceHeader({
    hint,
    badge,
    official = false
}: {
    hint: string;
    badge: string;
    official?: boolean;
}) {
    return (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="text-sm font-semibold">{hint}</span>
            <Badge
                variant={official ? 'outline' : 'secondary'}
                className="shrink-0 text-[10px]"
            >
                {badge}
            </Badge>
        </div>
    );
}

export function UserDialogWorldsTab({
    filteredProfileWorlds,
    profileWorlds,
    remoteStatus,
    remoteErrors,
    loadTab,
    search,
    setSearch,
    worldSort,
    changeWorldSort,
    worldOrder,
    changeWorldOrder
}: RemoteTabProps &
    Pick<
        UserTabData,
        | 'filteredProfileWorlds'
        | 'profileWorlds'
        | 'worldSort'
        | 'changeWorldSort'
        | 'worldOrder'
        | 'changeWorldOrder'
    >) {
    const { t } = useTranslation();

    return (
        <EntityDialogTabContent value="worlds" frame>
            <UserDialogTabCard
                toolbar={
                    <UserDialogSearchHeader
                        searchKey="worlds"
                        tab="worlds"
                        rows={profileWorlds}
                        filteredRows={filteredProfileWorlds}
                        placeholder={t('dialog.user.action.search_worlds')}
                        remoteStatus={remoteStatus}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        views={
                            <>
                                <UserDialogSortSelect
                                    value={worldSort}
                                    options={userDialogWorldSortingOptions}
                                    onValueChange={changeWorldSort}
                                    disabled={remoteStatus.worlds === 'running'}
                                />
                                <ToolbarIconButton
                                    icon={
                                        worldOrder === 'descending'
                                            ? ArrowDownWideNarrowIcon
                                            : ArrowUpNarrowWideIcon
                                    }
                                    label={t(
                                        worldOrder === 'descending'
                                            ? 'dialog.user.worlds.order.descending'
                                            : 'dialog.user.worlds.order.ascending'
                                    )}
                                    disabled={remoteStatus.worlds === 'running'}
                                    onClick={() =>
                                        changeWorldOrder(
                                            worldOrder === 'descending'
                                                ? 'ascending'
                                                : 'descending'
                                        )
                                    }
                                />
                            </>
                        }
                    />
                }
            >
                <EntityList
                    rows={filteredProfileWorlds}
                    kind="world"
                    loading={remoteStatus.worlds === 'running'}
                    error={remoteErrors.worlds}
                />
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}

export function UserDialogFavoriteWorldsTab({
    remoteData,
    favoriteWorlds,
    filteredFavoriteWorlds,
    remoteStatus,
    remoteErrors,
    loadTab,
    search,
    setSearch
}: RemoteTabProps &
    Pick<
        UserTabData,
        'remoteData' | 'favoriteWorlds' | 'filteredFavoriteWorlds'
    >) {
    const { t } = useTranslation();

    return (
        <EntityDialogTabContent value="favorite-worlds" frame>
            <FavoriteWorldGroups
                groups={remoteData.favoriteWorldGroups}
                rows={favoriteWorlds}
                search={search.favoriteWorlds}
                filteredRows={filteredFavoriteWorlds}
                loading={remoteStatus['favorite-worlds'] === 'running'}
                error={remoteErrors['favorite-worlds'] || ''}
                renderToolbar={(groupTabs) => (
                    <UserDialogSearchHeader
                        searchKey="favoriteWorlds"
                        tab="favorite-worlds"
                        rows={favoriteWorlds}
                        filteredRows={filteredFavoriteWorlds}
                        placeholder={t(
                            'dialog.user.action.search_favorite_worlds'
                        )}
                        remoteStatus={remoteStatus}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        views={groupTabs}
                    />
                )}
            >
                {({ toolbar, content }) => (
                    <UserDialogTabCard toolbar={toolbar}>
                        {content}
                    </UserDialogTabCard>
                )}
            </FavoriteWorldGroups>
        </EntityDialogTabContent>
    );
}

export function UserDialogAvatarsTab({
    visibleProfileAvatars,
    profileAvatars,
    remoteStatus,
    remoteErrors,
    loadTab,
    search,
    setSearch,
    profile,
    currentUserId,
    avatarSort,
    changeAvatarSort,
    avatarReleaseStatus,
    changeAvatarReleaseStatus
}: RemoteTabProps &
    Pick<
        UserTabData,
        | 'visibleProfileAvatars'
        | 'profileAvatars'
        | 'avatarSort'
        | 'changeAvatarSort'
        | 'avatarReleaseStatus'
        | 'changeAvatarReleaseStatus'
    > & {
        profile: UserDialogProfileRecord;
        currentUserId: string | null;
    }) {
    const { t } = useTranslation();
    const isCurrentUser = profile.id === currentUserId;
    const hasLicensedAvatars = useHasLicensedAvatars(isCurrentUser);
    const releaseStatusOptions = userDialogAvatarReleaseStatusOptions.filter(
        (option) =>
            option.value !== 'licensed' ||
            hasLicensedAvatars ||
            avatarReleaseStatus === 'licensed'
    );

    return (
        <EntityDialogTabContent value="avatars" frame>
            <UserDialogTabCard
                toolbar={
                    <UserDialogSearchHeader
                        searchKey="avatars"
                        tab="avatars"
                        rows={profileAvatars}
                        filteredRows={visibleProfileAvatars}
                        placeholder={t('dialog.user.action.search_avatars')}
                        remoteStatus={remoteStatus}
                        loadTab={loadTab}
                        search={search}
                        setSearch={setSearch}
                        views={
                            isCurrentUser ? (
                                <>
                                    <UserDialogSortSelect
                                        value={avatarSort}
                                        options={userDialogAvatarSortingOptions}
                                        onValueChange={changeAvatarSort}
                                        disabled={
                                            remoteStatus.avatars === 'running'
                                        }
                                    />
                                    <ToolbarSegmented
                                        value={avatarReleaseStatus}
                                        options={releaseStatusOptions.map(
                                            (option) => ({
                                                value: option.value,
                                                label: t(option.name)
                                            })
                                        )}
                                        onValueChange={
                                            changeAvatarReleaseStatus
                                        }
                                    />
                                </>
                            ) : undefined
                        }
                    />
                }
            >
                <EntityList
                    rows={visibleProfileAvatars}
                    kind="avatar"
                    loading={remoteStatus.avatars === 'running'}
                    error={remoteErrors.avatars}
                />
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}

export function UserDialogInstanceHistoryTab({
    previousInstances,
    previousInstancesError,
    previousInstancesStatus,
    profile,
    onPreviousInstancesChange,
    onBack
}: {
    previousInstances: SupplementalData['previousInstances'];
    previousInstancesError: SupplementalData['previousInstancesError'];
    previousInstancesStatus: SupplementalData['previousInstancesStatus'];
    profile: UserDialogProfileRecord;
    onPreviousInstancesChange: SupplementalData['setPreviousInstances'];
    onBack: (() => void) | null;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const closeDialog = useDialogStore((state) => state.closeDialog);
    const userId = profile?.id || profile?.userId || '';

    function openFullHistory(search: string) {
        const params = new URLSearchParams({ scope: 'user', id: userId });
        if (search) {
            params.set('q', search);
        }
        closeDialog();
        navigate(`/instance-history?${params.toString()}`);
    }

    return (
        <EntityDialogTabContent value="instance-history" frame>
            <UserDialogTabCard scroll={false}>
                {previousInstancesStatus === 'running' ? (
                    <div className="text-muted-foreground flex min-h-52 flex-1 items-center justify-center gap-2 text-sm">
                        <Spinner className="size-4" />
                        {t('common.loading')}
                    </div>
                ) : previousInstancesStatus === 'error' ? (
                    <DialogErrorState>
                        {previousInstancesError ||
                            t(
                                'view.instance_history.toast.failed_to_load_instance_history'
                            )}
                    </DialogErrorState>
                ) : (
                    <DialogInstanceHistoryList
                        instances={previousInstances}
                        variant="user"
                        truncatedLimit={DIALOG_INSTANCE_HISTORY_LIMIT}
                        onRowsChange={onPreviousInstancesChange}
                        onOpenFullHistory={userId ? openFullHistory : null}
                        onBack={onBack}
                        className="min-h-0 flex-1"
                    />
                )}
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}

export function UserDialogActivityTab({
    profile,
    active
}: {
    profile: UserDialogProfileRecord;
    active: boolean;
}) {
    return (
        <EntityDialogTabContent value="activity" frame>
            <UserDialogTabCard>
                <UserActivityPanel profile={profile} active={active} />
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}

export function UserDialogJsonTab({ profile }: { profile: UserProfileEntity }) {
    return (
        <EntityDialogTabContent value="json" frame>
            <UserDialogTabCard scroll={false}>
                <EntityRawJson value={profile} fill />
            </UserDialogTabCard>
        </EntityDialogTabContent>
    );
}
