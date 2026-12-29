import { ChevronDownIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import { AccountSigilGroup } from '@/components/accounts/AccountSigilGroup';
import { useAccountIdentitiesByOwners } from '@/components/accounts/useFriendAccountIdentities';
import { EntityAvatar } from '@/components/EntityAvatar';
import { LaunchModeContextMenuGroup } from '@/components/launch/LaunchModeContextMenuGroup';
import { Location } from '@/components/Location';
import { normalizeSidebarFilterQuery } from '@/components/sidebar/friends-sidebar/friendsSidebarModel';
import type { ScopedGroupInstance } from '@/components/sidebar/group-instances/groupInstancesScope';
import { useVisibleGroupInstances } from '@/components/sidebar/group-instances/useVisibleGroupInstances';
import { handleSidebarRowArrowNavigation } from '@/components/sidebar/sidebarRowArrowNavigation';
import { useVirtualSidebarRows } from '@/components/sidebar/useVirtualSidebarRows';
import type {
    GroupInstanceRecord,
    GroupProfileRecord
} from '@/domain/entities/group';
import {
    groupInstanceGroupId,
    groupInstanceLocation,
    groupInstanceOccupancy,
    isOpenGroupInstance
} from '@/domain/instances/groupInstanceFacts';
import { cn } from '@/lib/utils';
import {
    commands,
    type SavedGroupFavoritesSnapshot
} from '@/platform/tauri/bindings';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { toSearchKey } from '@/services/confusables';
import { openGroupDialog } from '@/services/dialogService';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { selfInviteToInstance } from '@/services/launchService';
import { toast } from '@/services/toastService';
import { SAVED_GROUP_FAVORITES_CHANGED_EVENT } from '@/shared/events/savedGroupFavoritesEvents';
import { checkCanInviteSelf } from '@/shared/utils/invite';
import { parseLocation } from '@/shared/utils/location';
import { normalizeString } from '@/shared/utils/string';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { Collapsible, CollapsibleTrigger } from '@/ui/shadcn/collapsible';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuGroup,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuTrigger
} from '@/ui/shadcn/context-menu';
import { Skeleton } from '@/ui/shadcn/skeleton';

const GROUP_HEADER_ROW_SIZE = 38;
const GROUP_INSTANCE_ROW_SIZE = 49;
const GROUP_MESSAGE_ROW_SIZE = 64;
const GROUP_FOOTER_ROW_SIZE = 16;

type GroupSectionSidebarRow = {
    type: 'section';
    key: string;
    title: string;
};
type GroupCollectionSidebarRow = {
    type: 'collection';
    key: string;
    name: string;
    count: number;
};

type GroupHeaderSidebarRow = {
    type: 'group-header';
    key: string;
    groupId: string;
    name: string;
    count: number;
    isCollapsed: boolean;
    first: boolean;
    /** 聚合态：该分组下实例归属的账号（去重、按账号顺序）。 */
    ownerUserIds: readonly string[];
};
type GroupInstanceSidebarRow = {
    type: 'group-instance';
    key: string;
    instance: GroupInstanceRecord;
    /** 聚合态：这条实例属于哪些账号（跨账号同一实例会记多个）。 */
    ownerUserIds: readonly string[];
};
type GroupMessageSidebarRow = {
    type: 'message';
    key: string;
    text: string;
};
type GroupSkeletonSidebarRow = { type: 'skeleton'; key: string };
type GroupFooterSidebarRow = { type: 'footer'; key: string };
type GroupSidebarRow =
    | GroupSectionSidebarRow
    | GroupCollectionSidebarRow
    | GroupHeaderSidebarRow
    | GroupInstanceSidebarRow
    | GroupMessageSidebarRow
    | GroupSkeletonSidebarRow
    | GroupFooterSidebarRow;

function estimateGroupSidebarRowSize(row: GroupSidebarRow) {
    switch (row?.type) {
        case 'section':
            return 34;
        case 'collection':
            return 30;
        case 'group-header':
            return GROUP_HEADER_ROW_SIZE;
        case 'message':
        case 'skeleton':
            return GROUP_MESSAGE_ROW_SIZE;
        case 'footer':
            return GROUP_FOOTER_ROW_SIZE;
        default:
            return GROUP_INSTANCE_ROW_SIZE;
    }
}

function GroupHeaderRow({
    row,
    onToggleGroup
}: {
    row: GroupHeaderSidebarRow;
    onToggleGroup(groupId: string): void;
}) {
    const isOpen = !row.isCollapsed;
    // 聚合态分组头带账号纹章：这一组里的房间属于哪些账号。
    const ownerIdentities = useAccountIdentitiesByOwners(row.ownerUserIds);

    if (row.count === 0) {
        return (
            <Button
                type="button"
                variant="ghost"
                size="sm"
                className="w-full justify-start"
                onClick={() =>
                    openGroupDialog({ groupId: row.groupId, title: row.name })
                }
            >
                <span className="min-w-0 flex-1 truncate text-left">
                    {row.name} - 0
                </span>
                <AccountSigilGroup identities={ownerIdentities} />
            </Button>
        );
    }

    return (
        <Collapsible
            open={isOpen}
            onOpenChange={(nextOpen) => {
                if (nextOpen !== isOpen) {
                    onToggleGroup(row.groupId);
                }
            }}
        >
            <CollapsibleTrigger
                render={
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="w-full justify-between aria-expanded:bg-transparent aria-expanded:text-inherit dark:aria-expanded:bg-transparent"
                    >
                        <span className="min-w-0 flex-1 truncate text-left">
                            {row.name} - {row.count}
                        </span>
                        <AccountSigilGroup identities={ownerIdentities} />
                        <ChevronDownIcon
                            data-icon="inline-end"
                            className={cn(
                                'transition-transform',
                                !isOpen && '-rotate-90'
                            )}
                        />
                    </Button>
                }
            />
        </Collapsible>
    );
}

/** 聚合态分组头纹章：一组实例归属账号的并集（按先见顺序去重）。 */
function groupOwnerUserIds(rows: readonly ScopedGroupInstance[]): string[] {
    const ownerUserIds: string[] = [];
    for (const row of rows) {
        for (const ownerUserId of row.ownerUserIds) {
            if (!ownerUserIds.includes(ownerUserId)) {
                ownerUserIds.push(ownerUserId);
            }
        }
    }
    return ownerUserIds;
}

function resolveGroupName(instance: GroupInstanceRecord, groupId: string) {
    return (
        instance?.group?.name ||
        instance?.instance?.group?.name ||
        instance?.groupName ||
        instance?.name ||
        groupId ||
        'Group'
    );
}

function resolveGroupIconUrl(instance: GroupInstanceRecord) {
    const group = instance?.group || instance?.instance?.group || {};
    const candidates = [
        group.iconUrl,
        group.icon,
        group.thumbnailUrl,
        group.thumbnailImageUrl,
        group.imageUrl,
        group.image_url,
        group.bannerUrl,
        group.bannerImageUrl,
        instance?.groupIconUrl,
        instance?.groupIcon,
        instance?.groupThumbnailUrl,
        instance?.groupThumbnailImageUrl,
        instance?.iconUrl,
        instance?.icon,
        instance?.thumbnailUrl,
        instance?.thumbnailImageUrl,
        instance?.imageUrl,
        instance?.instance?.groupIconUrl,
        instance?.instance?.groupIcon,
        instance?.instance?.groupThumbnailUrl,
        instance?.instance?.groupThumbnailImageUrl,
        instance?.instance?.iconUrl,
        instance?.instance?.thumbnailUrl,
        instance?.instance?.thumbnailImageUrl,
        instance?.instance?.imageUrl
    ];
    return (
        candidates.find(
            (value): value is string =>
                typeof value === 'string' && Boolean(value.trim())
        ) || ''
    );
}

function isAgeGatedInstance(instance: GroupInstanceRecord) {
    return Boolean(
        instance?.ageGate ||
        instance?.instance?.ageGate ||
        instance?.location?.includes?.('~ageGate') ||
        instance?.instance?.location?.includes?.('~ageGate') ||
        groupInstanceLocation(instance).includes('~ageGate')
    );
}

function groupInstances(
    instances: ScopedGroupInstance[],
    groupOrder: string[] = []
) {
    const groups = new Map<string, ScopedGroupInstance[]>();
    for (const { instance, ownerUserIds, key } of instances) {
        const groupId = groupInstanceGroupId(instance);
        if (!groupId) {
            continue;
        }
        if (!groups.has(groupId)) {
            groups.set(groupId, []);
        }
        groups.get(groupId)?.push({ instance, ownerUserIds, key });
    }
    return Array.from(groups.entries()).sort((left, right) => {
        const leftOrder = groupOrder.indexOf(left[0]);
        const rightOrder = groupOrder.indexOf(right[0]);
        if (leftOrder >= 0 && rightOrder >= 0) {
            return leftOrder - rightOrder;
        }
        if (leftOrder >= 0) {
            return -1;
        }
        if (rightOrder >= 0) {
            return 1;
        }
        const leftName = resolveGroupName(left[1]?.[0]?.instance, left[0]);
        const rightName = resolveGroupName(right[1]?.[0]?.instance, right[0]);
        return (
            leftName.localeCompare(rightName) || left[0].localeCompare(right[0])
        );
    });
}

function GroupInstanceRow({
    instance,
    currentUserId,
    friendsMap,
    ownerUserIds
}: {
    instance: GroupInstanceRecord;
    currentUserId: string | null;
    friendsMap: Map<
        string,
        ReturnType<typeof useFriendRosterStore.getState>['friendsById'][string]
    >;
    /** 聚合态：这条实例属于哪些账号（行尾纹章）。 */
    ownerUserIds: readonly string[];
}) {
    const { t } = useTranslation();
    const ownerIdentities = useAccountIdentitiesByOwners(ownerUserIds);
    // 聚合态只读：自我邀请要「以某个账号的身份」发出，聚合时没有答案。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const groupId = groupInstanceGroupId(instance);
    const name = resolveGroupName(instance, groupId);
    const iconUrl = convertFileUrlToImageUrl(
        resolveGroupIconUrl(instance),
        128
    );
    const location = groupInstanceLocation(instance);
    const { userCount, capacity } = groupInstanceOccupancy(instance);
    const worldHint =
        normalizeString(instance?.world?.name) || instance?.worldName || '';
    const parsedLocation = parseLocation(location);
    const instanceRef = instance?.instance || instance;
    const canUseInstanceAction = Boolean(
        parsedLocation.isRealInstance &&
        parsedLocation.worldId &&
        parsedLocation.instanceId &&
        !instanceRef?.closedAt &&
        checkCanInviteSelf(location, {
            currentUserId: currentUserId || '',
            cachedInstances: new Map([[location, instanceRef]]),
            friends: friendsMap
        })
    );

    async function sendSelfInvite() {
        if (!canUseInstanceAction || accountActionsLocked) {
            return;
        }
        try {
            await selfInviteToInstance(location, parsedLocation.shortName);
            toast.add({
                type: 'success',
                title: t('message.invite.self_sent')
            });
        } catch (error) {
            toast.add({
                type: 'error',
                title:
                    error instanceof Error
                        ? error.message
                        : t(
                              'component.groups_sidebar.toast.failed_to_send_self_invite'
                          )
            });
        }
    }

    return (
        <ContextMenu>
            <ContextMenuTrigger
                render={
                    <div className="flex w-full items-center rounded-lg hover:bg-(--state-hover-surface)">
                        <Button
                            type="button"
                            variant="ghost"
                            className="h-auto min-w-0 flex-1 justify-start gap-2 p-1.5 text-left font-normal"
                            onClick={() =>
                                openGroupDialog({
                                    groupId,
                                    title: name,
                                    seedData: instance?.group || instance
                                })
                            }
                        >
                            <EntityAvatar kind="group" imageUrl={iconUrl} />
                            <AccountSigilGroup identities={ownerIdentities} />
                            <span className="min-w-0 flex-1">
                                <span className="block truncate leading-5 font-medium">
                                    {name}
                                    {userCount !== null || capacity !== null ? (
                                        <span className="ml-1 font-normal">
                                            ({userCount ?? '?'}/
                                            {capacity ?? '?'})
                                        </span>
                                    ) : null}
                                </span>
                                <span className="text-muted-foreground block truncate text-xs">
                                    {location ? (
                                        <Location
                                            location={location}
                                            hint={worldHint}
                                            grouphint={name}
                                            link={false}
                                            asButton={false}
                                            showGroupLink={false}
                                        />
                                    ) : (
                                        groupId
                                    )}
                                </span>
                            </span>
                        </Button>
                    </div>
                }
            />
            <ContextMenuContent className="w-max max-w-[calc(100vw-1rem)] min-w-52">
                <LaunchModeContextMenuGroup
                    disabled={!canUseInstanceAction}
                    instanceClosed={Boolean(instanceRef?.closedAt)}
                    errorMessage={t(
                        'component.groups_sidebar.toast.failed_to_launch_instance'
                    )}
                    location={location}
                    shortName={parsedLocation.shortName}
                />
                <ContextMenuSeparator />
                <ContextMenuGroup>
                    {accountActionsLocked ? (
                        <div
                            data-account-bound-actions-hint=""
                            className="text-muted-foreground px-1.5 py-1 text-xs"
                        >
                            {lockHint}
                        </div>
                    ) : null}
                    <ContextMenuItem
                        title={lockHint || undefined}
                        disabled={!canUseInstanceAction || accountActionsLocked}
                        onClick={() => {
                            sendSelfInvite();
                        }}
                    >
                        {t('dialog.user.info.self_invite_tooltip')}
                    </ContextMenuItem>
                </ContextMenuGroup>
            </ContextMenuContent>
        </ContextMenu>
    );
}

export function GroupsSidebar({ filterQuery = '' }: { filterQuery?: string }) {
    const { t } = useTranslation();
    const filterText = normalizeSidebarFilterQuery(filterQuery);
    // 多账号范围解析：单账号只读主 slot；聚焦只显示聚焦账号；聚合合并各在线账号。
    const {
        instances: scopedInstances,
        groupOrder,
        status,
        error
    } = useVisibleGroupInstances();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const [collapsedGroups, setCollapsedGroups] = useState(
        () => new Set<string>()
    );
    const [savedGroups, setSavedGroups] = useState<SavedGroupFavoritesSnapshot>(
        { collections: [] }
    );
    const [savedGroupProfiles, setSavedGroupProfiles] = useState<
        Map<string, GroupProfileRecord>
    >(new Map());
    const preferencesHydrated = usePreferencesStore(
        (state) => state.preferencesHydrated
    );
    const showAgeGatedInstancesPreference = usePreferencesStore(
        (state) => state.isAgeGatedInstancesVisible
    );
    const showAgeGatedInstances =
        preferencesHydrated && showAgeGatedInstancesPreference;
    const friendsMap = useMemo(
        () => new Map(Object.entries(friendsById || {})),
        [friendsById]
    );
    const visibleInstances = useMemo(
        () =>
            scopedInstances.filter(
                ({ instance }) =>
                    isOpenGroupInstance(instance) &&
                    (showAgeGatedInstances || !isAgeGatedInstance(instance))
            ),
        [scopedInstances, showAgeGatedInstances]
    );
    const groups = useMemo(
        () => groupInstances(visibleInstances, groupOrder || []),
        [groupOrder, visibleInstances]
    );

    const loadSavedGroups = useCallback(async () => {
        if (!currentUserId) {
            setSavedGroups({ collections: [] });
            setSavedGroupProfiles(new Map());
            return;
        }
        const next = await commands.appSavedGroupFavoritesGet();
        setSavedGroups(next);
        const groupIds = Array.from(
            new Set(
                next.collections.flatMap((collection) => collection.groupIds)
            )
        );
        const results = await Promise.allSettled(
            groupIds.map((groupId) =>
                groupProfileRepository.fetchGroupProfile({
                    groupId,
                    includeRoles: false
                })
            )
        );
        setSavedGroupProfiles(
            new Map(
                results.flatMap((result) =>
                    result.status === 'fulfilled'
                        ? [[result.value.id, result.value] as const]
                        : []
                )
            )
        );
    }, [currentUserId]);

    useEffect(() => {
        const refresh = () => {
            void loadSavedGroups().catch((loadError: unknown) =>
                console.warn('Failed to load saved groups:', loadError)
            );
        };
        refresh();
        window.addEventListener(SAVED_GROUP_FAVORITES_CHANGED_EVENT, refresh);
        return () =>
            window.removeEventListener(
                SAVED_GROUP_FAVORITES_CHANGED_EVENT,
                refresh
            );
    }, [loadSavedGroups]);

    function toggleGroup(groupId: string) {
        setCollapsedGroups((current) => {
            const next = new Set(current);
            if (next.has(groupId)) {
                next.delete(groupId);
            } else {
                next.add(groupId);
            }
            return next;
        });
    }

    const virtualRows = useMemo(() => {
        const nextRows: GroupSidebarRow[] = [];
        const groupsById = new Map(groups);
        const savedGroupIds = new Set(
            savedGroups.collections.flatMap((collection) => collection.groupIds)
        );
        const matchesFilter = (name: string) =>
            !filterText || toSearchKey(name).includes(filterText);
        const savedGroupName = (groupId: string) => {
            const groupRows = groupsById.get(groupId) || [];
            return (
                savedGroupProfiles.get(groupId)?.name ||
                resolveGroupName(groupRows[0]?.instance, groupId) ||
                groupId
            );
        };
        const savedCollections = savedGroups.collections
            .map((collection) => ({
                collection,
                groupIds: collection.groupIds.filter((groupId) =>
                    matchesFilter(savedGroupName(groupId))
                )
            }))
            .filter(({ groupIds }) => !filterText || groupIds.length);
        const otherGroups = groups.filter(
            ([groupId, groupRows]) =>
                !savedGroupIds.has(groupId) &&
                matchesFilter(resolveGroupName(groupRows[0]?.instance, groupId))
        );

        if (filterText && !savedCollections.length && !otherGroups.length) {
            return [
                {
                    type: 'message',
                    key: 'message:filter-empty',
                    text: t('side_panel.filter_no_results')
                },
                { type: 'footer', key: 'footer' }
            ] satisfies GroupSidebarRow[];
        }

        if (savedCollections.length) {
            nextRows.push({
                type: 'section',
                key: 'section:saved',
                title: t('saved_group_favorites.sidebar_saved', {
                    defaultValue: '收藏群组'
                })
            });
            savedCollections.forEach(({ collection, groupIds }) => {
                nextRows.push({
                    type: 'collection',
                    key: `collection:${collection.id}`,
                    name: collection.name,
                    count: groupIds.length
                });
                groupIds.forEach((groupId) => {
                    const groupRows = groupsById.get(groupId) || [];
                    const name = savedGroupName(groupId);
                    const isCollapsed = collapsedGroups.has(groupId);
                    nextRows.push({
                        type: 'group-header',
                        key: `saved-group:${collection.id}:${groupId}`,
                        groupId,
                        name,
                        count: groupRows.length,
                        isCollapsed,
                        first: false,
                        ownerUserIds: groupOwnerUserIds(groupRows)
                    });
                    if (!isCollapsed) {
                        groupRows.forEach((row) => {
                            nextRows.push({
                                type: 'group-instance',
                                key: `saved-group:${groupId}:${row.key}`,
                                instance: row.instance,
                                ownerUserIds: row.ownerUserIds
                            });
                        });
                    }
                });
            });
        }

        nextRows.push({
            type: 'section',
            key: 'section:other',
            title: t('saved_group_favorites.sidebar_other', {
                defaultValue: '其他活动群组'
            })
        });

        otherGroups.forEach(([groupId, groupRows], index) => {
            const name = resolveGroupName(groupRows[0]?.instance, groupId);
            const isCollapsed = collapsedGroups.has(groupId);
            nextRows.push({
                type: 'group-header',
                key: `group:${groupId}`,
                groupId,
                name,
                count: groupRows.length,
                isCollapsed,
                first: index === 0,
                ownerUserIds: groupOwnerUserIds(groupRows)
            });
            if (!isCollapsed) {
                groupRows.forEach((row) => {
                    nextRows.push({
                        type: 'group-instance',
                        key: `group:${groupId}:${row.key}`,
                        instance: row.instance,
                        ownerUserIds: row.ownerUserIds
                    });
                });
            }
        });

        if (!otherGroups.length) {
            if (status === 'error') {
                nextRows.push({
                    type: 'message',
                    key: 'message:empty',
                    text:
                        error ||
                        t('saved_group_favorites.sidebar_failed', {
                            defaultValue: '群组房间加载失败'
                        })
                });
            } else if (status === 'ready') {
                nextRows.push({
                    type: 'message',
                    key: 'message:empty-ready',
                    text: t('saved_group_favorites.sidebar_no_active', {
                        defaultValue: '没有其他活动群组房间'
                    })
                });
            } else if (!filterText) {
                for (let index = 0; index < 4; index += 1) {
                    nextRows.push({
                        type: 'skeleton',
                        key: `skeleton:group-instances:${index}`
                    });
                }
            }
        }

        nextRows.push({ type: 'footer', key: 'footer' });
        return nextRows;
    }, [
        collapsedGroups,
        error,
        filterText,
        groups,
        savedGroupProfiles,
        savedGroups.collections,
        status,
        t
    ]);

    const { getRowRef, viewportRef, virtualItems, totalSize } =
        useVirtualSidebarRows(virtualRows, estimateGroupSidebarRowSize);

    function renderVirtualRow(row: GroupSidebarRow) {
        switch (row?.type) {
            case 'section':
                return (
                    <div className="text-muted-foreground flex h-full items-end px-2 pb-1 text-xs font-semibold uppercase">
                        {row.title}
                    </div>
                );
            case 'collection':
                return (
                    <div className="flex h-full items-center justify-between px-2 text-sm font-medium">
                        <span className="truncate">{row.name}</span>
                        <span className="text-muted-foreground text-xs">
                            {row.count}
                        </span>
                    </div>
                );
            case 'group-header':
                return <GroupHeaderRow row={row} onToggleGroup={toggleGroup} />;
            case 'message':
                return (
                    <div className="text-muted-foreground rounded-md border border-dashed p-3 text-xs">
                        {row.text}
                    </div>
                );
            case 'skeleton':
                return (
                    <div className="flex items-center gap-2 rounded-md px-1.5 py-1.5">
                        <Skeleton className="size-10 shrink-0 rounded-[10px]" />
                        <div className="min-w-0 flex-1">
                            <Skeleton className="h-3.5 w-2/3" />
                            <Skeleton className="mt-2 h-3 w-4/5" />
                        </div>
                    </div>
                );
            case 'footer':
                return <div className="h-4" />;
            case 'group-instance':
                return (
                    <GroupInstanceRow
                        instance={row.instance}
                        currentUserId={currentUserId}
                        friendsMap={friendsMap}
                        ownerUserIds={row.ownerUserIds}
                    />
                );
        }
    }

    return (
        <div
            ref={viewportRef}
            role="presentation"
            className="relative h-full overflow-auto overflow-x-hidden"
            onKeyDown={handleSidebarRowArrowNavigation}
        >
            <div className="px-1.5 pt-1 pb-2.5">
                <div
                    className="relative w-full"
                    style={{ height: `${totalSize}px` }}
                >
                    {virtualItems.map((item) => (
                        <div
                            key={item.key}
                            ref={getRowRef(item.key)}
                            data-sidebar-row=""
                            className="absolute top-0 left-0 w-full"
                            style={{ transform: `translateY(${item.start}px)` }}
                        >
                            {renderVirtualRow(item.row)}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
