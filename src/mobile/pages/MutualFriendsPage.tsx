import { ChevronDownIcon, RefreshCwIcon, UsersRoundIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import { formatTimestamp } from '../components/friends/friendFormatters';
import { FriendPickerSheet } from '../components/friendworlds/FriendPickerSheet';
import { buildMobileFriendWorldsOptions } from '../components/friendworlds/friendWorldsModel';
import { useMobileAccountBoundRoster } from '../components/friendworlds/useMobileAccountBoundRoster';
import { MobileAvatar } from '../components/MobileAvatar';
import {
    MUTUAL_FRIEND_ROW_HEIGHT,
    MutualFriendRow
} from '../components/mutualfriends/MutualFriendRow';
import {
    buildMobileMutualFriendsCoverage,
    buildMobileMutualFriendsSnapshot,
    isMobileMutualGraphFetchActive,
    mobileMutualFriendCount,
    mobileMutualFriendMeta,
    mobileMutualFriendRows
} from '../components/mutualfriends/mutualFriendsModel';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    cancelMobileMutualGraphFetch,
    ensureMobileMutualGraphStatusSubscription,
    loadMobileMutualFriendsSnapshot,
    refreshMobileMutualFriend,
    refreshMobileMutualFriendsSnapshot,
    resetMobileMutualFriends,
    selectMobileMutualFriend,
    startMobileMutualGraphFetch
} from '../runtime/mobileMutualFriendsController';
import { useMobileMutualFriendsStore } from '../state/mobileMutualFriendsStore';

/**
 * 共同好友（移动端，推入页）。
 *
 * 桌面是 ECharts 图谱；手机上先做列表版（画布留后续波次），保留桌面页的三件事：
 * - 开始抓取（后台把当前视角账号的好友逐个抓一遍）；
 * - 取消；
 * - 刷新某个好友（抓一次远端并写回缓存）。
 *
 * 数据与桌面同一批命令、同一套去重 / 合并规则；取数按**聚焦账号**
 * （聚合态由外壳整页锁定，控制器在聚合态不发命令）。
 */
export function MutualFriendsPage() {
    const { t, i18n } = useTranslation('mobile');
    const { owner, friendsById, orderedFriendIds } =
        useMobileAccountBoundRoster();
    const {
        status,
        error,
        selectedFriendId,
        snapshot,
        refreshing,
        fetchStatus,
        refreshingFriendId,
        actionErrorKind,
        actionError,
        actionNote,
        actionNoteFriendId
    } = useMobileMutualFriendsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            selectedFriendId: state.selectedFriendId,
            snapshot: state.snapshot,
            refreshing: state.refreshing,
            fetchStatus: state.fetchStatus,
            refreshingFriendId: state.refreshingFriendId,
            actionErrorKind: state.actionErrorKind,
            actionError: state.actionError,
            actionNote: state.actionNote,
            actionNoteFriendId: state.actionNoteFriendId
        }))
    );
    const [pickerOpen, setPickerOpen] = useState(false);

    // 首屏：订阅抓取进度 + 读缓存快照。
    useEffect(() => {
        void ensureMobileMutualGraphStatusSubscription();
        void loadMobileMutualFriendsSnapshot();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的快照与选中好友全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileMutualFriends();
        void ensureMobileMutualGraphStatusSubscription();
        void loadMobileMutualFriendsSnapshot();
    }, [owner.ownerUserId]);

    const model = useMemo(
        () => buildMobileMutualFriendsSnapshot(snapshot),
        [snapshot]
    );
    const coverage = useMemo(
        () => buildMobileMutualFriendsCoverage(model, orderedFriendIds),
        [model, orderedFriendIds]
    );
    const friendOptions = useMemo(
        () =>
            buildMobileFriendWorldsOptions(friendsById).map((option) => {
                const hasMutuals =
                    model.metaById.has(option.userId) ||
                    (model.neighborsById.get(option.userId)?.length ?? 0) > 0;
                return hasMutuals
                    ? {
                          ...option,
                          meta: t('mutualfriends.picker_count', {
                              count: mobileMutualFriendCount(
                                  model,
                                  option.userId
                              )
                          })
                      }
                    : option;
            }),
        [friendsById, model, t]
    );

    const selectedFriend = selectedFriendId
        ? friendsById[selectedFriendId]
        : undefined;
    const selectedName =
        String(selectedFriend?.displayName ?? '').trim() || selectedFriendId;
    const selectedMeta = mobileMutualFriendMeta(model, selectedFriendId);
    const selectedCount = mobileMutualFriendCount(model, selectedFriendId);
    const rows = useMemo(
        () => mobileMutualFriendRows(model, selectedFriendId, friendsById),
        [friendsById, model, selectedFriendId]
    );

    const fetchActive = isMobileMutualGraphFetchActive(fetchStatus?.status);
    const cancelling =
        fetchStatus?.status === 'cancelling' ||
        Boolean(fetchStatus?.cancelRequested);
    const progressPercent =
        fetchStatus && fetchStatus.totalFriends > 0
            ? Math.min(
                  100,
                  Math.round(
                      (fetchStatus.processedFriends /
                          fetchStatus.totalFriends) *
                          100
                  )
              )
            : 0;
    const canUseOwner = Boolean(owner.ownerUserId) && !owner.locked;
    const busy = refreshing || status === 'loading';
    const hasSnapshot = Boolean(snapshot);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <button
                    type="button"
                    aria-label={t('mutualfriends.select_friend')}
                    onClick={() => setPickerOpen(true)}
                    className="mobile-pressable border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 text-left"
                >
                    <MobileAvatar
                        imageUrl={String(selectedFriend?.iconUrl ?? '')}
                        name={selectedName || t('mutualfriends.select_friend')}
                        className="size-9"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">
                            {selectedFriendId
                                ? selectedName
                                : t('mutualfriends.select_friend')}
                        </span>
                        {selectedFriendId ? (
                            <span className="text-muted-foreground text-xs">
                                {t('mutualfriends.change_friend')}
                            </span>
                        ) : null}
                    </span>
                    <ChevronDownIcon className="text-muted-foreground size-4 shrink-0" />
                </button>

                <div className="flex items-center gap-2">
                    {fetchActive ? (
                        <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => void cancelMobileMutualGraphFetch()}
                            className="border-border min-h-11 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                        >
                            {cancelling
                                ? t('mutualfriends.fetch_cancelling')
                                : t('mutualfriends.fetch_cancel')}
                        </button>
                    ) : (
                        <button
                            type="button"
                            disabled={!canUseOwner}
                            onClick={() =>
                                void startMobileMutualGraphFetch(
                                    orderedFriendIds
                                )
                            }
                            className="bg-primary text-primary-foreground min-h-11 rounded-full px-4 text-sm disabled:opacity-50"
                        >
                            {t('mutualfriends.fetch_start')}
                        </button>
                    )}
                    <button
                        type="button"
                        aria-label={t('mutualfriends.reload')}
                        disabled={busy || !canUseOwner}
                        onClick={() =>
                            void refreshMobileMutualFriendsSnapshot()
                        }
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>

                {fetchActive && fetchStatus ? (
                    <div className="flex flex-col gap-1 px-1">
                        <p className="text-muted-foreground text-xs">
                            {cancelling
                                ? t('mutualfriends.fetch_cancelling')
                                : t('mutualfriends.fetch_running', {
                                      processed: fetchStatus.processedFriends,
                                      total: fetchStatus.totalFriends
                                  })}
                        </p>
                        <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                            <div
                                className="bg-primary h-full rounded-full"
                                style={{ width: `${progressPercent}%` }}
                            />
                        </div>
                        <p className="text-muted-foreground text-xs tabular-nums">
                            {t('mutualfriends.fetch_counts', {
                                fetched: fetchStatus.fetchedFriends,
                                optedOut: fetchStatus.optedOutFriends,
                                failed: fetchStatus.failedFriends
                            })}
                        </p>
                    </div>
                ) : (
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('mutualfriends.fetch_hint')}
                    </p>
                )}

                <p className="text-muted-foreground px-1 text-xs leading-relaxed tabular-nums">
                    {t('mutualfriends.coverage', {
                        fetched: coverage.fetchedCount,
                        total: coverage.friendCount
                    })}
                    {coverage.unavailableCount
                        ? ` · ${t('mutualfriends.coverage_unavailable', {
                              count: coverage.unavailableCount
                          })}`
                        : ''}
                    {' · '}
                    {coverage.lastFetchedAt
                        ? t('mutualfriends.coverage_last', {
                              time: formatTimestamp(
                                  coverage.lastFetchedAt,
                                  i18n.language
                              )
                          })
                        : t('mutualfriends.coverage_never')}
                </p>
            </div>

            {actionErrorKind === 'no-friends' ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    <SettingsStatus>
                        {t('mutualfriends.fetch_no_friends')}
                    </SettingsStatus>
                </div>
            ) : null}
            {actionErrorKind && actionErrorKind !== 'no-friends' ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t(`mutualfriends.${actionErrorKind}_error`)}
                        detail={actionError}
                    />
                </div>
            ) : null}
            {status === 'error' && hasSnapshot ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('mutualfriends.error')}
                        detail={error}
                    />
                </div>
            ) : null}
            {actionNote && actionNoteFriendId === selectedFriendId ? (
                <div className="border-border shrink-0 border-b px-3 py-1.5">
                    <SettingsStatus
                        tone={actionNote === 'optedOut' ? 'muted' : 'success'}
                    >
                        {t(
                            actionNote === 'optedOut'
                                ? 'mutualfriends.opted_out'
                                : 'mutualfriends.refreshed'
                        )}
                    </SettingsStatus>
                </div>
            ) : null}

            {status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <UsersRoundIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('mutualfriends.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('mutualfriends.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'loading' && !hasSnapshot ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('mutualfriends.loading')}</p>
                </div>
            ) : status === 'error' && !hasSnapshot ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('mutualfriends.error')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileMutualFriendsSnapshot()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : !selectedFriendId ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('mutualfriends.select_hint')}</p>
                </div>
            ) : (
                <>
                    <div className="border-border flex shrink-0 flex-col gap-1 border-b px-3 py-2">
                        <div className="flex items-center gap-3">
                            <MobileAvatar
                                imageUrl={String(selectedFriend?.iconUrl ?? '')}
                                name={selectedName}
                                className="size-10"
                            />
                            <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate text-sm font-medium">
                                    {selectedName}
                                </span>
                                <span className="text-muted-foreground text-xs tabular-nums">
                                    {t('mutualfriends.mutual_count', {
                                        count: selectedCount
                                    })}
                                </span>
                            </span>
                            <button
                                type="button"
                                disabled={
                                    refreshingFriendId === selectedFriendId ||
                                    !canUseOwner
                                }
                                onClick={() =>
                                    void refreshMobileMutualFriend(
                                        selectedFriendId
                                    )
                                }
                                className="border-border flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                            >
                                {refreshingFriendId === selectedFriendId ? (
                                    <Spinner className="size-4" />
                                ) : (
                                    <RefreshCwIcon className="size-4" />
                                )}
                                <span className="truncate">
                                    {refreshingFriendId === selectedFriendId
                                        ? t('mutualfriends.refreshing_friend')
                                        : t('mutualfriends.refresh_friend')}
                                </span>
                            </button>
                        </div>
                        <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                            {selectedMeta?.lastFetchedAt
                                ? t('mutualfriends.last_fetched', {
                                      time: formatTimestamp(
                                          selectedMeta.lastFetchedAt,
                                          i18n.language
                                      )
                                  })
                                : t('mutualfriends.never_fetched')}
                            {selectedMeta?.optedOut
                                ? ` · ${t('mutualfriends.opted_out_badge')}`
                                : ''}
                            {selectedFriend
                                ? ''
                                : ` · ${t('mutualfriends.not_in_roster')}`}
                        </p>
                    </div>

                    <VirtualRowList
                        rows={rows}
                        getRowHeight={() => MUTUAL_FRIEND_ROW_HEIGHT}
                        getRowKey={(row) => row.userId}
                        ariaLabel={t('mutualfriends.list_title')}
                        renderRow={(row) => <MutualFriendRow row={row} />}
                        emptyState={
                            <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                                <p className="text-sm">
                                    {t('mutualfriends.empty')}
                                </p>
                                <p className="text-xs leading-relaxed">
                                    {t('mutualfriends.empty_hint')}
                                </p>
                            </div>
                        }
                    />
                </>
            )}

            <FriendPickerSheet
                open={pickerOpen}
                title={t('mutualfriends.picker_title')}
                searchPlaceholder={t('mutualfriends.picker_search')}
                emptyText={t('mutualfriends.picker_empty')}
                noMatchText={t('mutualfriends.picker_no_match')}
                options={friendOptions}
                selectedUserId={selectedFriendId}
                onSelect={selectMobileMutualFriend}
                onClose={() => setPickerOpen(false)}
            />
        </div>
    );
}
