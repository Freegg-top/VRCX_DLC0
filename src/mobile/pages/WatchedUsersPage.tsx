import {
    PlusIcon,
    RefreshCwIcon,
    ScanEyeIcon,
    SearchIcon,
    ServerOffIcon,
    XIcon
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import {
    normalizeScopeUserId,
    resolveOwnerIdentities
} from '../components/accounts/mobileAccountScopeModel';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    canReadWatchedMutualSnapshot,
    filterWatchedRows,
    resolveWatchedRowActingUserId,
    sortWatchedRows,
    watchedActionFailureKey,
    watchedActionMode,
    type MobileWatchedRow
} from '../components/watched/watchedModel';
import { WatchedMutualSheet } from '../components/watched/WatchedMutualSheet';
import { WatchedRowActionSheet } from '../components/watched/WatchedRowActionSheet';
import { WatchedUserAddForm } from '../components/watched/WatchedUserAddForm';
import {
    WATCHED_ROW_HEIGHT,
    WatchedUserRow
} from '../components/watched/WatchedUserRow';
import {
    mobileQueryScopeKey,
    resolveMobileQueryScope
} from '../runtime/mobileQueryScope';
import {
    addMobileWatchedUser,
    loadMobileWatchedUsers,
    refreshMobileWatchedUsers,
    removeMobileWatchedUser
} from '../runtime/mobileWatchedController';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import { useMobileWatchedStore } from '../state/mobileWatchedStore';

type ActionTarget = { row: MobileWatchedRow; displayName: string };
type ActionFailure = { message: string; detail: string };

function getRowHeight(): number {
    return WATCHED_ROW_HEIGHT;
}

function getRowKey(row: MobileWatchedRow): string {
    return row.userId;
}

/**
 * 关注玩家页（推入页，标题栏由外壳提供）。
 *
 * - 列表：头像 / 显示名（实时档案优先）/ userId / 关注时间，聚合态每行挂账号纹章；
 * - 添加：user id + 展示名，聚合态禁用（没有确定账号可写）；
 * - 行操作：查看资料、共同好友、取消关注（带二次确认）；取消关注按行 owner 写入，
 *   一行被多个账号同时关注时拒绝（不猜）；
 * - 加载 / 空态 / 失败态（本地化文案 + 可展开原始详情）/ 未连接宿主。
 *
 * 账号范围口径（用户铁律）：聚合 = 跨账号只读合并 + 添加禁用；聚焦 = 只看该账号；
 * 行自带账号身份的动作按行执行，owner 缺失即拒绝。
 */
export function WatchedUsersPage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        rows,
        scopeKey,
        refreshing,
        pendingUserIds,
        profilesById
    } = useMobileWatchedStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            rows: state.rows,
            scopeKey: state.scopeKey,
            refreshing: state.refreshing,
            pendingUserIds: state.pendingUserIds,
            profilesById: state.profilesById
        }))
    );
    const multiAccountEnabled = useMobileAccountScopeStore(
        (state) => state.multiAccountEnabled
    );
    const scope = useMobileAccountScope();
    const sessionUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const sessionSnapshotId = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot?.id
    );

    // 与控制器同源的账号范围（控制器内部用 `readMobileQueryScope` 读同一份事实）。
    const queryScope = useMemo(
        () =>
            resolveMobileQueryScope({
                multiAccountEnabled,
                accounts: scope.accounts,
                focusedUserId: scope.focusedUserId,
                activeUserId:
                    normalizeScopeUserId(sessionUserId) ||
                    normalizeScopeUserId(sessionSnapshotId)
            }),
        [
            multiAccountEnabled,
            scope.accounts,
            scope.focusedUserId,
            sessionSnapshotId,
            sessionUserId
        ]
    );
    const expectedScopeKey = mobileQueryScopeKey(queryScope);
    const actionMode = watchedActionMode(queryScope);
    const isAggregate = actionMode === 'aggregate';

    const [search, setSearch] = useState('');
    const [addOpen, setAddOpen] = useState(false);
    const [actionTarget, setActionTarget] = useState<ActionTarget | null>(null);
    const [actionFailure, setActionFailure] = useState<ActionFailure | null>(
        null
    );
    const [mutualTarget, setMutualTarget] = useState<{
        userId: string;
        displayName: string;
    } | null>(null);

    // 范围变了（切聚焦账号 / 聚合 ↔ 聚焦）就重取；范围没变不重复取。
    useEffect(() => {
        void loadMobileWatchedUsers();
    }, [expectedScopeKey]);

    const resolveDisplayName = useCallback(
        (row: MobileWatchedRow) =>
            profilesById[row.userId]?.displayName ||
            row.displayName ||
            row.userId,
        [profilesById]
    );

    const accountNamesById = useMemo(() => {
        const names: Record<string, string> = {};
        for (const account of scope.accounts) {
            names[account.userId] = account.displayName;
        }
        return names;
    }, [scope.accounts]);

    const sortedRows = useMemo(() => sortWatchedRows(rows), [rows]);
    const visibleRows = useMemo(
        () => filterWatchedRows(sortedRows, search, resolveDisplayName),
        [resolveDisplayName, search, sortedRows]
    );

    const canReadMutual = canReadWatchedMutualSnapshot({
        mode: actionMode,
        focusedUserId: queryScope.focusedUserId,
        activeUserId: queryScope.activeUserId
    });

    const handleOpenActions = useCallback(
        (row: MobileWatchedRow, displayName: string) => {
            setActionFailure(null);
            setActionTarget({ row, displayName });
        },
        []
    );

    const handleCloseActions = useCallback(() => {
        setActionTarget(null);
        setActionFailure(null);
    }, []);

    const handleRemove = useCallback(
        (row: MobileWatchedRow) => {
            setActionFailure(null);
            void removeMobileWatchedUser({
                userId: row.userId,
                ownerUserIds: row.ownerUserIds
            }).then((result) => {
                if (result.ok) {
                    setActionTarget(null);
                    return;
                }
                setActionFailure({
                    message: t(watchedActionFailureKey(result.reason)),
                    detail: result.detail
                });
            });
        },
        [t]
    );

    const handleOpenMutual = useCallback(
        (row: MobileWatchedRow) => {
            setActionTarget(null);
            setActionFailure(null);
            setMutualTarget({
                userId: row.userId,
                displayName: resolveDisplayName(row)
            });
        },
        [resolveDisplayName]
    );

    const handleAdd = useCallback(
        (userId: string, displayName: string) =>
            addMobileWatchedUser({ userId, displayName }),
        []
    );

    const renderRow = useCallback(
        (row: MobileWatchedRow) => (
            <WatchedUserRow
                row={row}
                actingUserId={resolveWatchedRowActingUserId({
                    mode: actionMode,
                    focusedUserId: queryScope.focusedUserId,
                    activeUserId: queryScope.activeUserId,
                    rowOwnerUserIds: row.ownerUserIds
                })}
                ownerIdentities={resolveOwnerIdentities({
                    owners: row.ownerUserIds,
                    order: scope.order,
                    identitiesById: scope.identitiesById
                })}
                ownerLabel={(identity) =>
                    accountNamesById[identity.userId] ?? identity.abbreviation
                }
                pending={pendingUserIds.includes(row.userId)}
                onOpenActions={handleOpenActions}
            />
        ),
        [
            accountNamesById,
            actionMode,
            handleOpenActions,
            pendingUserIds,
            queryScope.activeUserId,
            queryScope.focusedUserId,
            scope.identitiesById,
            scope.order
        ]
    );

    // 范围刚变、控制器还没来得及清行的那一帧：按加载态处理，绝不显示旧范围的行。
    const isStale = status === 'ready' && scopeKey !== expectedScopeKey;
    const showLoading = status === 'loading' || isStale;
    const showHostUnavailable = !showLoading && status === 'host-unavailable';
    const showErrorState =
        !showLoading && status === 'error' && rows.length === 0;
    const showEmpty = !showLoading && status !== 'error' && rows.length === 0;
    const showList = !showLoading && rows.length > 0;

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 items-center gap-2 border-b px-3 py-2">
                <div className="relative flex min-w-0 flex-1 items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                    <input
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t('watched.search_placeholder')}
                        aria-label={t('watched.search_placeholder')}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-11 w-full rounded-full border pr-12 pl-9 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {search ? (
                        <button
                            type="button"
                            aria-label={t('common.close')}
                            onClick={() => setSearch('')}
                            className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-4" />
                        </button>
                    ) : null}
                </div>
                <button
                    type="button"
                    aria-expanded={addOpen}
                    aria-label={t(
                        addOpen
                            ? 'watched.add.toggle_close'
                            : 'watched.add.toggle'
                    )}
                    onClick={() => setAddOpen((open) => !open)}
                    className="text-muted-foreground hover:text-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                >
                    {addOpen ? (
                        <XIcon className="size-5" />
                    ) : (
                        <PlusIcon className="size-5" />
                    )}
                </button>
                <button
                    type="button"
                    aria-label={t('watched.refresh')}
                    disabled={refreshing}
                    onClick={() => void refreshMobileWatchedUsers()}
                    className="text-muted-foreground hover:text-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                >
                    {refreshing ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            {rows.length || isAggregate ? (
                <div className="border-border flex shrink-0 flex-col gap-1 border-b px-4 py-2">
                    {rows.length ? (
                        <span className="text-muted-foreground text-xs">
                            {t('watched.count', { count: rows.length })}
                        </span>
                    ) : null}
                    {isAggregate ? (
                        <p className="text-muted-foreground text-xs leading-relaxed">
                            {t('watched.aggregate_hint')}
                        </p>
                    ) : null}
                </div>
            ) : null}

            {status === 'error' && rows.length ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    <SettingsFailure
                        message={t('watched.load_failed')}
                        detail={error}
                    />
                </div>
            ) : null}

            {addOpen ? (
                <div className="shrink-0 px-4 pt-3">
                    <WatchedUserAddForm
                        disabled={isAggregate}
                        disabledHint={t('watched.add.disabled_aggregate')}
                        onAdd={handleAdd}
                    />
                </div>
            ) : null}

            {showLoading ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('watched.loading')}</p>
                </div>
            ) : showHostUnavailable ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('watched.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('watched.host_unavailable_hint')}
                    </p>
                </div>
            ) : showErrorState ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <ScanEyeIcon className="text-muted-foreground size-7" />
                    <div className="w-full max-w-sm">
                        <SettingsFailure
                            message={t('watched.load_failed')}
                            detail={error}
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => void refreshMobileWatchedUsers()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : showEmpty ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <ScanEyeIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('watched.empty_title')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('watched.empty_description')}
                    </p>
                    {!addOpen ? (
                        <button
                            type="button"
                            onClick={() => setAddOpen(true)}
                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('watched.add.toggle')}
                        </button>
                    ) : null}
                </div>
            ) : showList ? (
                <VirtualRowList
                    rows={visibleRows}
                    getRowHeight={getRowHeight}
                    getRowKey={getRowKey}
                    ariaLabel={t('watched.title')}
                    renderRow={renderRow}
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                            <p className="text-foreground text-base font-medium">
                                {t('watched.no_results_title')}
                            </p>
                            <p className="max-w-sm text-sm leading-relaxed">
                                {t('watched.no_results_description')}
                            </p>
                        </div>
                    }
                />
            ) : null}

            <WatchedRowActionSheet
                row={actionTarget?.row ?? null}
                displayName={actionTarget?.displayName ?? ''}
                pending={Boolean(
                    actionTarget &&
                    pendingUserIds.includes(actionTarget.row.userId)
                )}
                canReadMutual={canReadMutual}
                mutualHint={t('watched.row_actions.mutual_unavailable')}
                failure={actionFailure}
                onClose={handleCloseActions}
                onOpenMutual={handleOpenMutual}
                onRemove={handleRemove}
            />

            <WatchedMutualSheet
                open={Boolean(mutualTarget)}
                targetUserId={mutualTarget?.userId ?? ''}
                targetName={mutualTarget?.displayName ?? ''}
                onClose={() => setMutualTarget(null)}
            />
        </div>
    );
}
