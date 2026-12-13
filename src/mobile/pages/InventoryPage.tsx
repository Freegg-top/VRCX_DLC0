import {
    ArchiveIcon,
    CircleAlertIcon,
    ImageIcon,
    PackageIcon,
    RefreshCwIcon,
    RotateCcwIcon,
    SearchIcon,
    ServerOffIcon,
    StarIcon,
    StarOffIcon,
    Trash2Icon,
    XIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAccountBoundLockedState } from '../components/accounts/MobileAccountBoundLockedState';
import { useMobileAccountScopeMode } from '../components/accounts/useMobileAccountScope';
import { InventoryConfirmSheet } from '../components/inventory/InventoryConfirmSheet';
import { InventoryDetailSheet } from '../components/inventory/InventoryDetailSheet';
import { InventoryFileCard } from '../components/inventory/InventoryFileCard';
import { InventoryImageViewer } from '../components/inventory/InventoryImageViewer';
import { InventoryItemCard } from '../components/inventory/InventoryItemCard';
import {
    MOBILE_INVENTORY_CATEGORY_DEFINITIONS,
    MOBILE_INVENTORY_CATEGORY_ORDER,
    buildMobileInventoryItemView,
    matchesMobileInventorySearch,
    matchesMobilePrintSearch,
    mobileInventoryScopeKey,
    mobilePrintFilterOfTab,
    resolveMobileInventorySubTab,
    resolveMobileInventoryTab,
    visibleMobileInventoryTabsForCategory,
    type MobileInventoryRow,
    type MobilePrintRow
} from '../components/inventory/inventoryModel';
import {
    InventoryRowActionSheet,
    type MobileInventoryRowAction
} from '../components/inventory/InventoryRowActionSheet';
import { InventorySelectionBar } from '../components/inventory/InventorySelectionBar';
import { PrintCard } from '../components/inventory/PrintCard';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import {
    archiveMobileInventoryItem,
    bindMobilePrintCleanup,
    cancelMobilePrintsBulk,
    closeMobileInventoryDetail,
    consumeMobileInventoryBundle,
    deleteMobileInventoryFile,
    deleteMobilePrint,
    deleteMobilePrintsBulk,
    loadMobileInventoryActive,
    loadMobileInventoryVisibility,
    openMobileInventoryDetail,
    refreshMobileInventory,
    resetMobileInventory,
    setMobileInventoryCategory,
    setMobileInventorySubTab,
    setMobilePrintFavorite,
    setMobilePrintFavoritesBulk,
    setMobileProfileDecorationEquipped,
    showMoreMobileInventory
} from '../runtime/mobileInventoryController';
import {
    mobileInventoryVisibleCount,
    useMobileInventoryStore
} from '../state/mobileInventoryStore';

type ActionTarget =
    | { kind: 'item'; row: MobileInventoryRow }
    | { kind: 'file'; row: MobileInventoryRow }
    | { kind: 'print'; row: MobilePrintRow };

type ConfirmState =
    | { kind: 'delete-print'; printId: string }
    | { kind: 'delete-file'; fileId: string }
    | { kind: 'bulk-delete'; printIds: string[]; lockedCount: number };

/**
 * 物品栏页（移动端）。
 *
 * 桌面是「分类标签页 + 子页签 + 网格」；手机上：
 * - 分类 / 子页签照桌面 `CATEGORY_DEFINITIONS` 原样搬过来（拍立得并进这一页当第 5 个
 *   分类，它的三个子页签就是桌面 `GalleryPrintsTab` 的收藏筛选）；
 * - 列表是单列卡片 + 客户端分页（「加载更多」），库存页签还有服务端翻页；
 * - 行上的主动作（拆礼包 / 装备 / 收藏）留在卡片上，其余收进底部面板；
 * - 动作结果不进 toast（手机端没有 toast 服务），落在页面顶部一行状态；
 * - 取数按聚焦账号，聚合态整页锁定（外壳已拦，这里只是兜底）。
 */
export function InventoryPage() {
    const { t } = useTranslation('mobile');
    const { mode, focusedUserId, activeUserId } = useMobileAccountScopeMode();
    const endpointDomain = useRuntimeStore(
        (state) => state.auth.currentUserEndpoint
    );
    const {
        hostUnavailable,
        ownerUserId,
        activeCategory,
        activeSubTabs,
        visibility,
        scopes,
        prints,
        favoriteIds,
        favoriteWarning,
        lastCleanup,
        selectionMode,
        selectedPrintIds,
        bulkRunning,
        bulkProgress,
        mutatingKey,
        profileDecorationPending,
        detail,
        preview,
        feedback,
        visibleCountByScope
    } = useMobileInventoryStore(
        useShallow((state) => ({
            hostUnavailable: state.hostUnavailable,
            ownerUserId: state.ownerUserId,
            activeCategory: state.activeCategory,
            activeSubTabs: state.activeSubTabs,
            visibility: state.visibility,
            scopes: state.scopes,
            prints: state.prints,
            favoriteIds: state.favoriteIds,
            favoriteWarning: state.favoriteWarning,
            lastCleanup: state.lastCleanup,
            selectionMode: state.selectionMode,
            selectedPrintIds: state.selectedPrintIds,
            bulkRunning: state.bulkRunning,
            bulkProgress: state.bulkProgress,
            mutatingKey: state.mutatingKey,
            profileDecorationPending: state.profileDecorationPending,
            detail: state.detail,
            preview: state.preview,
            feedback: state.feedback,
            visibleCountByScope: state.visibleCountByScope
        }))
    );

    const [query, setQuery] = useState('');
    const [attempted, setAttempted] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [actionTarget, setActionTarget] = useState<ActionTarget | null>(null);
    const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

    // 进页面：先读「显示 VRC 表情 / 贴纸」偏好（决定表情 / 贴纸的可见子页签），再拉当前作用域。
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            await loadMobileInventoryVisibility();
            await loadMobileInventoryActive();
            if (!cancelled) {
                setAttempted(true);
            }
        })();
        const unbindCleanup = bindMobilePrintCleanup();
        return () => {
            cancelled = true;
            unbindCleanup();
        };
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的行、收藏、选择全部作废。
    const ownerKey = `${mode}:${focusedUserId ?? ''}:${activeUserId}`;
    const ownerRef = useRef(ownerKey);
    useEffect(() => {
        if (ownerRef.current === ownerKey) {
            return;
        }
        ownerRef.current = ownerKey;
        resetMobileInventory({ keepTabs: true });
        setAttempted(false);
        void (async () => {
            await loadMobileInventoryVisibility();
            await loadMobileInventoryActive();
            setAttempted(true);
        })();
    }, [ownerKey]);

    const visibleTabs = useMemo(
        () => visibleMobileInventoryTabsForCategory(activeCategory, visibility),
        [activeCategory, visibility]
    );
    const activeTab = resolveMobileInventorySubTab(
        activeCategory,
        activeSubTabs[activeCategory],
        visibility
    );
    const definition = resolveMobileInventoryTab(activeCategory, activeTab);
    const scopeKey = mobileInventoryScopeKey(activeCategory, activeTab);
    const isPrints = activeCategory === 'prints';
    const isFileTab = definition?.source === 'file';
    const isEmptyTab = definition?.source === 'empty';

    const scope = scopes[scopeKey];
    const rows = isPrints ? prints.rows : (scope?.rows ?? []);
    const loading = isPrints ? prints.loading : Boolean(scope?.loading);
    const loadingMore = isPrints ? false : Boolean(scope?.loadingMore);
    const loaded = isPrints ? prints.loaded : Boolean(scope?.loaded);
    const error = isPrints ? prints.error : (scope?.error ?? null);
    const hasMoreServer = isPrints ? false : Boolean(scope?.hasMoreServer);

    const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
    const printFilter = mobilePrintFilterOfTab(activeTab);
    const filteredRows = useMemo<
        Array<MobileInventoryRow | MobilePrintRow>
    >(() => {
        const trimmedQuery = query.trim();
        if (isPrints) {
            let list = prints.rows;
            if (printFilter === 'favorites') {
                list = list.filter((print) => favoriteSet.has(print.id));
            } else if (printFilter === 'others') {
                list = list.filter((print) => !favoriteSet.has(print.id));
            }
            return trimmedQuery
                ? list.filter((print) =>
                      matchesMobilePrintSearch(print, trimmedQuery)
                  )
                : list;
        }
        const list = scopes[scopeKey]?.rows ?? [];
        return trimmedQuery
            ? list.filter((row) =>
                  matchesMobileInventorySearch(row, trimmedQuery)
              )
            : list;
    }, [
        favoriteSet,
        isPrints,
        printFilter,
        prints.rows,
        query,
        scopeKey,
        scopes
    ]);

    const visibleCount = mobileInventoryVisibleCount(
        visibleCountByScope,
        scopeKey
    );
    const visibleRows = filteredRows.slice(0, visibleCount);
    const hasMore = filteredRows.length > visibleCount || hasMoreServer;

    const selectedSet = useMemo(
        () => new Set(selectedPrintIds),
        [selectedPrintIds]
    );
    const deletablePrintIds = useMemo(
        () => selectedPrintIds.filter((id) => !favoriteSet.has(id)),
        [favoriteSet, selectedPrintIds]
    );
    const allVisibleSelected =
        visibleRows.length > 0 &&
        visibleRows.every((row) => selectedSet.has(String(row.id)));

    const noticeMessage = useMemo(() => {
        if (!isPrints) {
            return { tone: 'muted' as const, text: '' };
        }
        if (favoriteWarning?.kind === 'too_many_favorites') {
            return {
                tone: 'error' as const,
                text: t('inventory.print_favorite_warning', {
                    favorites: favoriteWarning.favorites,
                    max: favoriteWarning.max,
                    over: favoriteWarning.over
                })
            };
        }
        if (lastCleanup?.warning === 'too_many_favorites') {
            return {
                tone: 'error' as const,
                text: t('inventory.print_cleanup_warning', {
                    remaining: lastCleanup.remaining
                })
            };
        }
        if (lastCleanup && lastCleanup.deleted > 0) {
            return {
                tone: 'muted' as const,
                text: t('inventory.print_cleanup_deleted', {
                    count: lastCleanup.deleted,
                    remaining: lastCleanup.remaining
                })
            };
        }
        return { tone: 'muted' as const, text: '' };
    }, [favoriteWarning, isPrints, lastCleanup, t]);

    const busy = loading || refreshing;
    const rowIsMutating = (key: string) => mutatingKey === key;

    const refresh = () => {
        setRefreshing(true);
        void refreshMobileInventory().finally(() => setRefreshing(false));
    };

    const openPreview = (url: string, title: string) => {
        if (!url) {
            return;
        }
        useMobileInventoryStore.getState().openPreview({ url, title });
    };

    const buildItemActions = (
        row: MobileInventoryRow
    ): MobileInventoryRowAction[] => {
        const id = String(row.id ?? '');
        const archived = Boolean(row.isArchived || row.archived);
        const mutating = rowIsMutating(`inventory:${id}`);
        const view = buildMobileInventoryItemView(row, ownerUserId);
        return [
            {
                key: 'detail',
                label: t('inventory.action_detail'),
                Icon: PackageIcon,
                onSelect: () => openMobileInventoryDetail('item', row)
            },
            {
                key: 'preview',
                label: t('inventory.action_preview'),
                Icon: ImageIcon,
                onSelect: () =>
                    openPreview(view.previewUrl || view.imageUrl, view.title)
            },
            {
                key: archived ? 'unarchive' : 'archive',
                label: t(
                    archived
                        ? 'inventory.action_unarchive'
                        : 'inventory.action_archive'
                ),
                Icon: archived ? RotateCcwIcon : ArchiveIcon,
                disabled: mutating,
                onSelect: () => {
                    void archiveMobileInventoryItem(id, !archived);
                }
            }
        ];
    };

    const buildFileActions = (
        row: MobileInventoryRow
    ): MobileInventoryRowAction[] => {
        const id = String(row.id ?? '');
        return [
            {
                key: 'preview',
                label: t('inventory.action_preview'),
                Icon: ImageIcon,
                onSelect: () =>
                    openPreview(
                        String(row.versions?.at(-1)?.file?.url ?? ''),
                        String(row.displayName || row.name || id)
                    )
            },
            {
                key: 'delete',
                label: t('inventory.action_delete'),
                Icon: Trash2Icon,
                destructive: true,
                disabled: rowIsMutating(`file:${id}`),
                onSelect: () =>
                    setConfirmState({ kind: 'delete-file', fileId: id })
            }
        ];
    };

    const buildPrintActions = (
        row: MobilePrintRow
    ): MobileInventoryRowAction[] => {
        const id = String(row.id ?? '');
        const favorite = favoriteSet.has(id);
        const mutating =
            rowIsMutating(`prints:${id}`) ||
            rowIsMutating(`prints-favorite:${id}`);
        return [
            {
                key: 'detail',
                label: t('inventory.action_detail'),
                Icon: ImageIcon,
                onSelect: () => openMobileInventoryDetail('print', row)
            },
            {
                key: 'favorite',
                label: t(
                    favorite
                        ? 'inventory.action_unfavorite'
                        : 'inventory.action_favorite'
                ),
                Icon: favorite ? StarOffIcon : StarIcon,
                disabled: mutating,
                onSelect: () => {
                    void setMobilePrintFavorite(id, !favorite);
                }
            },
            {
                key: 'delete',
                label: favorite
                    ? t('inventory.print_delete_locked_favorite')
                    : t('inventory.action_delete_print'),
                Icon: Trash2Icon,
                destructive: true,
                disabled: mutating || favorite,
                onSelect: () =>
                    setConfirmState({ kind: 'delete-print', printId: id })
            }
        ];
    };

    const actionSheetActions: MobileInventoryRowAction[] = (() => {
        if (!actionTarget) {
            return [];
        }
        if (actionTarget.kind === 'item') {
            return buildItemActions(actionTarget.row);
        }
        if (actionTarget.kind === 'file') {
            return buildFileActions(actionTarget.row);
        }
        return buildPrintActions(actionTarget.row);
    })();

    const detailActions: MobileInventoryRowAction[] = (() => {
        if (!detail?.row) {
            return [];
        }
        if (detail.kind === 'print') {
            return buildPrintActions(detail.row as MobilePrintRow);
        }
        return buildItemActions(detail.row as MobileInventoryRow);
    })();

    if (mode === 'aggregate') {
        // 外壳已经整页锁定；这里只是兜底（页面被直接渲染时也不发命令、不显示别的账号的数据）。
        return <MobileAccountBoundLockedState reason="aggregate" />;
    }

    const showHostUnavailable = hostUnavailable;
    const showNoAccount =
        !showHostUnavailable && attempted && !ownerUserId && !loading;
    // 首次加载（含「偏好还没读完」的窗口）一律显示加载态，避免闪一下空态。
    const showInitialLoading =
        !showHostUnavailable &&
        !showNoAccount &&
        !loaded &&
        (loading || !attempted);
    const showInitialError =
        !showHostUnavailable &&
        !showNoAccount &&
        !loading &&
        Boolean(error) &&
        rows.length === 0;
    const showEmpty =
        !showHostUnavailable &&
        !showNoAccount &&
        !loading &&
        visibleRows.length === 0;

    const emptyText = query.trim()
        ? t('inventory.empty_search')
        : isPrints
          ? printFilter === 'favorites'
              ? t('inventory.empty_favorites')
              : t('inventory.empty_prints_description')
          : t('inventory.empty_description');

    const confirmDescription = (() => {
        if (!confirmState) {
            return '';
        }
        if (confirmState.kind === 'delete-print') {
            return t('inventory.confirm_delete_print_description');
        }
        if (confirmState.kind === 'delete-file') {
            return t('inventory.confirm_delete_file_description');
        }
        return confirmState.lockedCount > 0
            ? t('inventory.confirm_delete_bulk_locked', {
                  count: confirmState.lockedCount
              })
            : t('inventory.confirm_delete_bulk_description');
    })();

    const confirmTitle = (() => {
        if (!confirmState) {
            return '';
        }
        if (confirmState.kind === 'delete-print') {
            return t('inventory.confirm_delete_print_title');
        }
        if (confirmState.kind === 'delete-file') {
            return t('inventory.confirm_delete_file_title', {
                value: t(
                    MOBILE_INVENTORY_CATEGORY_DEFINITIONS[activeCategory]
                        .labelKey
                )
            });
        }
        return t('inventory.confirm_delete_bulk_title', {
            count: confirmState.printIds.length
        });
    })();

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <div className="flex items-center gap-1">
                    <div className="relative flex min-w-0 flex-1 items-center">
                        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                        <input
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder={t('inventory.search_placeholder')}
                            aria-label={t('inventory.search_placeholder')}
                            className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-full border pr-12 pl-9 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {query ? (
                            <button
                                type="button"
                                aria-label={t('inventory.search_clear')}
                                onClick={() => setQuery('')}
                                className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                            >
                                <XIcon className="size-4" />
                            </button>
                        ) : null}
                    </div>
                    {isPrints ? (
                        <button
                            type="button"
                            disabled={bulkRunning}
                            onClick={() =>
                                useMobileInventoryStore
                                    .getState()
                                    .setSelectionMode(!selectionMode)
                            }
                            className="border-border min-h-11 shrink-0 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                        >
                            {selectionMode
                                ? t('inventory.selection_done')
                                : t('inventory.select')}
                        </button>
                    ) : null}
                    <button
                        type="button"
                        aria-label={t('inventory.refresh')}
                        disabled={busy}
                        onClick={refresh}
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>

                <div
                    role="tablist"
                    aria-label={t('inventory.title')}
                    className="flex gap-1 overflow-x-auto"
                >
                    {MOBILE_INVENTORY_CATEGORY_ORDER.map((category) => (
                        <button
                            key={category}
                            type="button"
                            role="tab"
                            aria-selected={activeCategory === category}
                            onClick={() => setMobileInventoryCategory(category)}
                            className={cn(
                                'min-h-11 shrink-0 rounded-full px-4 text-sm transition-colors',
                                activeCategory === category
                                    ? 'bg-primary text-primary-foreground font-medium'
                                    : 'border-border text-muted-foreground border active:bg-[var(--state-pressed-surface)]'
                            )}
                        >
                            {t(
                                MOBILE_INVENTORY_CATEGORY_DEFINITIONS[category]
                                    .labelKey
                            )}
                            {category === 'prints' && prints.loaded ? (
                                <span
                                    aria-hidden="true"
                                    className="ml-1 text-[10px] tabular-nums opacity-70"
                                >
                                    {t('inventory.print_count', {
                                        count: prints.rows.length
                                    })}
                                </span>
                            ) : null}
                        </button>
                    ))}
                </div>

                {visibleTabs.length > 1 ? (
                    <div
                        role="tablist"
                        aria-label={t(
                            MOBILE_INVENTORY_CATEGORY_DEFINITIONS[
                                activeCategory
                            ].labelKey
                        )}
                        className="flex gap-1 overflow-x-auto"
                    >
                        {visibleTabs.map((tab) => (
                            <button
                                key={tab.key}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === tab.key}
                                onClick={() =>
                                    setMobileInventorySubTab(
                                        activeCategory,
                                        tab.key
                                    )
                                }
                                className={cn(
                                    'min-h-11 shrink-0 rounded-full border px-3 text-sm transition-colors',
                                    activeTab === tab.key
                                        ? 'border-primary bg-primary text-primary-foreground font-medium'
                                        : 'border-border text-muted-foreground active:bg-[var(--state-pressed-surface)]'
                                )}
                            >
                                {t(tab.labelKey)}
                            </button>
                        ))}
                    </div>
                ) : null}
            </div>

            {feedback ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    {feedback.tone === 'error' ? (
                        <SettingsFailure
                            message={t(feedback.key, feedback.values)}
                            detail={feedback.detail}
                        />
                    ) : (
                        <SettingsStatus
                            tone={
                                feedback.tone === 'success'
                                    ? 'success'
                                    : 'muted'
                            }
                        >
                            {t(feedback.key, feedback.values)}
                        </SettingsStatus>
                    )}
                </div>
            ) : null}

            {error && rows.length > 0 ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('inventory.error')}
                        detail={error}
                    />
                </div>
            ) : null}

            {noticeMessage.text ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <p
                        className={cn(
                            'flex items-start gap-2 px-1 text-xs leading-relaxed',
                            noticeMessage.tone === 'error'
                                ? 'text-destructive'
                                : 'text-muted-foreground'
                        )}
                    >
                        {noticeMessage.tone === 'error' ? (
                            <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
                        ) : null}
                        {noticeMessage.text}
                    </p>
                </div>
            ) : null}

            {showHostUnavailable ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('inventory.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('inventory.host_unavailable_hint')}
                    </p>
                </div>
            ) : showNoAccount ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <PackageIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('inventory.no_account')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('inventory.no_account_hint')}
                    </p>
                </div>
            ) : showInitialLoading ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('inventory.loading')}</p>
                </div>
            ) : showInitialError ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('inventory.error')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={refresh}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : showEmpty ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    {isPrints ? (
                        <ImageIcon className="size-7" />
                    ) : (
                        <PackageIcon className="size-7" />
                    )}
                    <p className="text-foreground text-base font-medium">
                        {isPrints && !query.trim()
                            ? t('inventory.empty_prints_title')
                            : t('inventory.empty_title')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {isEmptyTab ? t('inventory.empty_title') : emptyText}
                    </p>
                </div>
            ) : (
                <div className="mobile-scroll flex min-h-0 flex-1 flex-col gap-2 px-3 py-2">
                    {visibleRows.map((row) => {
                        const id = String(row.id ?? '');
                        if (isPrints) {
                            const print = row as MobilePrintRow;
                            return (
                                <PrintCard
                                    key={id}
                                    print={print}
                                    endpointDomain={endpointDomain}
                                    favorite={favoriteSet.has(id)}
                                    selectionMode={selectionMode}
                                    selected={selectedSet.has(id)}
                                    mutating={
                                        rowIsMutating(`prints:${id}`) ||
                                        rowIsMutating(
                                            `prints-favorite:${id}`
                                        ) ||
                                        bulkRunning
                                    }
                                    onOpen={() =>
                                        openMobileInventoryDetail(
                                            'print',
                                            print
                                        )
                                    }
                                    onToggleFavorite={() => {
                                        void setMobilePrintFavorite(
                                            id,
                                            !favoriteSet.has(id)
                                        );
                                    }}
                                    onOpenActions={() =>
                                        setActionTarget({
                                            kind: 'print',
                                            row: print
                                        })
                                    }
                                    onToggleSelected={() =>
                                        useMobileInventoryStore
                                            .getState()
                                            .togglePrintSelected(id)
                                    }
                                />
                            );
                        }
                        if (isFileTab) {
                            const file = row as MobileInventoryRow;
                            return (
                                <InventoryFileCard
                                    key={id}
                                    row={file}
                                    category={activeCategory}
                                    mutating={rowIsMutating(`file:${id}`)}
                                    onPreview={() =>
                                        openPreview(
                                            String(
                                                file.versions?.at(-1)?.file
                                                    ?.url ?? ''
                                            ),
                                            String(
                                                file.displayName ||
                                                    file.name ||
                                                    id
                                            )
                                        )
                                    }
                                    onOpenActions={() =>
                                        setActionTarget({
                                            kind: 'file',
                                            row: file
                                        })
                                    }
                                />
                            );
                        }
                        const item = row as MobileInventoryRow;
                        return (
                            <InventoryItemCard
                                key={id}
                                row={item}
                                ownerUserId={ownerUserId}
                                mutating={
                                    rowIsMutating(`inventory:${id}`) ||
                                    profileDecorationPending
                                }
                                onOpen={() =>
                                    openMobileInventoryDetail('item', item)
                                }
                                onOpenActions={() =>
                                    setActionTarget({ kind: 'item', row: item })
                                }
                                onPrimaryAction={(action) => {
                                    if (action === 'consume-bundle') {
                                        void consumeMobileInventoryBundle(id);
                                        return;
                                    }
                                    void setMobileProfileDecorationEquipped(
                                        item
                                    );
                                }}
                            />
                        );
                    })}

                    <div className="flex min-h-11 items-center justify-center px-4 py-1">
                        {loadingMore ? (
                            <span className="text-muted-foreground flex items-center gap-2 text-sm">
                                <Spinner className="size-4" />
                                {t('inventory.loading_more')}
                            </span>
                        ) : hasMore ? (
                            <button
                                type="button"
                                onClick={showMoreMobileInventory}
                                className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                            >
                                {t('inventory.show_more')}
                            </button>
                        ) : (
                            <span className="text-muted-foreground text-xs">
                                {t('inventory.all_loaded')}
                                {' · '}
                                {t('inventory.loaded_count', {
                                    count: filteredRows.length
                                })}
                            </span>
                        )}
                    </div>
                </div>
            )}

            {isPrints && selectionMode ? (
                <InventorySelectionBar
                    selectedCount={selectedPrintIds.length}
                    deletableCount={deletablePrintIds.length}
                    isAllSelected={allVisibleSelected}
                    busy={bulkRunning}
                    progress={bulkProgress}
                    onSelectAll={() =>
                        useMobileInventoryStore
                            .getState()
                            .setSelectedPrintIds(
                                visibleRows.map((row) => String(row.id ?? ''))
                            )
                    }
                    onClearSelection={() =>
                        useMobileInventoryStore.getState().clearSelection()
                    }
                    onFavorite={() => {
                        void setMobilePrintFavoritesBulk(
                            selectedPrintIds,
                            true
                        );
                    }}
                    onUnfavorite={() => {
                        void setMobilePrintFavoritesBulk(
                            selectedPrintIds,
                            false
                        );
                    }}
                    onDelete={() =>
                        setConfirmState({
                            kind: 'bulk-delete',
                            printIds: deletablePrintIds,
                            lockedCount:
                                selectedPrintIds.length -
                                deletablePrintIds.length
                        })
                    }
                    onCancel={cancelMobilePrintsBulk}
                />
            ) : null}

            <InventoryRowActionSheet
                open={Boolean(actionTarget)}
                title={
                    actionTarget
                        ? String(
                              (actionTarget.row as { name?: string }).name ||
                                  actionTarget.row.id ||
                                  ''
                          )
                        : ''
                }
                actions={actionSheetActions}
                onClose={() => setActionTarget(null)}
            />

            <InventoryDetailSheet
                detail={detail}
                ownerUserId={ownerUserId}
                endpointDomain={endpointDomain}
                actions={detailActions}
                onClose={closeMobileInventoryDetail}
                onPreview={openPreview}
            />

            <InventoryConfirmSheet
                open={Boolean(confirmState)}
                title={confirmTitle}
                description={confirmDescription}
                confirmLabel={t('inventory.confirm_delete')}
                busy={bulkRunning}
                onCancel={() => setConfirmState(null)}
                onConfirm={() => {
                    const target = confirmState;
                    setConfirmState(null);
                    if (!target) {
                        return;
                    }
                    if (target.kind === 'delete-print') {
                        void deleteMobilePrint(target.printId);
                        return;
                    }
                    if (target.kind === 'delete-file') {
                        void deleteMobileInventoryFile(target.fileId);
                        return;
                    }
                    void deleteMobilePrintsBulk(target.printIds);
                }}
            />

            <InventoryImageViewer
                preview={preview}
                onClose={() =>
                    useMobileInventoryStore.getState().closePreview()
                }
            />
        </div>
    );
}
