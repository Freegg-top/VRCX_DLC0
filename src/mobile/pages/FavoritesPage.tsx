import {
    CheckSquareIcon,
    DownloadIcon,
    RefreshCwIcon,
    SearchIcon,
    ServerOffIcon,
    StarIcon,
    XIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import type { FavoriteEntityKind } from '../bindings';
import { FavoriteCard } from '../components/favorites/FavoriteCard';
import { FavoriteGroupChips } from '../components/favorites/FavoriteGroupChips';
import { FavoriteGroupManageSheet } from '../components/favorites/FavoriteGroupManageSheet';
import { FavoriteItemActionSheet } from '../components/favorites/FavoriteItemActionSheet';
import { FavoritesConfirmSheet } from '../components/favorites/FavoritesConfirmSheet';
import {
    buildMobileFavoriteCopyTargets,
    buildMobileFavoriteDetailRequest,
    buildMobileFavoriteMoveTargets,
    buildMobileFavoriteView,
    buildMobileRemoteFavoritesByObjectId,
    moveMobileFavoritesToEdge,
    normalizeMobileFavoriteRecords,
    resolveMobileFavoriteAutoGroup,
    type MobileFavoriteGroupView,
    type MobileFavoriteItem,
    type MobileFavoriteProfile,
    type MobileFavoriteSortValue
} from '../components/favorites/favoritesModel';
import { FavoritesSelectionBar } from '../components/favorites/FavoritesSelectionBar';
import { FavoriteTransferSheet } from '../components/favorites/FavoriteTransferSheet';
import { useMobileAccountBoundRoster } from '../components/friendworlds/useMobileAccountBoundRoster';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import {
    bindMobileFavoritesEvents,
    bulkRemoveMobileFavorites,
    clearMobileAvatarHistory,
    clearMobileFavoriteSelection,
    clearMobileFavoritesNotice,
    clearMobileRemoteFavoriteGroup,
    createMobileLocalFavoriteGroup,
    deleteMobileLocalFavoriteGroup,
    loadMobileFavoriteCustomOrder,
    loadMobileFavorites,
    refreshMobileFavorites,
    removeMobileFavorite,
    renameMobileLocalFavoriteGroup,
    renameMobileRemoteFavoriteGroup,
    reorderMobileLocalFavoriteGroups,
    requestMobileFavoriteAvatarFallbacks,
    requestMobileFavoriteDetails,
    requestMobileFavoriteUsers,
    resetMobileFavorites,
    saveMobileFavoriteOrder,
    selectMobileFavoritesGroup,
    setMobileFavoriteSelection,
    setMobileFavoritesKind,
    setMobileFavoritesSearchMode,
    setMobileFavoritesSearchQuery,
    setMobileFavoritesSort,
    setMobileRemoteFavoriteGroupVisibility,
    showMoreMobileFavorites,
    toggleMobileFavoriteSelection,
    transferMobileFavorites
} from '../runtime/mobileFavoritesController';
import { useMobileFavoritesStore } from '../state/mobileFavoritesStore';

/**
 * 收藏页（账号绑定页面）。
 *
 * 桌面是「三栏：分组栏 + 虚拟网格 + 工具条」的三类收藏页（世界 / 模型 / 好友各一个路由）；
 * 手机端合成一页：
 * - 顶部分段控件切三类；
 * - 搜索（世界支持按标签）+ 排序；
 * - 横向分组胶囊 + 管理面板（新建 / 重命名 / 删除 / 排序 / 清空 / 可见性）；
 * - 卡片列表（客户端分页 + 加载更多）+ 条目动作面板（跳详情 / 移到别的分组 / 移出）；
 * - 多选批量条（移动 / 复制 / 批量移出 / 自定义顺序置顶置底）。
 *
 * 聚合态整页锁定（外壳接线），控制器在锁定态不发任何命令。
 */

const KIND_TABS: FavoriteEntityKind[] = ['world', 'avatar', 'friend'];

const SORT_VALUES: MobileFavoriteSortValue[] = [
    'name',
    'date',
    'players',
    'custom'
];

type ConfirmState = {
    title: string;
    description: string;
    confirmLabel: string;
    run: () => void | Promise<void>;
};

export function FavoritesPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const { owner, friendsById } = useMobileAccountBoundRoster();
    const endpointDomain = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );

    const {
        kind,
        status,
        error,
        snapshot,
        localWorldGroups,
        localWorldFavoritesByGroup,
        avatarHistory,
        detailsById,
        availabilityById,
        avatarFallbacksById,
        detailsStatus,
        knownUsersById,
        customOrderByGroup,
        selectedSource,
        selectedGroupKey,
        sortValue,
        searchQuery,
        searchMode,
        visibleCount,
        selectedKeys,
        refreshing,
        busyKey,
        notice
    } = useMobileFavoritesStore(
        useShallow((state) => ({
            kind: state.kind,
            status: state.status,
            error: state.error,
            snapshot: state.snapshot,
            localWorldGroups: state.localWorldGroups,
            localWorldFavoritesByGroup: state.localWorldFavoritesByGroup,
            avatarHistory: state.avatarHistory,
            detailsById: state.detailsById,
            availabilityById: state.availabilityById,
            avatarFallbacksById: state.avatarFallbacksById,
            detailsStatus: state.detailsStatus,
            knownUsersById: state.knownUsersById,
            customOrderByGroup: state.customOrderByGroup,
            selectedSource: state.selectedSource,
            selectedGroupKey: state.selectedGroupKey,
            sortValue: state.sortValue,
            searchQuery: state.searchQuery,
            searchMode: state.searchMode,
            visibleCount: state.visibleCount,
            selectedKeys: state.selectedKeys,
            refreshing: state.refreshing,
            busyKey: state.busyKey,
            notice: state.notice
        }))
    );

    const [manageOpen, setManageOpen] = useState(false);
    const [selectionMode, setSelectionMode] = useState(false);
    const [actionItem, setActionItem] = useState<MobileFavoriteItem | null>(
        null
    );
    const [transferState, setTransferState] = useState<{
        mode: 'move' | 'copy';
        items: MobileFavoriteItem[];
    } | null>(null);
    const [confirm, setConfirm] = useState<ConfirmState | null>(null);

    // 进页面取一次；事件对账在页面挂载期间常驻。
    useEffect(() => {
        void loadMobileFavorites();
        void loadMobileFavoriteCustomOrder();
        return bindMobileFavoritesEvents();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的镜像全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileFavorites();
        setSelectionMode(false);
        setActionItem(null);
        void loadMobileFavorites();
    }, [owner.ownerUserId]);

    const view = useMemo(
        () =>
            buildMobileFavoriteView({
                kind,
                snapshot,
                localWorldGroups,
                localWorldFavoritesByGroup,
                avatarHistory,
                detailsById,
                avatarFallbacksById,
                availabilityById,
                detailsStatus,
                friendsById: friendsById as unknown as Record<
                    string,
                    MobileFavoriteProfile | undefined
                >,
                knownUsersById,
                customOrderByGroup: customOrderByGroup ?? undefined,
                selectedSource,
                selectedGroupKey,
                sortValue,
                searchQuery,
                searchMode,
                endpointDomain,
                t
            }),
        [
            availabilityById,
            avatarFallbacksById,
            avatarHistory,
            customOrderByGroup,
            detailsById,
            detailsStatus,
            endpointDomain,
            friendsById,
            kind,
            knownUsersById,
            localWorldFavoritesByGroup,
            localWorldGroups,
            searchMode,
            searchQuery,
            selectedGroupKey,
            selectedSource,
            snapshot,
            sortValue,
            t
        ]
    );

    // 选中的分组失效（被删 / 首次加载）时自动落到一个有内容的分组（桌面同口径）。
    useEffect(() => {
        const next = resolveMobileFavoriteAutoGroup({
            remoteGroups: view.remoteGroups,
            localGroups: view.localGroups,
            historyGroups: view.historyGroups,
            selectedSource,
            selectedGroupKey
        });
        if (next) {
            selectMobileFavoritesGroup(next.source, next.key);
        }
    }, [
        selectedGroupKey,
        selectedSource,
        view.historyGroups,
        view.localGroups,
        view.remoteGroups
    ]);

    const visibleItems = useMemo(
        () => view.contentItems.slice(0, visibleCount),
        [view.contentItems, visibleCount]
    );
    const hasMore = view.contentItems.length > visibleCount;

    // 只给渲染出来的本地世界要详情（桌面 `setVisibleWorldIds` 同口径）。
    const visibleWorldIds = useMemo(
        () =>
            kind === 'world'
                ? visibleItems
                      .filter((item) => item.source === 'local')
                      .map((item) => item.id)
                : [],
        [kind, visibleItems]
    );

    const detailRequest = useMemo(
        () =>
            buildMobileFavoriteDetailRequest({
                kind,
                snapshot,
                localWorldFavoritesByGroup,
                selectedSource,
                selectedGroupKey,
                visibleWorldIds,
                loadAllRemoteDetails: view.isSearchActive
            }),
        [
            kind,
            localWorldFavoritesByGroup,
            selectedGroupKey,
            selectedSource,
            snapshot,
            view.isSearchActive,
            visibleWorldIds
        ]
    );
    const detailRequestKey = useMemo(
        () =>
            detailRequest
                ? [
                      detailRequest.kind,
                      detailRequest.favoriteIds.join(','),
                      detailRequest.requestedIds.join(','),
                      detailRequest.avatarTags.join(','),
                      detailRequest.groupTags.join(',')
                  ].join('|')
                : '',
        [detailRequest]
    );
    useEffect(() => {
        requestMobileFavoriteDetails(detailRequest);
        // detailRequestKey 是内容键：内容不变就不重发。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [detailRequestKey]);

    // 模型：远端水合没给结果的用本地缓存摘要兜底。
    const avatarIdsKey = useMemo(
        () =>
            kind === 'avatar'
                ? view.allItems.map((item) => item.id).join(',')
                : '',
        [kind, view.allItems]
    );
    useEffect(() => {
        if (kind !== 'avatar' || detailsStatus !== 'ready') {
            return;
        }
        requestMobileFavoriteAvatarFallbacks(
            view.allItems.map((item) => item.id)
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [avatarIdsKey, detailsStatus, kind]);

    // 好友：名册里没有的人补名字 / 头像。
    const friendIdsKey = useMemo(
        () =>
            kind === 'friend'
                ? view.allItems.map((item) => item.id).join(',')
                : '',
        [kind, view.allItems]
    );
    useEffect(() => {
        if (kind !== 'friend') {
            return;
        }
        requestMobileFavoriteUsers(
            view.allItems.map((item) => item.id),
            friendsById as unknown as Record<string, unknown>
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [friendIdsKey, kind]);

    const remoteFavoritesByObjectId = useMemo(
        () =>
            buildMobileRemoteFavoritesByObjectId(
                normalizeMobileFavoriteRecords(snapshot?.remoteFavoritesById)
            ),
        [snapshot]
    );

    const selectedItems = useMemo(
        () =>
            view.contentItems.filter((item) => selectedKeys.includes(item.key)),
        [selectedKeys, view.contentItems]
    );
    const isAllSelected =
        view.contentItems.length > 0 &&
        selectedItems.length === view.contentItems.length;

    const moveTargets = useMemo(
        () =>
            buildMobileFavoriteMoveTargets({
                remoteGroups: view.remoteGroups,
                localGroups: view.localGroups,
                selectedSource,
                selectedGroupKey,
                selectedItems,
                remoteFavoritesByObjectId
            }),
        [
            remoteFavoritesByObjectId,
            selectedGroupKey,
            selectedItems,
            selectedSource,
            view.localGroups,
            view.remoteGroups
        ]
    );
    const copyTargets = useMemo(
        () =>
            buildMobileFavoriteCopyTargets({
                remoteGroups: view.remoteGroups,
                localGroups: view.localGroups,
                selectedSource,
                selectedGroupKey,
                selectedItems,
                remoteFavoritesByObjectId
            }),
        [
            remoteFavoritesByObjectId,
            selectedGroupKey,
            selectedItems,
            selectedSource,
            view.localGroups,
            view.remoteGroups
        ]
    );

    /** 本地分组 + 自定义排序时才能存顺序（桌面 `canSaveOrder`）。 */
    const canSaveOrder =
        selectedSource === 'local' &&
        Boolean(view.selectedGroup) &&
        !view.hasSearchInput;
    const canReorder = canSaveOrder && sortValue === 'custom';

    const busy = refreshing || status === 'loading' || Boolean(busyKey);

    const openDetail = (item: MobileFavoriteItem) => {
        if (item.kind === 'world') {
            navigate(`/worlds/${item.id}`);
        } else if (item.kind === 'friend') {
            navigate(`/friend/${item.id}`);
        }
    };

    const runTransfer = async (
        items: MobileFavoriteItem[],
        targetGroup: MobileFavoriteGroupView,
        mode: 'move' | 'copy'
    ) => {
        setTransferState(null);
        const result = await transferMobileFavorites({
            items,
            targetGroup,
            mode,
            remoteGroups: view.remoteGroups,
            localGroups: view.localGroups
        });
        const lines: string[] = [];
        if (result.summary.restoredToSource > 0) {
            lines.push(
                t('favorites.notice.transfer_restored', {
                    count: result.summary.restoredToSource
                })
            );
        }
        if (result.summary.savedToLocalFallback > 0) {
            lines.push(
                t('favorites.notice.transfer_local_fallback', {
                    count: result.summary.savedToLocalFallback
                })
            );
        }
        if (result.summary.targetAddedSourceDeleteFailed > 0) {
            lines.push(
                t('favorites.notice.transfer_source_delete_failed', {
                    count: result.summary.targetAddedSourceDeleteFailed
                })
            );
        }
        if (result.summary.skippedAlreadyPresent > 0) {
            lines.push(
                t('favorites.notice.transfer_skipped', {
                    count: result.summary.skippedAlreadyPresent
                })
            );
        }
        const successKey =
            mode === 'copy'
                ? 'favorites.notice.copied'
                : 'favorites.notice.moved';
        if (result.failed === 0 && !lines.length) {
            useMobileFavoritesStore.getState().setNotice({
                tone: 'success',
                messageKey: successKey,
                values: { count: result.succeeded }
            });
            return;
        }
        useMobileFavoritesStore.getState().setNotice({
            tone: result.failed === 0 ? 'warning' : 'error',
            messageKey:
                result.failed === 0
                    ? successKey
                    : 'favorites.notice.transfer_partial',
            values: { succeeded: result.succeeded, failed: result.failed },
            detail:
                [...lines, result.failureDescription, result.lastError || '']
                    .filter(Boolean)
                    .join('\n') || null
        });
    };

    const moveSelectionToEdge = async (edge: 'top' | 'bottom') => {
        const groupKey = view.selectedGroup?.key;
        if (!groupKey || !canReorder) {
            return;
        }
        const entityIds = view.contentItems.map((item) => item.id);
        const selectedIds = new Set(selectedItems.map((item) => item.id));
        await saveMobileFavoriteOrder(
            groupKey,
            moveMobileFavoritesToEdge(entityIds, selectedIds, edge)
        );
    };

    const moveItemToEdge = async (
        item: MobileFavoriteItem,
        edge: 'top' | 'bottom'
    ) => {
        const groupKey = view.selectedGroup?.key;
        if (!groupKey || !canReorder) {
            return;
        }
        const entityIds = view.contentItems.map((entry) => entry.id);
        await saveMobileFavoriteOrder(
            groupKey,
            moveMobileFavoritesToEdge(entityIds, new Set([item.id]), edge)
        );
    };

    const sortOptions = SORT_VALUES.filter(
        (value) => value !== 'players' || kind === 'world'
    );

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <div
                    role="tablist"
                    aria-label={t('favorites.kind_label')}
                    className="grid grid-cols-3 gap-1"
                >
                    {KIND_TABS.map((entry) => (
                        <button
                            key={entry}
                            type="button"
                            role="tab"
                            aria-selected={kind === entry}
                            onClick={() => setMobileFavoritesKind(entry)}
                            className={cn(
                                'flex min-h-11 items-center justify-center rounded-full text-sm transition-colors',
                                kind === entry
                                    ? 'bg-primary text-primary-foreground font-medium'
                                    : 'border-border text-muted-foreground border active:bg-[var(--state-pressed-surface)]'
                            )}
                        >
                            {t(`favorites.kind.${entry}`)}
                        </button>
                    ))}
                </div>

                <div className="relative flex items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-5" />
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={(event) =>
                            setMobileFavoritesSearchQuery(event.target.value)
                        }
                        placeholder={t('favorites.search_placeholder')}
                        aria-label={t('favorites.search_label')}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-full border pr-12 pl-10 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {searchQuery ? (
                        <button
                            type="button"
                            aria-label={t('favorites.search_clear')}
                            onClick={() => setMobileFavoritesSearchQuery('')}
                            className="text-muted-foreground absolute right-1 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-5" />
                        </button>
                    ) : null}
                </div>

                {kind === 'world' ? (
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            aria-pressed={searchMode === 'name'}
                            onClick={() => setMobileFavoritesSearchMode('name')}
                            className={cn(
                                'min-h-11 rounded-full border px-4 text-sm',
                                searchMode === 'name'
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t('favorites.search_mode_name')}
                        </button>
                        <button
                            type="button"
                            aria-pressed={searchMode === 'tag'}
                            onClick={() => setMobileFavoritesSearchMode('tag')}
                            className={cn(
                                'min-h-11 rounded-full border px-4 text-sm',
                                searchMode === 'tag'
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t('favorites.search_mode_tag')}
                        </button>
                    </div>
                ) : null}

                <div className="mobile-scroll flex items-center gap-2 overflow-x-auto">
                    {sortOptions.map((value) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={sortValue === value}
                            onClick={() => setMobileFavoritesSort(value)}
                            className={cn(
                                'min-h-11 shrink-0 rounded-full border px-4 text-sm',
                                sortValue === value
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t(`favorites.sort.${value}`)}
                        </button>
                    ))}
                    <button
                        type="button"
                        aria-label={t('favorites.refresh')}
                        disabled={busy}
                        onClick={() => void refreshMobileFavorites()}
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {refreshing ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                    <button
                        type="button"
                        aria-label={t('favorites.open_import')}
                        onClick={() =>
                            navigate(`/favorites/import?kind=${kind}`)
                        }
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                    >
                        <DownloadIcon className="size-5" />
                    </button>
                    <button
                        type="button"
                        aria-label={t('favorites.selection.enter')}
                        aria-pressed={selectionMode}
                        onClick={() => {
                            setSelectionMode((value) => {
                                if (value) {
                                    clearMobileFavoriteSelection();
                                }
                                return !value;
                            });
                        }}
                        className={cn(
                            'flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]',
                            selectionMode
                                ? 'text-primary'
                                : 'text-muted-foreground'
                        )}
                    >
                        <CheckSquareIcon className="size-5" />
                    </button>
                </div>

                {!view.isSearchActive ? (
                    <FavoriteGroupChips
                        remoteGroups={view.remoteGroups}
                        localGroups={view.localGroups}
                        historyGroups={view.historyGroups}
                        selectedSource={selectedSource}
                        selectedGroupKey={selectedGroupKey}
                        onSelect={(source, key) =>
                            selectMobileFavoritesGroup(source, key)
                        }
                        onOpenManage={() => setManageOpen(true)}
                    />
                ) : null}
            </div>

            {notice ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    {notice.tone === 'error' ? (
                        <SettingsFailure
                            message={t(notice.messageKey, notice.values ?? {})}
                            detail={notice.detail}
                        />
                    ) : (
                        <SettingsStatus
                            tone={
                                notice.tone === 'warning' ? 'muted' : 'success'
                            }
                        >
                            {t(notice.messageKey, notice.values ?? {})}
                        </SettingsStatus>
                    )}
                    <button
                        type="button"
                        onClick={clearMobileFavoritesNotice}
                        className="text-muted-foreground min-h-11 px-1 text-xs"
                    >
                        {t('favorites.notice.dismiss')}
                    </button>
                </div>
            ) : null}

            {status === 'error' && snapshot ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('favorites.error.load_failed')}
                        detail={error}
                    />
                </div>
            ) : null}

            {status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('favorites.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('favorites.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'loading' && !snapshot ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('favorites.loading')}</p>
                </div>
            ) : status === 'error' && !snapshot ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('favorites.error.load_failed')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileFavorites()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : !visibleItems.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <StarIcon className="size-7" />
                    <p className="text-sm">
                        {view.isSearchActive
                            ? t('favorites.empty_search')
                            : t('favorites.empty')}
                    </p>
                </div>
            ) : (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-2">
                    {visibleItems.map((item) => (
                        <FavoriteCard
                            key={item.key}
                            item={item}
                            selectionActive={selectionMode}
                            selected={selectedKeys.includes(item.key)}
                            busy={busyKey === item.key}
                            showGroupLabel={view.isSearchActive}
                            onOpen={(entry) => setActionItem(entry)}
                            onToggleSelect={(entry) =>
                                toggleMobileFavoriteSelection(entry.key)
                            }
                        />
                    ))}
                    <div className="flex items-center justify-center py-2">
                        {hasMore ? (
                            <button
                                type="button"
                                onClick={showMoreMobileFavorites}
                                className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                            >
                                {t('favorites.show_more')}
                            </button>
                        ) : (
                            <span className="text-muted-foreground text-xs">
                                {t('favorites.all_loaded', {
                                    count: view.contentItems.length
                                })}
                            </span>
                        )}
                    </div>
                </div>
            )}

            <FavoritesSelectionBar
                active={selectionMode}
                selectedCount={selectedItems.length}
                isAllSelected={isAllSelected}
                canMove={moveTargets.length > 0}
                canCopy={copyTargets.length > 0}
                canReorder={canReorder}
                busy={busy}
                onSelectAll={() =>
                    setMobileFavoriteSelection(
                        isAllSelected
                            ? []
                            : view.contentItems.map((item) => item.key)
                    )
                }
                onClearSelection={() => {
                    clearMobileFavoriteSelection();
                    setSelectionMode(false);
                }}
                onMove={() =>
                    setTransferState({ mode: 'move', items: selectedItems })
                }
                onCopy={() =>
                    setTransferState({ mode: 'copy', items: selectedItems })
                }
                onBulkRemove={() =>
                    setConfirm({
                        title: t('favorites.confirm.bulk_remove_title', {
                            count: selectedItems.length
                        }),
                        description: t('favorites.confirm.cannot_undo'),
                        confirmLabel: t('favorites.action.remove'),
                        run: async () => {
                            await bulkRemoveMobileFavorites(selectedItems);
                            setSelectionMode(false);
                        }
                    })
                }
                onMoveToEdge={(edge) => void moveSelectionToEdge(edge)}
            />

            <FavoriteItemActionSheet
                open={Boolean(actionItem)}
                item={actionItem}
                canOpenDetail={
                    actionItem?.kind === 'world' ||
                    actionItem?.kind === 'friend'
                }
                canMove={actionItem ? actionItem.source !== 'history' : false}
                canReorder={canReorder && actionItem?.source === 'local'}
                busy={busy}
                onClose={() => setActionItem(null)}
                onOpenDetail={(item) => {
                    setActionItem(null);
                    openDetail(item);
                }}
                onMove={(item) => {
                    setActionItem(null);
                    setTransferState({ mode: 'move', items: [item] });
                }}
                onRemove={(item) => {
                    setActionItem(null);
                    setConfirm({
                        title: t(
                            item.source === 'local'
                                ? 'favorites.confirm.remove_local_title'
                                : 'favorites.confirm.remove_remote_title'
                        ),
                        description: t('favorites.confirm.remove_description', {
                            name: item.title || item.id,
                            group:
                                item.groupLabel || t('favorites.fallback.group')
                        }),
                        confirmLabel: t('favorites.action.remove'),
                        run: async () => {
                            await removeMobileFavorite(item);
                        }
                    });
                }}
                onMoveToEdge={(item, edge) => {
                    setActionItem(null);
                    void moveItemToEdge(item, edge);
                }}
            />

            <FavoriteTransferSheet
                open={Boolean(transferState)}
                mode={transferState?.mode ?? 'move'}
                targets={
                    transferState?.mode === 'copy' ? copyTargets : moveTargets
                }
                selectedCount={transferState?.items.length ?? 0}
                busy={busy}
                onClose={() => setTransferState(null)}
                onSelect={(target) => {
                    const state = transferState;
                    if (!state) {
                        return;
                    }
                    void runTransfer(state.items, target, state.mode);
                }}
            />

            <FavoriteGroupManageSheet
                open={manageOpen}
                remoteGroups={view.remoteGroups}
                localGroups={view.localGroups}
                historyGroups={view.historyGroups}
                busy={busy}
                onClose={() => setManageOpen(false)}
                onCreateLocalGroup={(name) =>
                    void createMobileLocalFavoriteGroup(name)
                }
                onRenameLocalGroup={(group, name) =>
                    void renameMobileLocalFavoriteGroup(group, name)
                }
                onDeleteLocalGroup={(group) =>
                    setConfirm({
                        title: t('favorites.confirm.delete_group_title'),
                        description: t(
                            'favorites.confirm.delete_group_description',
                            { name: group.label }
                        ),
                        confirmLabel: t('favorites.action.delete'),
                        run: async () => {
                            await deleteMobileLocalFavoriteGroup(group);
                        }
                    })
                }
                onMoveLocalGroup={(index, direction) => {
                    const keys = view.localGroups.map((group) => group.key);
                    const targetIndex = index + direction;
                    if (targetIndex < 0 || targetIndex >= keys.length) {
                        return;
                    }
                    const next = [...keys];
                    const [moved] = next.splice(index, 1);
                    next.splice(targetIndex, 0, moved);
                    void reorderMobileLocalFavoriteGroups(next);
                }}
                onRenameRemoteGroup={(group, name) =>
                    void renameMobileRemoteFavoriteGroup(group, name)
                }
                onChangeRemoteVisibility={(group, visibility) =>
                    void setMobileRemoteFavoriteGroupVisibility(
                        group,
                        visibility
                    )
                }
                onClearRemoteGroup={(group) =>
                    setConfirm({
                        title: t('favorites.confirm.clear_group_title'),
                        description: t(
                            'favorites.confirm.clear_group_description'
                        ),
                        confirmLabel: t('favorites.action.clear'),
                        run: async () => {
                            await clearMobileRemoteFavoriteGroup(group);
                        }
                    })
                }
                onClearHistory={() =>
                    setConfirm({
                        title: t('favorites.confirm.clear_history_title'),
                        description: t(
                            'favorites.confirm.clear_history_description'
                        ),
                        confirmLabel: t('favorites.action.clear'),
                        run: async () => {
                            await clearMobileAvatarHistory();
                        }
                    })
                }
            />

            <FavoritesConfirmSheet
                open={Boolean(confirm)}
                title={confirm?.title ?? ''}
                description={confirm?.description ?? ''}
                confirmLabel={confirm?.confirmLabel ?? ''}
                busy={busy}
                onCancel={() => setConfirm(null)}
                onConfirm={() => {
                    const state = confirm;
                    setConfirm(null);
                    void state?.run();
                }}
            />
        </div>
    );
}
