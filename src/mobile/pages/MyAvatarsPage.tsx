import {
    ArrowUpDownIcon,
    PersonStandingIcon,
    RefreshCwIcon,
    SearchIcon,
    SearchXIcon,
    ServerOffIcon,
    SlidersHorizontalIcon,
    XIcon
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { resolveMobileAccountBoundOwner } from '../components/accounts/mobileAccountBoundOwner';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import type {
    MobileAvatarRecord,
    MobileAvatarTag
} from '../components/avatars/avatarRecord';
import { ManageAvatarTagsSheet } from '../components/avatars/ManageAvatarTagsSheet';
import { MyAvatarActionSheet } from '../components/avatars/MyAvatarActionSheet';
import { MyAvatarDetailSheet } from '../components/avatars/MyAvatarDetailSheet';
import { MyAvatarRow } from '../components/avatars/MyAvatarRow';
import { MyAvatarsFilterSheet } from '../components/avatars/MyAvatarsFilterSheet';
import {
    collectMobileMyAvatarTags,
    countActiveMobileMyAvatarsFilters,
    filterMobileMyAvatars,
    MOBILE_MY_AVATARS_DEFAULT_SORT_ID,
    normalizeMobileMyAvatarsSort,
    sortMobileMyAvatars,
    toggleMobileMyAvatarsTagFilter,
    type MobileMyAvatarsPlatformFilter,
    type MobileMyAvatarsReleaseStatusFilter,
    type MobileMyAvatarsSortId
} from '../components/avatars/myAvatarsModel';
import {
    MyAvatarsSortSheet,
    useMobileMyAvatarsSortLabel
} from '../components/avatars/MyAvatarsSortSheet';
import { useAvatarMemo } from '../components/avatars/useAvatarMemo';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import {
    deleteMobileMyAvatar,
    loadMobileMyAvatarMemo,
    loadMobileMyAvatars,
    refreshMobileMyAvatars,
    resetMobileMyAvatars,
    resetMobileMyAvatarsPaging,
    saveMobileMyAvatarMemo,
    saveMobileMyAvatarTags,
    selectMobileMyAvatarFallback,
    setMobileMyAvatarReleaseStatus,
    showMoreMobileMyAvatars,
    wearMobileMyAvatar
} from '../runtime/mobileMyAvatarsController';
import { useMobileMyAvatarsStore } from '../state/mobileMyAvatarsStore';

/**
 * 我的模型（移动端）。
 *
 * 桌面是「网格 / 表格 + 筛选气泡 + 排序下拉 + 行菜单」；手机上：
 * - 搜索框 + 筛选面板 + 排序面板 + 刷新（桌面工具条的四个入口）；
 * - 单列卡片列表 + 客户端分页（「加载更多」），不做无限滚动；
 * - 行点击打开动作面板：查看详情 / 穿戴 / 备用模型 / 本地标签 / 公开私密 / 删除
 *   （写动作带二次确认）；
 * - 当前穿戴的模型带标记（只有读的是提供会话的账号时才按会话快照标）。
 *
 * 取数按聚焦账号（`actingUserId` 的传法照桌面），聚合态由外壳整页锁定，
 * 控制器在锁定时一条命令都不发。
 */
export function MyAvatarsPage() {
    const { t } = useTranslation('mobile');
    const scope = useMobileAccountScope();
    const owner = useMemo(
        () =>
            resolveMobileAccountBoundOwner({
                mode: scope.mode,
                focusedUserId: scope.focusedUserId,
                activeUserId: scope.activeUserId
            }),
        [scope.activeUserId, scope.focusedUserId, scope.mode]
    );

    const {
        status,
        error,
        rows,
        visibleCount,
        refreshing,
        pendingAvatarId,
        savingTagsAvatarId,
        notice,
        actingUserId
    } = useMobileMyAvatarsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            rows: state.rows,
            visibleCount: state.visibleCount,
            refreshing: state.refreshing,
            pendingAvatarId: state.pendingAvatarId,
            savingTagsAvatarId: state.savingTagsAvatarId,
            notice: state.notice,
            actingUserId: state.actingUserId
        }))
    );

    const currentAvatarId = useRuntimeStore(
        (state) => state.auth.currentUserSnapshot?.currentAvatar || ''
    );

    const [searchQuery, setSearchQuery] = useState('');
    const deferredSearchQuery = useDeferredValue(searchQuery);
    const [releaseStatusFilter, setReleaseStatusFilter] =
        useState<MobileMyAvatarsReleaseStatusFilter>('all');
    const [platformFilter, setPlatformFilter] =
        useState<MobileMyAvatarsPlatformFilter>('all');
    const [tagFilters, setTagFilters] = useState<Set<string>>(() => new Set());
    const [sortId, setSortId] = useState<MobileMyAvatarsSortId>(
        MOBILE_MY_AVATARS_DEFAULT_SORT_ID
    );
    const [filterOpen, setFilterOpen] = useState(false);
    const [sortOpen, setSortOpen] = useState(false);
    const [actionRowId, setActionRowId] = useState('');
    const [detailRowId, setDetailRowId] = useState('');
    const [tagsRowId, setTagsRowId] = useState('');

    const sortLabel = useMobileMyAvatarsSortLabel();

    // 进页面先对一次口径：宿主是否可用 / 有没有确定的取数账号。
    useEffect(() => {
        void loadMobileMyAvatars();
    }, []);

    // 取数账号变了（聚焦切换 / 换会话账号）：上一个账号的行与打开的面板全部作废。
    const ownerRef = useRef(owner.ownerUserId);
    useEffect(() => {
        if (ownerRef.current === owner.ownerUserId) {
            return;
        }
        ownerRef.current = owner.ownerUserId;
        resetMobileMyAvatars();
        setActionRowId('');
        setDetailRowId('');
        setTagsRowId('');
        void loadMobileMyAvatars();
    }, [owner.ownerUserId]);

    const allTags = useMemo(() => collectMobileMyAvatarTags(rows), [rows]);
    const filteredRows = useMemo(
        () =>
            sortMobileMyAvatars(
                filterMobileMyAvatars({
                    rows,
                    searchQuery: deferredSearchQuery,
                    platformFilter,
                    releaseStatusFilter,
                    tagFilters
                }),
                sortId
            ),
        [
            deferredSearchQuery,
            platformFilter,
            releaseStatusFilter,
            rows,
            sortId,
            tagFilters
        ]
    );
    const visibleRows = useMemo(
        () => filteredRows.slice(0, visibleCount),
        [filteredRows, visibleCount]
    );
    const hasMore = filteredRows.length > visibleRows.length;
    const activeFilterCount = countActiveMobileMyAvatarsFilters({
        releaseStatusFilter,
        platformFilter,
        tagFilters
    });

    const hasRows = rows.length > 0;
    const busy = refreshing || status === 'loading';
    // 当前穿戴标记只对「读的是提供会话的账号」成立（桌面行卡片的口径）。
    const canMarkCurrent = actingUserId === null;

    const actionRow = rows.find((row) => row.id === actionRowId) ?? null;
    const detailRow = rows.find((row) => row.id === detailRowId) ?? null;
    const tagsRow = rows.find((row) => row.id === tagsRowId) ?? null;
    const memo = useAvatarMemo(
        detailRow?.id ?? '',
        loadMobileMyAvatarMemo,
        saveMobileMyAvatarMemo
    );

    function changeSearch(next: string) {
        setSearchQuery(next);
        resetMobileMyAvatarsPaging();
    }

    function clearFilters() {
        setReleaseStatusFilter('all');
        setPlatformFilter('all');
        setTagFilters(new Set());
        resetMobileMyAvatarsPaging();
    }

    async function handleWear(row: MobileAvatarRecord) {
        const result = await wearMobileMyAvatar(row.id);
        if (result.ok) {
            setActionRowId('');
        }
    }

    async function handleSelectFallback(row: MobileAvatarRecord) {
        const result = await selectMobileMyAvatarFallback(row.id);
        if (result.ok) {
            setActionRowId('');
        }
    }

    async function handleToggleRelease(
        row: MobileAvatarRecord,
        next: 'public' | 'private'
    ) {
        const result = await setMobileMyAvatarReleaseStatus(row.id, next);
        if (result.ok) {
            setActionRowId('');
        }
    }

    async function handleDelete(row: MobileAvatarRecord) {
        // 成功时行会从镜像里移除，动作面板随之关闭。
        await deleteMobileMyAvatar(row.id);
    }

    async function handleSaveTags({
        avatarId,
        tags
    }: {
        avatarId: string;
        tags: MobileAvatarTag[];
    }) {
        const result = await saveMobileMyAvatarTags(avatarId, tags);
        if (result.ok) {
            setTagsRowId('');
        }
    }

    function noticeText() {
        if (!notice) {
            return '';
        }
        switch (notice.kind) {
            case 'selected':
                return t('avatars.notice_selected', { name: notice.value });
            case 'fallbackSelected':
                return t('avatars.notice_fallback_selected', {
                    name: notice.value
                });
            case 'madePublic':
                return t('avatars.notice_made_public', { name: notice.value });
            case 'madePrivate':
                return t('avatars.notice_made_private', { name: notice.value });
            case 'deleted':
                return t('avatars.notice_deleted', { name: notice.value });
            case 'deletedRefreshFailed':
                return t('avatars.notice_deleted_refresh_failed', {
                    name: notice.value
                });
            case 'tagsUpdated':
                return t('avatars.notice_tags_updated', { name: notice.value });
            default:
                return t('avatars.action_failed');
        }
    }

    const actionFailure =
        notice?.tone === 'error'
            ? { message: t('avatars.action_failed'), detail: notice.detail }
            : null;

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 flex-col gap-2 border-b px-3 py-2">
                <div className="relative flex items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3.5 size-5" />
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={(event) => changeSearch(event.target.value)}
                        placeholder={t('avatars.search_placeholder')}
                        aria-label={t('avatars.search_placeholder')}
                        className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 h-12 w-full rounded-full border pr-12 pl-10 text-base outline-none focus-visible:ring-3 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {searchQuery ? (
                        <button
                            type="button"
                            aria-label={t('avatars.search_clear')}
                            onClick={() => changeSearch('')}
                            className="text-muted-foreground absolute right-1 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-5" />
                        </button>
                    ) : null}
                </div>

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-label={t('avatars.filter_title')}
                        onClick={() => setFilterOpen(true)}
                        className="border-border flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        <SlidersHorizontalIcon className="size-4 shrink-0" />
                        <span className="truncate">
                            {activeFilterCount
                                ? t('avatars.filter_count', {
                                      count: activeFilterCount
                                  })
                                : t('avatars.filter_title')}
                        </span>
                    </button>
                    <button
                        type="button"
                        aria-label={t('avatars.sort_title')}
                        onClick={() => setSortOpen(true)}
                        className="border-border flex min-h-11 min-w-0 items-center gap-2 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        <ArrowUpDownIcon className="size-4 shrink-0" />
                        <span className="truncate">{sortLabel(sortId)}</span>
                    </button>
                    <button
                        type="button"
                        aria-label={t('avatars.refresh')}
                        disabled={busy}
                        onClick={() => void refreshMobileMyAvatars()}
                        className="text-muted-foreground ml-auto flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                    >
                        {busy ? (
                            <Spinner className="size-5" />
                        ) : (
                            <RefreshCwIcon className="size-5" />
                        )}
                    </button>
                </div>

                {notice ? (
                    notice.tone === 'success' ? (
                        <SettingsStatus tone="success">
                            {noticeText()}
                        </SettingsStatus>
                    ) : (
                        <SettingsFailure
                            message={t('avatars.action_failed')}
                            detail={notice.detail}
                        />
                    )
                ) : null}
            </div>

            {status === 'error' && hasRows ? (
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
            ) : status === 'loading' && !hasRows ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('avatars.loading')}</p>
                </div>
            ) : status === 'error' && !hasRows ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <SettingsFailure
                        message={t('avatars.load_failed')}
                        detail={error}
                    />
                    <button
                        type="button"
                        onClick={() => void loadMobileMyAvatars()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : !hasRows ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <PersonStandingIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('avatars.empty_title')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('avatars.empty_description')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void loadMobileMyAvatars()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('avatars.refresh')}
                    </button>
                </div>
            ) : !filteredRows.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <SearchXIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('avatars.no_match_title')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('avatars.no_match_description')}
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            clearFilters();
                            changeSearch('');
                        }}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('avatars.action_clear_filters')}
                    </button>
                </div>
            ) : (
                <div className="mobile-scroll min-h-0 flex-1 px-3 py-2">
                    <div className="flex flex-col gap-2">
                        {visibleRows.map((row) => (
                            <MyAvatarRow
                                key={row.id}
                                row={row}
                                isCurrent={
                                    canMarkCurrent && row.id === currentAvatarId
                                }
                                pending={
                                    pendingAvatarId === row.id ||
                                    savingTagsAvatarId === row.id
                                }
                                onOpen={(next) => setActionRowId(next.id)}
                            />
                        ))}
                    </div>
                    <div className="flex items-center justify-center py-3">
                        {hasMore ? (
                            <button
                                type="button"
                                onClick={showMoreMobileMyAvatars}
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

            <MyAvatarActionSheet
                row={actionRow}
                isCurrent={
                    Boolean(actionRow) &&
                    canMarkCurrent &&
                    actionRow?.id === currentAvatarId
                }
                pending={
                    Boolean(actionRow) &&
                    (pendingAvatarId === actionRow?.id ||
                        savingTagsAvatarId === actionRow?.id)
                }
                failure={actionFailure}
                onClose={() => setActionRowId('')}
                onDetails={(row) => setDetailRowId(row.id)}
                onWear={(row) => void handleWear(row)}
                onSelectFallback={(row) => void handleSelectFallback(row)}
                onManageTags={(row) => setTagsRowId(row.id)}
                onToggleRelease={(row, next) =>
                    void handleToggleRelease(row, next)
                }
                onDelete={(row) => void handleDelete(row)}
            />

            <MyAvatarDetailSheet
                row={detailRow}
                memo={memo}
                onClose={() => setDetailRowId('')}
            />

            <ManageAvatarTagsSheet
                row={tagsRow}
                saving={Boolean(tagsRow) && savingTagsAvatarId === tagsRow?.id}
                onClose={() => setTagsRowId('')}
                onSave={(payload) => void handleSaveTags(payload)}
            />

            <MyAvatarsFilterSheet
                open={filterOpen}
                allTags={allTags}
                releaseStatusFilter={releaseStatusFilter}
                platformFilter={platformFilter}
                tagFilters={tagFilters}
                activeFilterCount={activeFilterCount}
                onReleaseStatusChange={(value) => {
                    setReleaseStatusFilter(value);
                    resetMobileMyAvatarsPaging();
                }}
                onPlatformChange={(value) => {
                    setPlatformFilter(value);
                    resetMobileMyAvatarsPaging();
                }}
                onToggleTag={(tag) => {
                    setTagFilters((current) =>
                        toggleMobileMyAvatarsTagFilter(current, tag)
                    );
                    resetMobileMyAvatarsPaging();
                }}
                onClearFilters={clearFilters}
                onClose={() => setFilterOpen(false)}
            />

            <MyAvatarsSortSheet
                open={sortOpen}
                value={sortId}
                onChange={(value) => {
                    setSortId(normalizeMobileMyAvatarsSort(value));
                    resetMobileMyAvatarsPaging();
                }}
                onClose={() => setSortOpen(false)}
            />
        </div>
    );
}
