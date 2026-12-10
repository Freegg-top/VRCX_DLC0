import {
    UserMinusIcon,
    UserRoundSearchIcon,
    WaypointsIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import {
    AccountBoundActionsHint,
    useAccountBoundActionLock
} from '@/components/accounts/accountBoundActionLock';
import { useMultiAccountUi } from '@/components/accounts/useMultiAccountMode';
import type { AppTable } from '@/components/data-table/appTable';
import { TableColumnVisibilityMenu } from '@/components/data-table/TableColumnVisibilityMenu';
import { PageToolbar, PageToolbarRow } from '@/components/layout/PageScaffold';
import {
    ToolbarActions,
    ToolbarOverflowMenu,
    ToolbarSearch,
    ToolbarStatus,
    ToolbarViews
} from '@/components/layout/ToolbarControls';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useRoomMutualScanStore } from '@/state/roomMutualScanStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Button } from '@/ui/shadcn/button';
import { DropdownMenuGroup, DropdownMenuItem } from '@/ui/shadcn/dropdown-menu';
import { Spinner } from '@/ui/shadcn/spinner';
import { Switch } from '@/ui/shadcn/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import type { FriendListRow } from '../friendListRows';
import {
    FriendListFilterDropdown,
    FriendListSearchScopeDropdown
} from './FriendListViewParts';

/**
 * 禁用态的提示壳：hint 为空时原样返回子节点（不产生任何额外 DOM）。
 * 按钮自身 disabled 不派发鼠标事件，所以 tooltip 挂在包裹的 span 上。
 */
function HintTooltip({
    hint,
    children
}: {
    hint: string;
    children: React.ReactElement;
}) {
    if (!hint) {
        return children;
    }
    return (
        <Tooltip>
            <TooltipTrigger
                render={<span className="inline-flex">{children}</span>}
            />
            <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
    );
}

export function FriendListToolbar({
    bulkModel,
    filterModel,
    loadModel,
    table,
    friendNumberRemap,
    toolbarCommands
}: {
    bulkModel: {
        bulkUnfriendMode: boolean;
        isBulkDeleting: boolean;
        selectedFriendCount: number;
    };
    filterModel: {
        activeSearchFilterIds: Set<string>;
        favoritesOnly: boolean;
        isFavoritesLoaded: boolean;
        searchQuery: string;
    };
    loadModel: {
        currentUserId: string | null;
        isLoadingUserDetails: boolean;
        isMutualFetching: boolean;
        isMutualOptOut: boolean;
        mutualProgress: { current: number; total: number };
    };
    table: AppTable<FriendListRow>;
    friendNumberRemap: boolean;
    toolbarCommands: {
        onBulkUnfriend: () => void;
        onBulkUnfriendModeChange: (value: boolean) => void;
        onLoadFriendUserDetails: () => void;
        onLoadMutualFriends: () => void;
        onResetTableLayout: () => void;
        onSearchChange: (value: string) => void;
        onSearchFilterChange: (value: Set<string>) => void;
        onToggleFavoritesOnly: () => void;
        onToggleFriendNumberRemap: (value: boolean) => void;
    };
}) {
    const { t } = useTranslation();
    // 聚合态只读：删好友 / 批量删好友必须绑定账号身份（页面已被门挡住，这里是入口层兜底）。
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    // 批量删好友命令没有 actingUserId，只能走活跃会话：聚焦非活跃账号时入口禁用 + 提示。
    // 活跃账号的判定与 resolveActingUserId() 保持同一口径（后端会话态镜像优先，
    // 否则回落 runtimeStore.auth）。
    const multiAccountUi = useMultiAccountUi();
    const focusedUserId = useAccountScopeStore((state) => state.focusedUserId);
    const authUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const sessionState = useRuntimeSessionStateStore(
        useShallow((state) => ({
            activeAccountUserId: state.activeAccountUserId,
            hydrated: state.hydrated,
            source: state.source
        }))
    );
    const activeUserId =
        sessionState.hydrated && sessionState.source === 'command'
            ? sessionState.activeAccountUserId
            : authUserId;
    const requiresActiveAccount = Boolean(
        multiAccountUi && focusedUserId && focusedUserId !== activeUserId
    );
    const bulkDisabled = accountActionsLocked || requiresActiveAccount;
    const bulkHint = requiresActiveAccount
        ? t('accounts.only_active_actions')
        : lockHint;
    // 「加载共同好友」「拉取缺失的字段」都已经支持非活跃账号
    // （appFriendProfileLoadStart / appMutualGraphFetchStart 都带归属账号），
    // 旧的「必须活跃账号」拦截是 stale 的。唯一该禁用的情况是解析不出归属账号：
    // 聚焦 → 聚焦账号；单账号 → 会话账号；聚合态（行的归属不止一个）解析不出 → 禁用。
    const listOwnerUserId = !multiAccountUi
        ? activeUserId || ''
        : focusedUserId || '';
    const cannotResolveOwner = !listOwnerUserId;
    const {
        activeSearchFilterIds,
        favoritesOnly,
        isFavoritesLoaded,
        searchQuery
    } = filterModel;
    const { bulkUnfriendMode, isBulkDeleting, selectedFriendCount } = bulkModel;
    const {
        currentUserId,
        isLoadingUserDetails,
        isMutualFetching,
        isMutualOptOut,
        mutualProgress
    } = loadModel;
    const {
        onBulkUnfriend,
        onBulkUnfriendModeChange,
        onLoadFriendUserDetails,
        onLoadMutualFriends,
        onResetTableLayout,
        onSearchChange,
        onSearchFilterChange,
        onToggleFavoritesOnly,
        onToggleFriendNumberRemap
    } = toolbarCommands;
    const roomMutualScanRunning = useRoomMutualScanStore(
        (state) => state.running
    );
    // 「已关闭共同好友显示」是活跃会话账号的快照：只有列表归属就是活跃账号时
    // 才对按钮生效，聚焦副号时不能拿另一个账号的开关把它锁住。
    const mutualOptOutApplies =
        isMutualOptOut && listOwnerUserId === (activeUserId || '');
    const statusDetail = isMutualFetching
        ? t('view.friend_list.loading.loading_mutual_friends_progress', {
              current: mutualProgress?.current ?? 0,
              total: mutualProgress?.total ?? 0
          })
        : '';

    if (bulkUnfriendMode) {
        return (
            <PageToolbar>
                <PageToolbarRow>
                    <ToolbarViews>
                        <span className="text-sm font-medium tabular-nums">
                            {t('view.friend_list.bulk_selected', {
                                count: selectedFriendCount
                            })}
                        </span>
                    </ToolbarViews>

                    <ToolbarSearch
                        value={searchQuery}
                        onValueChange={onSearchChange}
                        placeholder={t('view.friend_list.search_placeholder')}
                    />

                    <ToolbarActions>
                        <HintTooltip hint={bulkHint}>
                            <Button
                                type="button"
                                variant="destructive"
                                disabled={
                                    !selectedFriendCount ||
                                    isBulkDeleting ||
                                    bulkDisabled
                                }
                                onClick={onBulkUnfriend}
                            >
                                {isBulkDeleting ? (
                                    <Spinner data-icon="inline-start" />
                                ) : (
                                    <UserMinusIcon data-icon="inline-start" />
                                )}
                                {t('view.friend_list.bulk_unfriend_selection')}
                            </Button>
                        </HintTooltip>
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={isBulkDeleting}
                            onClick={() => onBulkUnfriendModeChange(false)}
                        >
                            {t('common.actions.cancel')}
                        </Button>
                    </ToolbarActions>
                </PageToolbarRow>

                {statusDetail ? (
                    <ToolbarStatus>{statusDetail}</ToolbarStatus>
                ) : null}
            </PageToolbar>
        );
    }

    return (
        <PageToolbar>
            <PageToolbarRow>
                <ToolbarViews>
                    <FriendListFilterDropdown
                        favoritesOnly={favoritesOnly}
                        isFavoritesLoaded={isFavoritesLoaded}
                        onToggleFavoritesOnly={onToggleFavoritesOnly}
                    />
                </ToolbarViews>

                <ToolbarSearch
                    value={searchQuery}
                    onValueChange={onSearchChange}
                    placeholder={t('view.friend_list.search_placeholder')}
                    trailing={
                        <FriendListSearchScopeDropdown
                            value={activeSearchFilterIds}
                            onChange={onSearchFilterChange}
                        />
                    }
                />

                <ToolbarActions>
                    <Tooltip>
                        <span className="text-muted-foreground mr-1 hidden items-center gap-1.5 text-xs sm:flex">
                            {t(
                                friendNumberRemap
                                    ? 'view.friend_list.friend_number_label_remapped'
                                    : 'view.friend_list.friend_number_label_official'
                            )}
                            <Switch
                                checked={friendNumberRemap}
                                disabled={!currentUserId}
                                aria-label={t(
                                    'view.friend_list.friend_number_toggle'
                                )}
                                onCheckedChange={onToggleFriendNumberRemap}
                            />
                        </span>
                    </Tooltip>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={
                            mutualOptOutApplies ||
                            isMutualFetching ||
                            roomMutualScanRunning ||
                            cannotResolveOwner
                        }
                        onClick={onLoadMutualFriends}
                    >
                        {isMutualFetching ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <WaypointsIcon data-icon="inline-start" />
                        )}
                        {t('view.friend_list.load_mutual_friends')}
                    </Button>
                    <Button
                        type="button"
                        variant="outline"
                        disabled={cannotResolveOwner}
                        onClick={onLoadFriendUserDetails}
                    >
                        {isLoadingUserDetails ? (
                            <Spinner data-icon="inline-start" />
                        ) : (
                            <UserRoundSearchIcon data-icon="inline-start" />
                        )}
                        {t('view.friend_list.load')}
                    </Button>
                    <TableColumnVisibilityMenu
                        table={table}
                        onResetLayout={onResetTableLayout}
                    />
                    <ToolbarOverflowMenu>
                        <DropdownMenuGroup>
                            <AccountBoundActionsHint
                                locked={accountActionsLocked}
                            />
                            {requiresActiveAccount ? (
                                <div
                                    data-bulk-unfriend-hint=""
                                    className="text-muted-foreground px-1.5 py-1 text-xs"
                                >
                                    {bulkHint}
                                </div>
                            ) : null}
                            <DropdownMenuItem
                                disabled={!currentUserId || bulkDisabled}
                                onClick={() => onBulkUnfriendModeChange(true)}
                            >
                                <UserMinusIcon data-icon="inline-start" />
                                {t('view.friend_list.bulk_unfriend')}
                            </DropdownMenuItem>
                        </DropdownMenuGroup>
                    </ToolbarOverflowMenu>
                </ToolbarActions>
            </PageToolbarRow>

            {statusDetail ? (
                <ToolbarStatus>{statusDetail}</ToolbarStatus>
            ) : null}
        </PageToolbar>
    );
}
