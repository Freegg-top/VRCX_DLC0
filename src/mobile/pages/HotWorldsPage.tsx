import { GlobeIcon, RefreshCwIcon, ServerOffIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import { useMobileAccountScopeMode } from '../components/accounts/useMobileAccountScope';
import { HotWorldFriendDetailSheet } from '../components/hotworlds/HotWorldFriendDetailSheet';
import { buildMobileHotWorldStats } from '../components/hotworlds/hotWorldsModel';
import { HotWorldsRankRow } from '../components/hotworlds/HotWorldsRankRow';
import { HotWorldsStatsRow } from '../components/hotworlds/HotWorldsStatsRow';
import {
    SettingsChipGroup,
    SettingsFailure
} from '../components/settings/SettingsPrimitives';
import {
    closeMobileHotWorldDetail,
    loadMobileHotWorlds,
    openMobileHotWorldDetail,
    refreshMobileHotWorlds,
    resetMobileHotWorlds,
    setMobileHotWorldsDays,
    showMoreMobileHotWorldDetail,
    showMoreMobileHotWorlds
} from '../runtime/mobileHotWorldsController';
import {
    mobileQueryScopeKey,
    readMobileQueryScope
} from '../runtime/mobileQueryScope';
import { useMobileHotWorldsStore } from '../state/mobileHotWorldsStore';

/**
 * 「热门世界」图表页（移动端，推入页）。
 *
 * 桌面是「周期切换 + Top 20 双列条形榜单 + 右侧好友详情 Sheet」；手机上按同一套机制
 * 改成单列：
 * - 周期：7 / 30 / 90 天三档胶囊（缺省 30 天），切换后清空榜单与好友详情重拉；
 * - 榜单：后端按唯一好友数降序给的 Top 20，单列卡片 + 条形 + 排名，客户端分页；
 *   整行开好友详情面板，右侧地球钮开世界详情页；
 * - 好友详情：底部面板，列出访问过该世界的好友（点开用户详情），按访问次数降序；
 * - 世界名：名字其实是 ID 的行在榜单上屏之后批量补名（只读本地摘要表），查不到
 *   就继续显示 ID 并给「名称未缓存」提示；
 * - 账号范围：按列表页那套查询范围传 `ownerUserIds`（单账号 / 聚焦活跃账号不传，
 *   聚焦副号传 `[聚焦账号]`，聚合态传全部账号由后端合并）—— 桌面没有给这一页加
 *   账号门，所以手机端也不做聚合态整页锁定；
 * - 数据现实：榜单来自本机 `{prefix}_feed_gps`（好友位置变更记录）。手机端自己就会
 *   产生这些记录（好友上线 / 换位置时实时通道与轮询写入），所以空态只说明「还没有
 *   好友位置变更记录」，不提游戏日志、也不提导入桌面数据。
 */
export function HotWorldsPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const {
        days,
        detailError,
        detailStatus,
        detailVisibleCount,
        error,
        friendDetail,
        refreshing,
        selectedWorldId,
        status,
        visibleCount,
        worlds
    } = useMobileHotWorldsStore(
        useShallow((state) => ({
            days: state.days,
            detailError: state.detailError,
            detailStatus: state.detailStatus,
            detailVisibleCount: state.detailVisibleCount,
            error: state.error,
            friendDetail: state.friendDetail,
            refreshing: state.refreshing,
            selectedWorldId: state.selectedWorldId,
            status: state.status,
            visibleCount: state.visibleCount,
            worlds: state.worlds
        }))
    );
    const { mode, focusedUserId, activeUserId, accounts } =
        useMobileAccountScopeMode();

    // 进页面按当前查询范围取一次榜单。
    useEffect(() => {
        void loadMobileHotWorlds();
    }, []);

    // 账号范围变了（聚合 ↔ 聚焦 / 换聚焦账号 / 换会话账号）：上一个视角的榜单全部作废。
    const scopeKey = mobileQueryScopeKey(readMobileQueryScope());
    const scopeRef = useRef(scopeKey);
    useEffect(() => {
        if (scopeRef.current === scopeKey) {
            return;
        }
        scopeRef.current = scopeKey;
        resetMobileHotWorlds();
        void loadMobileHotWorlds();
    }, [accounts, focusedUserId, mode, scopeKey]);

    const stats = useMemo(() => buildMobileHotWorldStats(worlds), [worlds]);
    const visibleWorlds = useMemo(
        () => worlds.slice(0, visibleCount),
        [visibleCount, worlds]
    );
    const hasMore = worlds.length > visibleCount;
    const selectedWorld = useMemo(
        () =>
            selectedWorldId
                ? (worlds.find((world) => world.worldId === selectedWorldId) ??
                  null)
                : null,
        [selectedWorldId, worlds]
    );

    const dayOptions = useMemo(
        () => [
            { value: '7', label: t('hotworlds.period.days_7') },
            { value: '30', label: t('hotworlds.period.days_30') },
            { value: '90', label: t('hotworlds.period.days_90') }
        ],
        [t]
    );

    const openWorld = useCallback(
        (worldId: string) => {
            navigate(`/worlds/${encodeURIComponent(worldId)}`);
        },
        [navigate]
    );
    const openUser = useCallback(
        (userId: string) => {
            navigate(`/friend/${encodeURIComponent(userId)}`);
        },
        [navigate]
    );
    const openDetail = useCallback((worldId: string) => {
        void openMobileHotWorldDetail(worldId);
    }, []);

    const busy = refreshing || status === 'loading';
    const hasRows = worlds.length > 0;

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                    {t('hotworlds.description')}
                </p>
                <div className="flex items-center gap-2">
                    <SettingsChipGroup
                        options={dayOptions}
                        value={String(days)}
                        onChange={(value) =>
                            setMobileHotWorldsDays(Number(value))
                        }
                    />
                    <button
                        type="button"
                        aria-label={t('hotworlds.refresh')}
                        disabled={busy}
                        onClick={() => void refreshMobileHotWorlds()}
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>
            </div>

            {status === 'error' && hasRows ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('hotworlds.error')}
                        detail={error}
                    />
                </div>
            ) : null}

            <div className="mobile-scroll min-h-0 flex-1 px-3 py-3">
                {status === 'host-unavailable' ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <ServerOffIcon className="size-7" />
                        <p className="text-foreground text-base font-medium">
                            {t('hotworlds.host_unavailable')}
                        </p>
                        <p className="max-w-sm text-sm leading-relaxed">
                            {t('hotworlds.host_unavailable_hint')}
                        </p>
                    </div>
                ) : !activeUserId ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <GlobeIcon className="size-7" />
                        <p className="text-sm">{t('hotworlds.no_account')}</p>
                    </div>
                ) : (status === 'loading' || status === 'idle') && !hasRows ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-3 py-12">
                        <Spinner className="size-6" />
                        <p className="text-sm">{t('hotworlds.loading')}</p>
                    </div>
                ) : status === 'error' && !hasRows ? (
                    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
                        <SettingsFailure
                            message={t('hotworlds.error')}
                            detail={error}
                        />
                        <button
                            type="button"
                            onClick={() => void loadMobileHotWorlds()}
                            className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                        >
                            {t('common.retry')}
                        </button>
                    </div>
                ) : !hasRows ? (
                    <div className="text-muted-foreground flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
                        <GlobeIcon className="size-7" />
                        <p className="text-foreground text-base font-medium">
                            {t('hotworlds.empty')}
                        </p>
                        <p className="max-w-sm text-sm leading-relaxed">
                            {t('hotworlds.empty_hint')}
                        </p>
                    </div>
                ) : (
                    <div className="flex flex-col gap-2">
                        <HotWorldsStatsRow
                            coolingCount={stats.coolingCount}
                            risingCount={stats.risingCount}
                            totalVisits={stats.totalVisits}
                        />

                        {visibleWorlds.map((world, index) => (
                            <HotWorldsRankRow
                                key={world.worldId}
                                maxFriends={stats.maxFriends}
                                onOpenDetail={(row) => openDetail(row.worldId)}
                                onOpenWorld={openWorld}
                                rank={index + 1}
                                world={world}
                            />
                        ))}

                        <div className="flex justify-center pt-1">
                            {hasMore ? (
                                <button
                                    type="button"
                                    onClick={showMoreMobileHotWorlds}
                                    className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                >
                                    {t('hotworlds.show_more')}
                                </button>
                            ) : (
                                <span className="text-muted-foreground text-xs">
                                    {t('hotworlds.all_loaded')}
                                </span>
                            )}
                        </div>
                    </div>
                )}
            </div>

            <HotWorldFriendDetailSheet
                detailError={detailError}
                detailStatus={detailStatus}
                friendDetail={friendDetail}
                onClose={closeMobileHotWorldDetail}
                onOpenUser={openUser}
                onOpenWorld={openWorld}
                onShowMore={showMoreMobileHotWorldDetail}
                visibleCount={detailVisibleCount}
                world={selectedWorld}
            />
        </div>
    );
}

export default HotWorldsPage;
