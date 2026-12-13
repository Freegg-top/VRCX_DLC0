import { ChevronDownIcon, UsersRoundIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import { FriendNetworkConfirmSheet } from '../components/friendnetwork/FriendNetworkConfirmSheet';
import {
    buildMobileCloudPredictionRows,
    buildMobileFriendNetworkResults,
    deriveMobileOwnerCandidates,
    markMobileOfficialRows,
    sortMobileOfficialRows
} from '../components/friendnetwork/friendNetworkModel';
import { FriendNetworkPoolCard } from '../components/friendnetwork/FriendNetworkPoolCard';
import { FriendNetworkResults } from '../components/friendnetwork/FriendNetworkResults';
import { FriendPickerSheet } from '../components/friendworlds/FriendPickerSheet';
import { buildMobileFriendWorldsOptions } from '../components/friendworlds/friendWorldsModel';
import { useMobileAccountBoundRoster } from '../components/friendworlds/useMobileAccountBoundRoster';
import { MobileAvatar } from '../components/MobileAvatar';
import { SettingsFailure } from '../components/settings/SettingsPrimitives';
import {
    cancelMobileFriendNetworkAnalysis,
    getMobileFriendNetworkResults,
    loadMobileFriendNetworkCloud,
    loadMobileFriendNetworkPool,
    refreshMobileFriendNetwork,
    resetMobileFriendNetwork,
    selectMobileFriendNetworkFriend,
    showMoreMobileFriendNetwork,
    syncMobileFriendNetworkPool,
    syncMobileFriendNetworkStatus
} from '../runtime/mobileFriendNetworkController';
import { useMobileFriendNetworkStore } from '../state/mobileFriendNetworkStore';

/**
 * 好友网络（移动端，推入页）。
 *
 * 桌面是「遇到过的玩家」日志池 + 后台反查 + 选好友看关系；手机上按用户定规
 * **砍掉「遇到的人」**（那是电脑端游戏日志派生数据，手机拿不到），候选池只保留
 * **实例房主信号**：好友当前所在 friends / friends+ 实例的房主，从名册现算、不落库。
 * 拿不到这个信号就如实显示「暂时没有可查询的对象」，不造假数据。
 *
 * 其余机制照桌面保留：
 * - 官方共同好友反查（`users/{id}/mutuals/friends` 语义，1 人/秒后台推进、逐条落库、
 *   14 天保鲜、403/404 记 unavailable 不落库）；
 * - 云端同处预测（选中好友时拉一次，来源徽标与官方行分开）；
 * - 结果排序（官方行在前、云端行按同处次数倒序）与客户端分页；
 * - 取消、进度、失败与空态。
 *
 * 取数按**聚焦账号**（聚合态由外壳整页锁定，控制器在聚合态不发命令）。
 */
export function FriendNetworkPage() {
    const { t } = useTranslation('mobile');
    const { owner, friendsById, activeUserId, loadStatus } =
        useMobileAccountBoundRoster();
    const scope = useMobileAccountScope();
    const {
        status,
        error,
        loaded,
        loading,
        loadError,
        persistenceUnavailable,
        analysis,
        selectedFriendId,
        visibleCount,
        cloud,
        actionErrorKind,
        actionError
    } = useMobileFriendNetworkStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            loaded: state.loaded,
            loading: state.loading,
            loadError: state.loadError,
            persistenceUnavailable: state.persistenceUnavailable,
            analysis: state.analysis,
            selectedFriendId: state.selectedFriendId,
            visibleCount: state.visibleCount,
            cloud: state.cloud,
            actionErrorKind: state.actionErrorKind,
            actionError: state.actionError
        }))
    );
    const [pickerOpen, setPickerOpen] = useState(false);
    const [confirmOpen, setConfirmOpen] = useState(false);

    // 进页面先对一次口径：宿主是否可用 / 有没有确定的取数账号（不发命令）。
    useEffect(() => {
        syncMobileFriendNetworkStatus();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的池子与结果全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileFriendNetwork();
        syncMobileFriendNetworkStatus();
    }, [owner.ownerUserId]);

    // 候选池：从当前视角账号的名册现算（不落库、不发命令）。
    const pool = useMemo(
        () => deriveMobileOwnerCandidates(friendsById, owner.ownerUserId),
        [friendsById, owner.ownerUserId]
    );
    const poolIds = useMemo(() => pool.map((user) => user.userId), [pool]);

    // 名册漂移（好友进了 / 出了 friends 实例）后补池：只入队新出现的目标。
    useEffect(() => {
        if (loaded) {
            syncMobileFriendNetworkPool(poolIds);
        }
    }, [loaded, poolIds]);

    // 回到页面时重新对一次云端口径（卡密 / 开关可能在设置页改过）。
    // 桌面是 effect 依赖 `cloudPredictionsEnabled`；手机端没有这个订阅，回到页面重查一次。
    useEffect(() => {
        if (loaded && selectedFriendId) {
            void loadMobileFriendNetworkCloud(selectedFriendId);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 副账号名册来自落库切片 / 实时切片，没有 loadStatus：视角不是活跃名册时一律视为就绪
    // （桌面 `isFriendsLoaded` 同口径）。
    const rosterReady =
        owner.ownerUserId && owner.ownerUserId !== activeUserId
            ? true
            : loadStatus === 'ready';

    const friendOptions = useMemo(
        () => buildMobileFriendWorldsOptions(friendsById),
        [friendsById]
    );
    const selectedFriend = selectedFriendId
        ? friendsById[selectedFriendId]
        : undefined;
    const selectedFriendName =
        String(selectedFriend?.displayName ?? '').trim() || selectedFriendId;

    // results 是控制器里的模块级 Map：包一层快照，靠 analysis.version 触发重算。
    const resultsSnapshot = useMemo(
        () => ({
            version: analysis.version,
            results: getMobileFriendNetworkResults()
        }),
        [analysis.version]
    );
    const knownFriendIds = useMemo(
        () => new Set(Object.keys(friendsById)),
        [friendsById]
    );

    // 官方反查结果：官方 403/404 的目标（state === 'unavailable'）没有 friendIds，
    // 所以它们只会出现在下面的云端预测行里 —— 不再被永久判成「查不出东西」。
    const officialRows = useMemo(() => {
        if (!loaded || !selectedFriendId) {
            return [];
        }
        const matched = pool.filter((user) =>
            resultsSnapshot.results
                .get(user.userId)
                ?.friendIds.has(selectedFriendId)
        );
        return sortMobileOfficialRows(markMobileOfficialRows(matched));
    }, [loaded, pool, resultsSnapshot, selectedFriendId]);

    const cloudRows = useMemo(() => {
        if (
            !selectedFriendId ||
            cloud.friendId !== selectedFriendId ||
            cloud.status !== 'ready'
        ) {
            return [];
        }
        return buildMobileCloudPredictionRows(cloud.rows, {
            isolatedIds: cloud.isolatedIds,
            knownFriendIds,
            officialRows,
            selectedFriendId
        });
    }, [cloud, knownFriendIds, officialRows, selectedFriendId]);

    // 官方行在前、云端预测行在后：两者来源不同，界面上各自标注，绝不混成一锅。
    const rows = useMemo(
        () => buildMobileFriendNetworkResults(officialRows, cloudRows),
        [cloudRows, officialRows]
    );
    const visibleRows = useMemo(
        () => rows.slice(0, visibleCount),
        [rows, visibleCount]
    );
    const hasMore = rows.length > visibleCount;

    const scopeName =
        scope.focusedAccount?.displayName ||
        scope.activeAccount?.displayName ||
        '';
    const refreshMinutes = Math.max(1, Math.ceil(pool.length / 60));

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 flex-col">
                {scopeName ? (
                    <p className="text-muted-foreground px-3 pt-2 text-xs leading-relaxed">
                        {t('friendnetwork.scope', { name: scopeName })}
                    </p>
                ) : null}

                <FriendNetworkPoolCard
                    analysis={analysis}
                    loadError={loadError}
                    loaded={loaded}
                    loading={loading}
                    onCancel={cancelMobileFriendNetworkAnalysis}
                    onRefresh={() => setConfirmOpen(true)}
                    onStart={() => void loadMobileFriendNetworkPool(poolIds)}
                    persistenceUnavailable={persistenceUnavailable}
                    poolCount={pool.length}
                    rosterReady={rosterReady}
                />

                <div className="border-border flex shrink-0 items-center gap-2 border-b px-3 py-2">
                    <button
                        type="button"
                        aria-label={t('friendnetwork.select_friend')}
                        onClick={() => setPickerOpen(true)}
                        className="mobile-pressable border-border flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl border px-3 text-left"
                    >
                        <MobileAvatar
                            imageUrl={String(selectedFriend?.iconUrl ?? '')}
                            name={
                                selectedFriendName ||
                                t('friendnetwork.select_friend')
                            }
                            className="size-9"
                        />
                        <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate text-sm font-medium">
                                {selectedFriendId
                                    ? selectedFriendName
                                    : t('friendnetwork.select_friend')}
                            </span>
                            {selectedFriendId ? (
                                <span className="text-muted-foreground text-xs">
                                    {t('friendnetwork.change_friend')}
                                </span>
                            ) : null}
                        </span>
                        <ChevronDownIcon className="text-muted-foreground size-4 shrink-0" />
                    </button>
                    {selectedFriendId ? (
                        <button
                            type="button"
                            aria-label={t('friendnetwork.clear')}
                            onClick={() => selectMobileFriendNetworkFriend('')}
                            className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                        >
                            <XIcon className="size-5" />
                        </button>
                    ) : null}
                </div>
            </div>

            {actionErrorKind ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t(`friendnetwork.${actionErrorKind}_error`)}
                        detail={actionError}
                    />
                </div>
            ) : null}

            {status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <UsersRoundIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('friendnetwork.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('friendnetwork.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'loading' && !loaded ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('friendnetwork.loading')}</p>
                </div>
            ) : status === 'error' && !loaded ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('friendnetwork.error')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() =>
                            void loadMobileFriendNetworkPool(poolIds)
                        }
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : !loaded ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('friendnetwork.need_pool')}</p>
                </div>
            ) : !selectedFriendId ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('friendnetwork.select_hint')}</p>
                </div>
            ) : (
                <FriendNetworkResults
                    cloudLoading={cloud.status === 'running'}
                    cloudPredictionCount={cloudRows.length}
                    hasMore={hasMore}
                    onShowMore={showMoreMobileFriendNetwork}
                    rows={visibleRows}
                    selectedFriendName={selectedFriendName}
                    totalCount={rows.length}
                />
            )}

            <FriendPickerSheet
                open={pickerOpen}
                title={t('friendnetwork.picker_title')}
                searchPlaceholder={t('friendnetwork.picker_search')}
                emptyText={t('friendnetwork.picker_empty')}
                noMatchText={t('friendnetwork.picker_no_match')}
                options={friendOptions}
                selectedUserId={selectedFriendId}
                onSelect={(userId) =>
                    // 再次点击同一位好友 = 取消选择（桌面 deselect-on-reselect）。
                    selectMobileFriendNetworkFriend(
                        userId === selectedFriendId ? '' : userId
                    )
                }
                onClose={() => setPickerOpen(false)}
            />

            <FriendNetworkConfirmSheet
                open={confirmOpen}
                description={t('friendnetwork.refresh_confirm', {
                    count: pool.length,
                    minutes: refreshMinutes
                })}
                onClose={() => setConfirmOpen(false)}
                onConfirm={() => void refreshMobileFriendNetwork(poolIds)}
            />
        </div>
    );
}
