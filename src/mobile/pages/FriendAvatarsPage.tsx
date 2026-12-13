import {
    ChevronDownIcon,
    PersonStandingIcon,
    RefreshCwIcon,
    SearchIcon,
    SearchXIcon,
    ServerOffIcon,
    XIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useUserFactsStore } from '@/state/userFactsStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { FriendAvatarDetailSheet } from '../components/avatars/FriendAvatarDetailSheet';
import { FriendAvatarPublicRow } from '../components/avatars/FriendAvatarPublicRow';
import {
    buildMobileFriendAvatarOptions,
    buildMobileFriendAvatarRows,
    countMobileFriendAvatarVisibility,
    filterMobileFriendAvatarRows,
    normalizeMobileFriendAvatarFilter,
    resolveMobileFriendCurrentAvatarFileId,
    searchMobileFriendAvatarRows,
    searchMobileFriendPublicRows,
    type MobileFriendAvatarVisibilityFilter
} from '../components/avatars/friendAvatarsModel';
import { FriendAvatarUsageRow } from '../components/avatars/FriendAvatarUsageRow';
import {
    useAvatarDetail,
    useAvatarMemo
} from '../components/avatars/useAvatarMemo';
import { FriendPickerSheet } from '../components/friendworlds/FriendPickerSheet';
import { useMobileAccountBoundRoster } from '../components/friendworlds/useMobileAccountBoundRoster';
import { MobileAvatar } from '../components/MobileAvatar';
import {
    SettingsChipGroup,
    SettingsFailure
} from '../components/settings/SettingsPrimitives';
import {
    fetchMobileFriendAvatarDetail,
    loadMobileFriendAvatarMemo,
    loadMobileFriendAvatars,
    refreshMobileFriendAvatars,
    requestMobileFriendAvatarDeletionProbes,
    resetMobileFriendAvatars,
    saveMobileFriendAvatarMemo,
    selectMobileFriendAvatarsFriend,
    setMobileFriendAvatarsSegment,
    showMoreMobileFriendAvatars
} from '../runtime/mobileFriendAvatarsController';
import { useMobileFriendAvatarsStore } from '../state/mobileFriendAvatarsStore';

/**
 * 好友模型（移动端）。
 *
 * 桌面是「好友选择器 + 搜索 + 公开 / 私密分类 + 换模观察记录卡片」；手机上：
 * - 选好友：底部面板（复用好友的世界那套），数据源是**聚焦账号**的名册；
 * - 两个分段：「穿过的模型」（桌面原样的本机换模观察记录）与「公开模型」
 *   （任务说明要求的该好友公开模型列表，远端 `avatars?userId=…`）；
 * - 搜索 / 分类筛选 / 计数徽标 / 「加载更多」分页 / 已删除懒探测都照桌面；
 * - 点行打开详情抽屉：观察记录展示桌面卡片内容；公开模型补完整快照 + 本地备注。
 */
export function FriendAvatarsPage() {
    const { t } = useTranslation('mobile');
    const { owner, friendsById } = useMobileAccountBoundRoster();
    const {
        status,
        error,
        selectedFriendId,
        segment,
        usageRows,
        publicRows,
        deletedProbeKeys,
        visibleCount,
        refreshing
    } = useMobileFriendAvatarsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            selectedFriendId: state.selectedFriendId,
            segment: state.segment,
            usageRows: state.usageRows,
            publicRows: state.publicRows,
            deletedProbeKeys: state.deletedProbeKeys,
            visibleCount: state.visibleCount,
            refreshing: state.refreshing
        }))
    );

    const [pickerOpen, setPickerOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [filter, setFilter] =
        useState<MobileFriendAvatarVisibilityFilter>('all');
    const [detailUsageKey, setDetailUsageKey] = useState('');
    const [detailPublicId, setDetailPublicId] = useState('');

    // 进页面先对一次口径：宿主是否可用 / 有没有确定的取数账号。
    useEffect(() => {
        void loadMobileFriendAvatars();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个视角的好友与输出全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileFriendAvatars();
        setDetailUsageKey('');
        setDetailPublicId('');
        void loadMobileFriendAvatars();
    }, [owner.ownerUserId]);

    // 切换好友时清空搜索与筛选，避免上一个好友的关键词遮住新好友的记录。
    useEffect(() => {
        setSearch('');
        setFilter('all');
    }, [selectedFriendId]);

    const friendOptions = useMemo(
        () => buildMobileFriendAvatarOptions(friendsById),
        [friendsById]
    );
    const selectedFriend = selectedFriendId
        ? friendsById[selectedFriendId]
        : undefined;
    const selectedFriendName = String(selectedFriend?.displayName ?? '').trim();
    const userFact = useUserFactsStore((state) =>
        selectedFriendId ? state.usersByKey[selectedFriendId] : undefined
    );

    const currentAvatarFileId = useMemo(
        () =>
            resolveMobileFriendCurrentAvatarFileId(
                // 名册行上的当前模型封面字段不在共享类型里（桌面同样按可选字段读）。
                selectedFriend as
                    | {
                          currentAvatarImageUrl?: string | null;
                          currentAvatarThumbnailImageUrl?: string | null;
                      }
                    | undefined,
                userFact
            ),
        [selectedFriend, userFact]
    );
    const deletedKeys = useMemo(
        () => new Set(deletedProbeKeys),
        [deletedProbeKeys]
    );
    const displayUsageRows = useMemo(
        () =>
            buildMobileFriendAvatarRows(
                usageRows,
                currentAvatarFileId,
                deletedKeys
            ),
        [currentAvatarFileId, deletedKeys, usageRows]
    );
    const filteredUsageRows = useMemo(
        () =>
            searchMobileFriendAvatarRows(
                filterMobileFriendAvatarRows(displayUsageRows, filter),
                search
            ),
        [displayUsageRows, filter, search]
    );
    const filteredPublicRows = useMemo(
        () => searchMobileFriendPublicRows(publicRows, search),
        [publicRows, search]
    );
    const visibleUsageRows = useMemo(
        () => filteredUsageRows.slice(0, visibleCount),
        [filteredUsageRows, visibleCount]
    );
    const visiblePublicRows = useMemo(
        () => filteredPublicRows.slice(0, visibleCount),
        [filteredPublicRows, visibleCount]
    );
    const counts = useMemo(
        () => countMobileFriendAvatarVisibility(filteredUsageRows),
        [filteredUsageRows]
    );

    const isPublicSegment = segment === 'public';
    const sourceRowCount = isPublicSegment
        ? publicRows.length
        : displayUsageRows.length;
    const filteredCount = isPublicSegment
        ? filteredPublicRows.length
        : filteredUsageRows.length;
    const hasMore = filteredCount > visibleCount;
    const busy = refreshing || status === 'loading';

    // 只给渲染窗口里的行做已删除探测（桌面同口径：限流 2 条 / 秒）。
    const probeIds = useMemo(
        () =>
            visibleUsageRows
                .filter((row) => row.fileId && !row.isDeleted)
                .map((row) => row.fileId),
        [visibleUsageRows]
    );
    useEffect(() => {
        if (!isPublicSegment && probeIds.length) {
            requestMobileFriendAvatarDeletionProbes(probeIds);
        }
    }, [isPublicSegment, probeIds]);

    const detailUsageRow =
        displayUsageRows.find((row) => row.key === detailUsageKey) ?? null;
    const detailPublicRow =
        publicRows.find((row) => row.id === detailPublicId) ?? null;
    const detail = useAvatarDetail(
        detailPublicRow?.id ?? '',
        fetchMobileFriendAvatarDetail
    );
    const memo = useAvatarMemo(
        detailPublicRow?.id ?? '',
        loadMobileFriendAvatarMemo,
        saveMobileFriendAvatarMemo
    );

    const segmentOptions = useMemo(
        () => [
            { value: 'usage', label: t('avatars.segment_usage') },
            { value: 'public', label: t('avatars.segment_public') }
        ],
        [t]
    );
    const filterOptions = useMemo(
        () => [
            { value: 'all', label: t('avatars.filter_all') },
            { value: 'public', label: t('avatars.visibility_public') },
            { value: 'private', label: t('avatars.visibility_private') }
        ],
        [t]
    );

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <button
                    type="button"
                    aria-label={t('avatars.friend_select')}
                    onClick={() => setPickerOpen(true)}
                    className="mobile-pressable border-border flex min-h-12 w-full items-center gap-3 rounded-xl border px-3 text-left"
                >
                    <MobileAvatar
                        imageUrl={String(selectedFriend?.iconUrl ?? '')}
                        name={selectedFriendName || t('avatars.friend_select')}
                        className="size-9"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-sm font-medium">
                            {selectedFriendName || t('avatars.friend_select')}
                        </span>
                        {selectedFriendName ? (
                            <span className="text-muted-foreground text-xs">
                                {t('avatars.friend_change')}
                            </span>
                        ) : null}
                    </span>
                    <ChevronDownIcon className="text-muted-foreground size-4 shrink-0" />
                </button>

                <SettingsChipGroup
                    options={segmentOptions}
                    value={segment}
                    disabled={!selectedFriendId}
                    onChange={(value) => setMobileFriendAvatarsSegment(value)}
                />

                <div className="flex items-center gap-2">
                    <div className="relative flex min-w-0 flex-1 items-center">
                        <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-5" />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder={t('avatars.friend_search_placeholder')}
                            aria-label={t('avatars.friend_search_placeholder')}
                            disabled={!selectedFriendId}
                            className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-full border pr-12 pl-10 text-base outline-none focus-visible:ring-3 disabled:opacity-50 [&::-webkit-search-cancel-button]:hidden"
                        />
                        {search ? (
                            <button
                                type="button"
                                aria-label={t('avatars.search_clear')}
                                onClick={() => setSearch('')}
                                className="text-muted-foreground absolute right-1 flex size-11 items-center justify-center rounded-full"
                            >
                                <XIcon className="size-5" />
                            </button>
                        ) : null}
                    </div>
                    <button
                        type="button"
                        aria-label={t('avatars.refresh')}
                        disabled={!selectedFriendId || busy}
                        onClick={() => void refreshMobileFriendAvatars()}
                        className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>

                {isPublicSegment ? null : (
                    <SettingsChipGroup
                        options={filterOptions}
                        value={filter}
                        disabled={!selectedFriendId}
                        onChange={(value) =>
                            setFilter(normalizeMobileFriendAvatarFilter(value))
                        }
                    />
                )}

                {selectedFriendName ? (
                    <p className="text-muted-foreground px-1 text-xs leading-relaxed">
                        {t('avatars.friend_summary', {
                            name: selectedFriendName,
                            total: filteredCount
                        })}
                    </p>
                ) : null}

                {!isPublicSegment && counts.publicCount ? (
                    <span className="text-muted-foreground px-1 text-xs">
                        {t('avatars.friend_public_count', {
                            count: counts.publicCount
                        })}
                    </span>
                ) : null}
                {!isPublicSegment && counts.privateCount ? (
                    <span className="text-muted-foreground px-1 text-xs">
                        {t('avatars.friend_private_count', {
                            count: counts.privateCount
                        })}
                    </span>
                ) : null}
            </div>

            {status === 'error' && sourceRowCount ? (
                <div className="border-border shrink-0 border-b px-3 py-1">
                    <SettingsFailure
                        message={t('avatars.load_failed')}
                        detail={error}
                    />
                </div>
            ) : null}

            {status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('avatars.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('avatars.host_unavailable_hint')}
                    </p>
                </div>
            ) : !selectedFriendId ? (
                <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                    <p className="text-sm">{t('avatars.friend_select_hint')}</p>
                </div>
            ) : status === 'loading' && !sourceRowCount ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('avatars.loading')}</p>
                </div>
            ) : status === 'error' && !sourceRowCount ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('avatars.load_failed')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileFriendAvatars()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : !filteredCount && sourceRowCount ? (
                // 有记录但被搜索 / 筛选挡住：与「没有记录」区分，并给出清空入口。
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <SearchXIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('avatars.friend_no_results_title')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('avatars.friend_no_results_description')}
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            setSearch('');
                            setFilter('all');
                        }}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('avatars.action_clear')}
                    </button>
                </div>
            ) : !filteredCount ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <PersonStandingIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {isPublicSegment
                            ? t('avatars.friend_public_empty_title')
                            : t('avatars.friend_empty_title')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {isPublicSegment
                            ? t('avatars.friend_public_empty_description')
                            : t('avatars.friend_empty_description')}
                    </p>
                </div>
            ) : (
                <div className="mobile-scroll min-h-0 flex-1 px-3 py-2">
                    <div className="flex flex-col gap-2">
                        {isPublicSegment
                            ? visiblePublicRows.map((row) => (
                                  <FriendAvatarPublicRow
                                      key={row.id}
                                      row={row}
                                      onOpen={(next) =>
                                          setDetailPublicId(next.id)
                                      }
                                  />
                              ))
                            : visibleUsageRows.map((row) => (
                                  <FriendAvatarUsageRow
                                      key={row.key}
                                      row={row}
                                      onOpen={(next) =>
                                          setDetailUsageKey(next.key)
                                      }
                                  />
                              ))}
                    </div>
                    <div className="flex items-center justify-center py-3">
                        {hasMore ? (
                            <button
                                type="button"
                                onClick={showMoreMobileFriendAvatars}
                                className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                            >
                                {t('avatars.show_more')}
                            </button>
                        ) : (
                            <span className="text-muted-foreground text-xs">
                                {t('avatars.all_loaded')}
                            </span>
                        )}
                    </div>
                </div>
            )}

            <FriendPickerSheet
                open={pickerOpen}
                title={t('avatars.friend_picker_title')}
                searchPlaceholder={t('avatars.friend_picker_search')}
                emptyText={t('avatars.friend_picker_empty')}
                noMatchText={t('avatars.friend_picker_no_match')}
                options={friendOptions}
                selectedUserId={selectedFriendId}
                onSelect={selectMobileFriendAvatarsFriend}
                onClose={() => setPickerOpen(false)}
            />

            <FriendAvatarDetailSheet
                usageRow={detailUsageRow}
                publicRow={detailPublicRow}
                detail={detail}
                memo={memo}
                onClose={() => {
                    setDetailUsageKey('');
                    setDetailPublicId('');
                }}
            />
        </div>
    );
}
