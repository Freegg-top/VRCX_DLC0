import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRoundIcon, ScanEyeIcon } from 'lucide-react';
import {
    useCallback,
    useDeferredValue,
    useEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { useAccountBoundActionLock } from '@/components/accounts/accountBoundActionLock';
import {
    EmptyState,
    LoadingState,
    PageScaffold
} from '@/components/layout/PageScaffold';
import {
    ToolbarRefreshButton,
    ToolbarSearch
} from '@/components/layout/ToolbarControls';
import {
    getIsolatedUserIds,
    isUserIsolated
} from '@/features/cloud-lookup/dlcxIsolated';
import { commands, type WatchedUser } from '@/platform/tauri/bindings';
import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import { toast } from '@/services/toastService';
import { callWithOwnerScope } from '@/shared/accounts/ownerDataScope';
import {
    selectDLCXAvailable,
    useDLCXSettingsStore
} from '@/state/dlcxSettingsStore';
import {
    normalizeWatchId,
    useDLCXWatchlistStore
} from '@/state/dlcxWatchlistStore';
import { useModalStore } from '@/state/modalStore';
import {
    getOwnerDataScope,
    useOwnerDataScopeKey
} from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useWatchedUsersStore } from '@/state/watchedUsersStore';
import { Button } from '@/ui/shadcn/button';

import { WatchedUserAddForm } from './WatchedUserAddForm';
import { WatchedUserRow, type WatchedUserSource } from './WatchedUserRow';

function watchedUsersQueryKey(ownerUserId: string, ownerScopeKey: string) {
    // 后端会自动读取当前账号；query key 仍需包含账号，防止切换账号后复用旧列表。
    // 多账号（第二波）：范围（聚焦/聚合）也进 key，聚焦切换时不会复用上一个范围的列表。
    return ['watched-users', ownerUserId, ownerScopeKey] as const;
}

function addedAtTimestamp(value: string) {
    const timestamp = Date.parse(value);
    return Number.isNaN(timestamp) ? 0 : timestamp;
}

/** 合并后的关注条目: 本地 sqlite 行与云端 watchlist 行按 userId 去重。 */
type WatchedUserEntry = WatchedUser & {
    sources: WatchedUserSource[];
};

export function WatchedUsersPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const confirm = useModalStore((state) => state.confirm);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const ownerUserId = currentUserId?.trim() || '';
    const ownerScopeKey = useOwnerDataScopeKey();
    const { locked: accountActionsLocked, lockHint } =
        useAccountBoundActionLock();
    const [search, setSearch] = useState('');
    const deferredSearch = useDeferredValue(search.trim().toLowerCase());
    const pendingRemovalIdsRef = useRef(new Set<string>());
    const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(
        () => new Set()
    );
    // 云端行没有本地快照名: 行组件解析出实时展示名后回传, 让搜索能命中云端行。
    const [resolvedNames, setResolvedNames] = useState<Record<string, string>>(
        {}
    );
    const [isolationToken, setIsolationToken] = useState(0);
    const [dlcxLoadFailed, setDlcxLoadFailed] = useState(false);

    const watchedUsersQuery = useQuery({
        queryKey: watchedUsersQueryKey(ownerUserId, ownerScopeKey),
        // 读命令带可选 ownerUserIds：聚焦只查该账号、聚合合并全部账号；
        // 单账号 / 总开关关时不传参数（零回归）。
        queryFn: () =>
            callWithOwnerScope(
                commands.appWatchedUsersList,
                getOwnerDataScope()
            ),
        enabled: Boolean(ownerUserId)
    });
    const localUsers = useMemo(() => {
        if (!ownerUserId) {
            return [];
        }
        // 最新关注的在最上；解析失败的时间按最早处理，避免顺序抖动。
        return [...(watchedUsersQuery.data ?? [])].sort(
            (left, right) =>
                addedAtTimestamp(right.addedAt) - addedAtTimestamp(left.addedAt)
        );
    }, [ownerUserId, watchedUsersQuery.data]);

    // 云端 watchlist (configs 表, 扁平数组) + DLCX 授权状态。
    const watchlist = useDLCXWatchlistStore((state) => state.watchlist);
    const ensureWatchlistLoaded = useDLCXWatchlistStore(
        (state) => state.ensureLoaded
    );
    const reloadWatchlist = useDLCXWatchlistStore((state) => state.reload);
    const addWatch = useDLCXWatchlistStore((state) => state.addWatch);
    const removeWatch = useDLCXWatchlistStore((state) => state.removeWatch);
    const dlcxStatus = useDLCXSettingsStore((state) => state.status);
    const licenseKey = useDLCXSettingsStore((state) => state.licenseKey);
    const licenseStatus = useDLCXSettingsStore((state) => state.licenseStatus);
    const ensureDLCXLoaded = useDLCXSettingsStore(
        (state) => state.ensureLoaded
    );
    const addCloudLookupTarget = useDLCXSettingsStore(
        (state) => state.addCloudLookupTarget
    );
    const available = selectDLCXAvailable({ licenseKey, licenseStatus });

    useEffect(() => {
        void ensureDLCXLoaded().catch(() => setDlcxLoadFailed(true));
        void ensureWatchlistLoaded();
    }, [ensureDLCXLoaded, ensureWatchlistLoaded]);

    // 隔离名单: fail-closed —— 名单不可知 (null) 时云端行一律不显示; 本地行不受影响。
    const [isolatedIds, setIsolatedIds] = useState<Set<string> | null>(null);
    useEffect(() => {
        if (!available) {
            setIsolatedIds(null);
            return;
        }
        let cancelled = false;
        void getIsolatedUserIds().then((ids) => {
            if (!cancelled) {
                setIsolatedIds(ids);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [available, isolationToken]);

    const entries = useMemo<WatchedUserEntry[]>(() => {
        if (!ownerUserId) {
            return [];
        }
        // 授权可用但名单请求失败时, 云端行 fail-closed; 无授权/失败时本地行不受影响。
        const cloudVisible = available && isolatedIds !== null;
        const byUserId = new Map<string, WatchedUserEntry>();
        if (cloudVisible) {
            for (const userId of watchlist) {
                if (isUserIsolated(userId, isolatedIds)) {
                    continue;
                }
                byUserId.set(userId, {
                    userId,
                    displayName: resolvedNames[userId] || '',
                    addedAt: '',
                    sources: ['cloud']
                });
            }
        }
        for (const user of localUsers) {
            if (isUserIsolated(user.userId, isolatedIds)) {
                continue;
            }
            const key = user.userId;
            const existing = byUserId.get(key);
            if (existing) {
                existing.sources = [...existing.sources, 'local'];
                existing.displayName =
                    existing.displayName || user.displayName || '';
                existing.addedAt = existing.addedAt || user.addedAt || '';
            } else {
                byUserId.set(key, {
                    userId: user.userId,
                    displayName:
                        resolvedNames[user.userId] || user.displayName || '',
                    addedAt: user.addedAt || '',
                    sources: ['local']
                });
            }
        }
        return [...byUserId.values()];
    }, [
        available,
        isolatedIds,
        localUsers,
        ownerUserId,
        resolvedNames,
        watchlist
    ]);

    const entriesById = useMemo(
        () => new Map(entries.map((entry) => [entry.userId, entry])),
        [entries]
    );

    const filteredEntries = useMemo(() => {
        if (!deferredSearch) {
            return entries;
        }
        // 与浏览历史一致：显示名或 userId 任一命中即可。
        return entries.filter(
            (entry) =>
                entry.displayName.toLowerCase().includes(deferredSearch) ||
                entry.userId.toLowerCase().includes(deferredSearch)
        );
    }, [deferredSearch, entries]);

    const handleResolvedName = useCallback(
        (userId: string, displayName: string) => {
            setResolvedNames((current) =>
                current[userId] === displayName
                    ? current
                    : { ...current, [userId]: displayName }
            );
        },
        []
    );

    const handleRefresh = useCallback(() => {
        void watchedUsersQuery.refetch();
        void reloadWatchlist();
        // 隔离名单有 5 分钟 TTL: 手动刷新时强制重取, 保证云端行即时可见。
        setIsolationToken((current) => current + 1);
    }, [reloadWatchlist, watchedUsersQuery]);

    const removeWatchedUser = useCallback(
        async (user: WatchedUser) => {
            const entry = entriesById.get(user.userId);
            if (!entry) {
                return;
            }
            // 同一 ID 同时存在于云端和本地时, 两侧都移除, 避免移除后残留成另一来源。
            const hasLocal = entry.sources.includes('local');
            const hasCloud = entry.sources.includes('cloud');
            if (hasLocal && (!ownerUserId || blockAccountBoundAction())) {
                return;
            }
            const removalKey = `${ownerUserId}:${entry.userId}`;
            if (pendingRemovalIdsRef.current.has(removalKey)) {
                return;
            }
            pendingRemovalIdsRef.current.add(removalKey);
            setRemovingIds(new Set(pendingRemovalIdsRef.current));
            let failed = false;
            try {
                if (hasCloud) {
                    try {
                        await removeWatch(entry.userId);
                    } catch {
                        failed = true;
                    }
                }
                if (hasLocal) {
                    try {
                        // 聚焦态：写聚焦账号自己的关注名单（后端命令带 ownerUserId）；
                        // 聚合态已被锁定；单账号 / 总开关关时范围为 null = 旧路径（活跃会话）。
                        const scope = getOwnerDataScope();
                        const removalOwnerUserId =
                            scope?.length === 1 ? scope[0] : null;
                        await commands.appWatchedUsersRemove(
                            entry.userId,
                            removalOwnerUserId
                        );
                        // 后端删除成功后才更新两个缓存，失败时界面不能丢行。
                        queryClient.setQueryData<WatchedUser[]>(
                            watchedUsersQueryKey(ownerUserId, ownerScopeKey),
                            (current) =>
                                current?.filter(
                                    (candidate) =>
                                        candidate.userId !== entry.userId
                                )
                        );
                        useWatchedUsersStore
                            .getState()
                            .setWatched(
                                removalOwnerUserId ?? ownerUserId,
                                entry.userId,
                                false
                            );
                    } catch {
                        failed = true;
                    }
                }
            } finally {
                pendingRemovalIdsRef.current.delete(removalKey);
                setRemovingIds(new Set(pendingRemovalIdsRef.current));
            }
            if (failed) {
                // 取消关注失败固定使用本地化文案，不透传后端错误信息。
                toast.add({
                    type: 'error',
                    title: t('watchedUsers.remove_failed')
                });
            }
        },
        [entriesById, ownerScopeKey, ownerUserId, queryClient, removeWatch, t]
    );

    // 取消关注是破坏性操作: 先弹项目统一的确认对话框, 确认后才真正移除。
    const requestRemoveWatchedUser = useCallback(
        async (user: WatchedUser) => {
            const entry = entriesById.get(user.userId);
            if (!entry) {
                return;
            }
            const name = entry.displayName.trim() || entry.userId;
            const result = await confirm({
                title: t('watchedUsers.remove_confirm.title', { name }),
                description: t('watchedUsers.remove_confirm.description'),
                confirmText: t('watchedUsers.remove_confirm.action'),
                cancelText: t('common.actions.cancel'),
                destructive: true
            });
            if (!result.ok) {
                return;
            }
            await removeWatchedUser(user);
        },
        [confirm, entriesById, removeWatchedUser, t]
    );

    const addWatchedUser = useCallback(
        async (userId: string, displayName: string) => {
            const id = normalizeWatchId(userId);
            if (!id) {
                toast.add({
                    type: 'error',
                    title: t('watchedUsers.add.invalid')
                });
                return false;
            }
            if (entriesById.has(id) || entriesById.has(userId)) {
                toast.add({
                    type: 'error',
                    title: t('watchedUsers.add.duplicate')
                });
                return false;
            }
            const name = displayName.trim() || id;
            if (available) {
                // 有 license: 写云端 watchlist (configs 表扁平数组)。
                try {
                    const added = await addWatch(id);
                    if (!added) {
                        toast.add({
                            type: 'error',
                            title: t('watchedUsers.add.duplicate')
                        });
                        return false;
                    }
                } catch {
                    toast.add({
                        type: 'error',
                        title: t('watchedUsers.add.failed')
                    });
                    return false;
                }
            } else {
                // 无 license: 写本地关注表。
                if (!ownerUserId || blockAccountBoundAction()) {
                    toast.add({
                        type: 'error',
                        title: t('watchedUsers.add.failed')
                    });
                    return false;
                }
                try {
                    const scope = getOwnerDataScope();
                    const addOwnerUserId =
                        scope?.length === 1 ? scope[0] : null;
                    const added = await commands.appWatchedUsersAdd(
                        id,
                        name,
                        addOwnerUserId
                    );
                    queryClient.setQueryData<WatchedUser[]>(
                        watchedUsersQueryKey(ownerUserId, ownerScopeKey),
                        (current) => [
                            ...(current ?? []).filter(
                                (candidate) => candidate.userId !== added.userId
                            ),
                            added
                        ]
                    );
                    useWatchedUsersStore
                        .getState()
                        .setWatched(
                            addOwnerUserId ?? ownerUserId,
                            id,
                            true,
                            name
                        );
                } catch {
                    toast.add({
                        type: 'error',
                        title: t('watchedUsers.add.failed')
                    });
                    return false;
                }
            }
            toast.add({
                type: 'success',
                title: t('watchedUsers.add.added', { name })
            });
            return true;
        },
        [
            addWatch,
            available,
            entriesById,
            ownerScopeKey,
            ownerUserId,
            queryClient,
            t
        ]
    );

    const addToCloudLookup = useCallback(
        async (user: WatchedUser) => {
            try {
                await ensureDLCXLoaded().catch(() => undefined);
                await addCloudLookupTarget(user.userId);
                navigate('/cloud-lookup');
            } catch {
                toast.add({
                    type: 'error',
                    title: t('watchedUsers.cloud_lookup_failed')
                });
            }
        },
        [addCloudLookupTarget, ensureDLCXLoaded, navigate, t]
    );

    const loading = Boolean(ownerUserId) && watchedUsersQuery.isPending;
    const loadError = Boolean(ownerUserId) && watchedUsersQuery.isError;
    const showLicenseBanner =
        (dlcxStatus === 'ready' || dlcxLoadFailed) && !available;

    return (
        <PageScaffold>
            <div className="flex min-h-0 flex-1 flex-col gap-3">
                {showLicenseBanner ? (
                    <div
                        role="status"
                        data-testid="watched-license-banner"
                        className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-dashed p-3"
                    >
                        <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-full">
                            <KeyRoundIcon className="size-4" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <p className="text-foreground text-sm font-semibold">
                                {t('watchedUsers.cloud.disabled_title')}
                            </p>
                            <p className="text-muted-foreground text-xs">
                                {t('watchedUsers.cloud.disabled_description')}
                            </p>
                        </div>
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            data-testid="watched-open-dlcx-settings"
                            onClick={() => navigate('/settings?tab=dlcx')}
                        >
                            {t('watchedUsers.cloud.open_settings')}
                        </Button>
                    </div>
                ) : null}

                <WatchedUserAddForm
                    onAdd={addWatchedUser}
                    disabled={!available && accountActionsLocked}
                    disabledHint={lockHint}
                    toolbar={
                        <>
                            <ToolbarSearch
                                className="w-auto min-w-0 flex-1 shrink sm:w-auto"
                                value={search}
                                onValueChange={setSearch}
                                placeholder={t(
                                    'watchedUsers.search_placeholder'
                                )}
                            />
                            <span className="shrink-0">
                                <ToolbarRefreshButton
                                    onRefresh={handleRefresh}
                                    loading={
                                        loading ||
                                        watchedUsersQuery.isRefetching
                                    }
                                    disabled={!ownerUserId}
                                />
                            </span>
                        </>
                    }
                />

                {loading ? (
                    <LoadingState label={t('watchedUsers.loading')} />
                ) : loadError ? (
                    <EmptyState
                        icon={ScanEyeIcon}
                        title={t('watchedUsers.load_error')}
                    >
                        <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void watchedUsersQuery.refetch()}
                        >
                            {t('common.action.retry')}
                        </Button>
                    </EmptyState>
                ) : !entries.length ||
                  (deferredSearch && !filteredEntries.length) ? (
                    <EmptyState
                        icon={ScanEyeIcon}
                        title={t(
                            entries.length
                                ? 'watchedUsers.no_results_title'
                                : 'watchedUsers.empty_title'
                        )}
                        description={t(
                            entries.length
                                ? 'watchedUsers.no_results_description'
                                : 'watchedUsers.empty_description'
                        )}
                    />
                ) : (
                    <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                        <div role="list" className="flex flex-col gap-2">
                            {filteredEntries.map((entry) => (
                                <WatchedUserRow
                                    key={`${ownerUserId}:${entry.userId}`}
                                    user={{
                                        userId: entry.userId,
                                        displayName: entry.displayName,
                                        addedAt: entry.addedAt
                                    }}
                                    sources={entry.sources}
                                    removing={removingIds.has(
                                        `${ownerUserId}:${entry.userId}`
                                    )}
                                    onRemove={(target) =>
                                        void requestRemoveWatchedUser(target)
                                    }
                                    onAddToCloudLookup={(target) =>
                                        void addToCloudLookup(target)
                                    }
                                    onResolvedName={handleResolvedName}
                                />
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </PageScaffold>
    );
}
