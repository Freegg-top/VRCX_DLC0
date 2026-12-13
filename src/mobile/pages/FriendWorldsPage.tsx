import { ChevronDownIcon, GlobeIcon, RefreshCwIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { timeToText } from '@/lib/dateTime';
import { Spinner } from '@/ui/shadcn/spinner';

import { FriendPickerSheet } from '../components/friendworlds/FriendPickerSheet';
import {
    buildMobileFriendWorldsOptions,
    buildMobileFriendWorldsRows,
    mobileFriendCurrentWorldId,
    mobileFriendWorldsSummaryIds,
    normalizeMobileFriendWorldsSort,
    type MobileFriendWorldsRow
} from '../components/friendworlds/friendWorldsModel';
import { useMobileAccountBoundRoster } from '../components/friendworlds/useMobileAccountBoundRoster';
import {
    FRIEND_WORLD_FOOTER_HEIGHT,
    FRIEND_WORLD_ROW_HEIGHT,
    WorldRow
} from '../components/friendworlds/WorldRow';
import { MobileAvatar } from '../components/MobileAvatar';
import {
    SettingsChipGroup,
    SettingsFailure
} from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    loadMobileFriendWorlds,
    requestMobileFriendWorldsSummaries,
    resetMobileFriendWorlds,
    selectMobileFriendWorldsFriend,
    setMobileFriendWorldsSort,
    showMoreMobileFriendWorlds
} from '../runtime/mobileFriendWorldsController';
import { useMobileFriendWorldsStore } from '../state/mobileFriendWorldsStore';

/**
 * 好友的世界（移动端，推入页）。
 *
 * 桌面是「好友选择器 + 排序 + 世界列表（点开世界对话框）」；手机上：
 * - 选好友：底部面板（搜索 + 虚拟滚动），数据源是**聚焦账号**的名册；
 * - 排序：时长 / 次数（与桌面 `time` / `count` 同口径）；
 * - 列表：虚拟滚动 + 「加载更多」分页（桌面 `show_more` 同口径）；
 * - 世界名 / 缩略图：本地摘要表补全（不做远端补拉）；
 * - 取数按聚焦账号（`ownerUserIds` 传法照桌面），聚合态由外壳整页锁定。
 *
 * 世界详情页在手机上还没有落点，所以这一页不给任何跳转入口。
 */
type FriendWorldsListRow =
    | { kind: 'row'; key: string; row: MobileFriendWorldsRow }
    | { kind: 'footer'; key: string };

export function FriendWorldsPage() {
    const { t } = useTranslation('mobile');
    const { owner, friendsById } = useMobileAccountBoundRoster();
    const {
        status,
        error,
        selectedFriendId,
        sort,
        output,
        visibleCount,
        refreshing,
        summariesByWorldId
    } = useMobileFriendWorldsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            selectedFriendId: state.selectedFriendId,
            sort: state.sort,
            output: state.output,
            visibleCount: state.visibleCount,
            refreshing: state.refreshing,
            summariesByWorldId: state.summariesByWorldId
        }))
    );
    const [pickerOpen, setPickerOpen] = useState(false);

    // 进页面先对一次口径：宿主是否可用 / 有没有确定的取数账号（没有选中好友时
    // 不会发命令；选中过好友时重新进页面会顺带重取一次）。
    useEffect(() => {
        void loadMobileFriendWorlds();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的好友与输出全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileFriendWorlds();
    }, [owner.ownerUserId]);

    const friendOptions = useMemo(
        () => buildMobileFriendWorldsOptions(friendsById),
        [friendsById]
    );
    const selectedFriend = selectedFriendId
        ? friendsById[selectedFriendId]
        : undefined;
    const selectedFriendName = String(selectedFriend?.displayName ?? '').trim();
    const currentWorldId = mobileFriendCurrentWorldId(selectedFriend);

    const rows = useMemo(
        () =>
            output
                ? buildMobileFriendWorldsRows(output.rows, currentWorldId, sort)
                : [],
        [currentWorldId, output, sort]
    );
    const visibleRows = useMemo(
        () => rows.slice(0, visibleCount).filter((row) => Boolean(row.worldId)),
        [rows, visibleCount]
    );
    const hasMore = rows.length > visibleCount;
    const summaryIds = useMemo(
        () => mobileFriendWorldsSummaryIds(rows, visibleCount),
        [rows, visibleCount]
    );

    // 只给渲染窗口里的世界补名字 / 缩略图（桌面 `useActivityWorldNames` 同口径）。
    useEffect(() => {
        if (summaryIds.length) {
            requestMobileFriendWorldsSummaries(summaryIds);
        }
    }, [summaryIds]);

    const listRows = useMemo<FriendWorldsListRow[]>(() => {
        const next: FriendWorldsListRow[] = visibleRows.map((row) => ({
            kind: 'row',
            key: row.worldId,
            row
        }));
        if (visibleRows.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [visibleRows]);

    const sortOptions = useMemo(
        () => [
            { value: 'time', label: t('friendworlds.sort_time') },
            { value: 'count', label: t('friendworlds.sort_count') }
        ],
        [t]
    );

    const busy = refreshing || status === 'loading';
    const hasOutput = Boolean(output);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <button
                    type="button"
                    aria-label={t('friendworlds.select_friend')}
                    onClick={() => setPickerOpen(true)}
                    className="mobile-pressable border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 text-left"
                >
                    <MobileAvatar
                        imageUrl={String(selectedFriend?.iconUrl ?? '')}
                        name={
                            selectedFriendName ||
                            t('friendworlds.select_friend')
                        }
                        className="size-9"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">
                            {selectedFriendName ||
                                t('friendworlds.select_friend')}
                        </span>
                        {selectedFriendName ? (
                            <span className="text-muted-foreground text-xs">
                                {t('friendworlds.change_friend')}
                            </span>
                        ) : null}
                    </span>
                    <ChevronDownIcon className="text-muted-foreground size-4 shrink-0" />
                </button>

                <div className="flex items-center gap-2">
                    <SettingsChipGroup
                        options={sortOptions}
                        value={sort}
                        disabled={!selectedFriendId}
                        onChange={(value) =>
                            setMobileFriendWorldsSort(
                                normalizeMobileFriendWorldsSort(value)
                            )
                        }
                    />
                    <button
                        type="button"
                        aria-label={t('friendworlds.refresh')}
                        disabled={!selectedFriendId || busy}
                        onClick={() => void loadMobileFriendWorlds()}
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>

                {selectedFriendName && output ? (
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('friendworlds.summary', {
                            name: selectedFriendName,
                            total: output.rows.length,
                            time: timeToText(output.totalTimeMs / 1000)
                        })}
                    </p>
                ) : null}
            </div>

            {status === 'error' && hasOutput ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('friendworlds.error')}
                        detail={error}
                    />
                </div>
            ) : null}

            {status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <GlobeIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('friendworlds.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('friendworlds.host_unavailable_hint')}
                    </p>
                </div>
            ) : !selectedFriendId ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('friendworlds.select_hint')}</p>
                </div>
            ) : status === 'loading' && !hasOutput ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('friendworlds.loading')}</p>
                </div>
            ) : status === 'error' && !hasOutput ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('friendworlds.error')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileFriendWorlds()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : !visibleRows.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <GlobeIcon className="size-7" />
                    <p className="text-sm">{t('friendworlds.empty')}</p>
                </div>
            ) : (
                <VirtualRowList
                    rows={listRows}
                    getRowHeight={(item) =>
                        item.kind === 'row'
                            ? FRIEND_WORLD_ROW_HEIGHT
                            : FRIEND_WORLD_FOOTER_HEIGHT
                    }
                    getRowKey={(item) => item.key}
                    ariaLabel={t('friendworlds.title')}
                    renderRow={(item) =>
                        item.kind === 'row' ? (
                            <WorldRow
                                row={item.row}
                                name={
                                    summariesByWorldId[item.row.worldId]
                                        ?.name || item.row.worldName
                                }
                                thumbnailUrl={
                                    summariesByWorldId[item.row.worldId]
                                        ?.thumbnailUrl ?? ''
                                }
                            />
                        ) : (
                            <div className="flex h-full items-center justify-center px-4">
                                {hasMore ? (
                                    <button
                                        type="button"
                                        onClick={showMoreMobileFriendWorlds}
                                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                    >
                                        {t('friendworlds.show_more')}
                                    </button>
                                ) : (
                                    <span className="text-muted-foreground text-xs">
                                        {t('friendworlds.all_loaded')}
                                    </span>
                                )}
                            </div>
                        )
                    }
                />
            )}

            <FriendPickerSheet
                open={pickerOpen}
                title={t('friendworlds.picker_title')}
                searchPlaceholder={t('friendworlds.picker_search')}
                emptyText={t('friendworlds.picker_empty')}
                noMatchText={t('friendworlds.picker_no_match')}
                options={friendOptions}
                selectedUserId={selectedFriendId}
                onSelect={selectMobileFriendWorldsFriend}
                onClose={() => setPickerOpen(false)}
            />
        </div>
    );
}
