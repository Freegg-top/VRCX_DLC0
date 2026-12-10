import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ScanEyeIcon } from 'lucide-react';
import {
    useCallback,
    useDeferredValue,
    useMemo,
    useRef,
    useState
} from 'react';
import { useTranslation } from 'react-i18next';

import {
    EmptyState,
    LoadingState,
    PageScaffold,
    PageToolbar,
    PageToolbarRow
} from '@/components/layout/PageScaffold';
import {
    ToolbarActions,
    ToolbarRefreshButton,
    ToolbarSearch
} from '@/components/layout/ToolbarControls';
import { commands, type WatchedUser } from '@/platform/tauri/bindings';
import { blockAccountBoundAction } from '@/services/accountBoundActionGuard';
import { toast } from '@/services/toastService';
import { callWithOwnerScope } from '@/shared/accounts/ownerDataScope';
import {
    getOwnerDataScope,
    useOwnerDataScopeKey
} from '@/state/ownerDataScope';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useWatchedUsersStore } from '@/state/watchedUsersStore';
import { Button } from '@/ui/shadcn/button';

import { WatchedUserRow } from './WatchedUserRow';

function watchedUsersQueryKey(ownerUserId: string, ownerScopeKey: string) {
    // 后端会自动读取当前账号；query key 仍需包含账号，防止切换账号后复用旧列表。
    // 多账号（第二波）：范围（聚焦/聚合）也进 key，聚焦切换时不会复用上一个范围的列表。
    return ['watched-users', ownerUserId, ownerScopeKey] as const;
}

function addedAtTimestamp(value: string) {
    const timestamp = Date.parse(value);
    return Number.isNaN(timestamp) ? 0 : timestamp;
}

export function WatchedUsersPage() {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const ownerUserId = currentUserId?.trim() || '';
    const ownerScopeKey = useOwnerDataScopeKey();
    const [search, setSearch] = useState('');
    const deferredSearch = useDeferredValue(search.trim().toLowerCase());
    const pendingRemovalIdsRef = useRef(new Set<string>());
    const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(
        () => new Set()
    );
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
    const watchedUsers = useMemo(() => {
        if (!ownerUserId) {
            return [];
        }
        // 最新关注的在最上；解析失败的时间按最早处理，避免顺序抖动。
        return [...(watchedUsersQuery.data ?? [])].sort(
            (left, right) =>
                addedAtTimestamp(right.addedAt) - addedAtTimestamp(left.addedAt)
        );
    }, [ownerUserId, watchedUsersQuery.data]);
    const filteredUsers = useMemo(() => {
        if (!deferredSearch) {
            return watchedUsers;
        }
        // 与浏览历史一致：显示名或 userId 任一命中即可。
        return watchedUsers.filter(
            (user) =>
                user.displayName.toLowerCase().includes(deferredSearch) ||
                user.userId.toLowerCase().includes(deferredSearch)
        );
    }, [deferredSearch, watchedUsers]);

    const removeWatchedUser = useCallback(
        async (user: WatchedUser) => {
            // 聚合态只读：服务层兜底，UI 已禁用按钮。
            if (!ownerUserId || blockAccountBoundAction()) {
                return;
            }
            const removalKey = `${ownerUserId}:${user.userId}`;
            if (pendingRemovalIdsRef.current.has(removalKey)) {
                return;
            }
            pendingRemovalIdsRef.current.add(removalKey);
            setRemovingIds(new Set(pendingRemovalIdsRef.current));
            try {
                // 聚焦态：写聚焦账号自己的关注名单（后端命令带 ownerUserId）；
                // 聚合态已被锁定；单账号 / 总开关关时范围为 null = 旧路径（活跃会话）。
                const scope = getOwnerDataScope();
                const removalOwnerUserId =
                    scope?.length === 1 ? scope[0] : null;
                await commands.appWatchedUsersRemove(
                    user.userId,
                    removalOwnerUserId
                );
                // 后端删除成功后才更新两个缓存，失败时界面不能丢行。
                queryClient.setQueryData<WatchedUser[]>(
                    watchedUsersQueryKey(ownerUserId, ownerScopeKey),
                    (current) =>
                        current?.filter(
                            (candidate) => candidate.userId !== user.userId
                        )
                );
                useWatchedUsersStore
                    .getState()
                    .setWatched(
                        removalOwnerUserId ?? ownerUserId,
                        user.userId,
                        false
                    );
            } catch {
                // 取消关注失败固定使用本地化文案，不透传后端错误信息。
                toast.add({
                    type: 'error',
                    title: t('watchedUsers.remove_failed')
                });
            } finally {
                pendingRemovalIdsRef.current.delete(removalKey);
                setRemovingIds(new Set(pendingRemovalIdsRef.current));
            }
        },
        [ownerScopeKey, ownerUserId, queryClient, t]
    );

    const loading = Boolean(ownerUserId) && watchedUsersQuery.isPending;
    const loadError = Boolean(ownerUserId) && watchedUsersQuery.isError;

    return (
        <PageScaffold>
            <PageToolbar>
                <PageToolbarRow>
                    <ToolbarSearch
                        className="ms-auto"
                        value={search}
                        onValueChange={setSearch}
                        placeholder={t('watchedUsers.search_placeholder')}
                    />
                    <ToolbarActions>
                        <ToolbarRefreshButton
                            onRefresh={() => void watchedUsersQuery.refetch()}
                            loading={loading || watchedUsersQuery.isRefetching}
                            disabled={!ownerUserId}
                        />
                    </ToolbarActions>
                </PageToolbarRow>
            </PageToolbar>

            <div className="mt-3 flex min-h-0 flex-1 flex-col">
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
                ) : !watchedUsers.length ||
                  (deferredSearch && !filteredUsers.length) ? (
                    <EmptyState
                        icon={ScanEyeIcon}
                        title={t(
                            watchedUsers.length
                                ? 'watchedUsers.no_results_title'
                                : 'watchedUsers.empty_title'
                        )}
                        description={t(
                            watchedUsers.length
                                ? 'watchedUsers.no_results_description'
                                : 'watchedUsers.empty_description'
                        )}
                    />
                ) : (
                    <div className="min-h-0 flex-1 overflow-y-auto pr-1">
                        <div role="list" className="flex flex-col gap-2">
                            {filteredUsers.map((user) => (
                                <WatchedUserRow
                                    key={`${ownerUserId}:${user.userId}`}
                                    user={user}
                                    removing={removingIds.has(
                                        `${ownerUserId}:${user.userId}`
                                    )}
                                    onRemove={(target) =>
                                        void removeWatchedUser(target)
                                    }
                                />
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </PageScaffold>
    );
}
