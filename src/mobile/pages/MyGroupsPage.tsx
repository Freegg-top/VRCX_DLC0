import {
    RefreshCwIcon,
    SearchIcon,
    ServerOffIcon,
    SlidersHorizontalIcon,
    XIcon
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { Spinner } from '@/ui/shadcn/spinner';

import type { GroupMemberVisibility } from '../bindings';
import { MobileAccountBoundLockedState } from '../components/accounts/MobileAccountBoundLockedState';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import {
    MyGroupMembershipRow,
    type MyGroupMembershipAction
} from '../components/groups/MyGroupMembershipRow';
import { MyGroupRow } from '../components/groups/MyGroupRow';
import { MyGroupsConfirmSheet } from '../components/groups/MyGroupsConfirmSheet';
import { MyGroupsFilterSheet } from '../components/groups/MyGroupsFilterSheet';
import {
    buildMyGroupsListRows,
    buildMyGroupsSections,
    getMyGroupsRowHeight,
    isOwnGroup,
    MY_GROUPS_SECTION_DEFAULTS,
    type MobileMyGroupMembershipRow,
    type MobileMyGroupRow,
    type MyGroupsGroupBy,
    type MyGroupsListRow,
    type MyGroupsSectionKey,
    type MyGroupsSort
} from '../components/groups/myGroupsModel';
import { MyGroupsRowActionSheet } from '../components/groups/MyGroupsRowActionSheet';
import { MyGroupsSectionHeader } from '../components/groups/MyGroupsSectionHeader';
import {
    SettingsFailure,
    SettingsStatus
} from '../components/settings/SettingsPrimitives';
import { VirtualRowList } from '../components/VirtualRowList';
import {
    blockMobileGroup,
    cancelMobileGroupRequest,
    clearMobileMyGroupsActionFeedback,
    declineMobileGroupInvite,
    joinMobileGroup,
    leaveMobileGroup,
    loadMobileMyGroups,
    setMobileGroupMemberVisibility,
    unblockMobileGroup
} from '../runtime/mobileMyGroupsController';
import { useMobileAccountScopeStore } from '../state/mobileAccountScopeStore';
import {
    useMobileMyGroupsStore,
    type MobileMyGroupsNotice
} from '../state/mobileMyGroupsStore';

const NOTICE_LABEL_KEYS: Record<MobileMyGroupsNotice, string> = {
    joined: 'groups.notice_joined',
    'invite-declined': 'groups.notice_invite_declined',
    'request-cancelled': 'groups.notice_request_cancelled',
    blocked: 'groups.notice_blocked',
    unblocked: 'groups.notice_unblocked',
    left: 'groups.notice_left',
    'visibility-updated': 'groups.notice_visibility_updated'
};

type ConfirmState =
    | { kind: 'leave'; row: MobileMyGroupRow }
    | { kind: 'block'; row: MobileMyGroupMembershipRow };

function getListRowKey(row: MyGroupsListRow): string {
    return row.key;
}

/**
 * 我的群组（推入页）。
 *
 * 以**聚焦账号**身份取数与执行动作（聚焦的账号可能不是当前会话账号）；
 * 聚合态整页由外壳锁定（这里再兜一层：聚合态不渲染列表、一个命令都不发）。
 *
 * 分区、搜索、排序与动作口径照桌面 `features/my-groups`：
 * 「邀请与申请」→ 我创建的 / 我加入的（或按成员可见范围）→「已屏蔽的群组」。
 * 手机上不做拖拽排序与批量选择（见汇报）。
 */
export function MyGroupsPage() {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const { mode, focusedUserId, activeUserId } = useMobileAccountScope();
    const hydrated = useMobileAccountScopeStore((state) => state.hydrated);
    const {
        status,
        error,
        userId,
        groups,
        invited,
        requested,
        blocked,
        membershipError,
        refreshing,
        busyGroupId,
        actionError,
        notice
    } = useMobileMyGroupsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            userId: state.userId,
            groups: state.groups,
            invited: state.invited,
            requested: state.requested,
            blocked: state.blocked,
            membershipError: state.membershipError,
            refreshing: state.refreshing,
            busyGroupId: state.busyGroupId,
            actionError: state.actionError,
            notice: state.notice
        }))
    );

    const [search, setSearch] = useState('');
    const [sort, setSort] = useState<MyGroupsSort>('alphabetical');
    const [groupBy, setGroupBy] = useState<MyGroupsGroupBy>('ownership');
    const [openSections, setOpenSections] = useState<
        Record<MyGroupsSectionKey, boolean>
    >(() => ({ ...MY_GROUPS_SECTION_DEFAULTS }));
    const [filterOpen, setFilterOpen] = useState(false);
    const [actionRow, setActionRow] = useState<MobileMyGroupRow | null>(null);
    const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

    // 账号范围水合完成后再取数：否则会先闪一下当前会话账号的群组，再切成聚焦账号。
    useEffect(() => {
        if (!hydrated || mode === 'aggregate') {
            return;
        }
        void loadMobileMyGroups();
    }, [hydrated, mode, focusedUserId, activeUserId]);

    useEffect(
        () => () => {
            clearMobileMyGroupsActionFeedback();
        },
        []
    );

    const sections = useMemo(
        () =>
            buildMyGroupsSections({
                groups,
                invited,
                requested,
                blocked,
                userId,
                groupBy,
                sort,
                query: search
            }),
        [groups, invited, requested, blocked, userId, groupBy, sort, search]
    );
    const listRows = useMemo(
        () => buildMyGroupsListRows(sections, openSections, userId),
        [sections, openSections, userId]
    );
    const visibleGroupCount = useMemo(
        () =>
            sections.reduce(
                (total, section) => total + section.groups.length,
                0
            ),
        [sections]
    );
    const hasData =
        groups.length + invited.length + requested.length + blocked.length > 0;

    const openGroup = useCallback(
        (groupId: string) => {
            navigate(`/groups/${encodeURIComponent(groupId)}`);
        },
        [navigate]
    );
    const toggleSection = useCallback((section: MyGroupsSectionKey) => {
        setOpenSections((current) => ({
            ...current,
            [section]: !current[section]
        }));
    }, []);
    const refresh = useCallback(() => {
        clearMobileMyGroupsActionFeedback();
        void loadMobileMyGroups();
    }, []);
    const handleMembershipAction = useCallback(
        (action: MyGroupMembershipAction, row: MobileMyGroupMembershipRow) => {
            switch (action) {
                case 'accept':
                    void joinMobileGroup(row.groupId);
                    break;
                case 'decline':
                    void declineMobileGroupInvite(row.groupId);
                    break;
                case 'cancel':
                    void cancelMobileGroupRequest(row.groupId);
                    break;
                case 'unblock':
                    void unblockMobileGroup(row.groupId);
                    break;
                case 'block':
                    setConfirmState({ kind: 'block', row });
                    break;
            }
        },
        []
    );
    const handleSetVisibility = useCallback(
        (row: MobileMyGroupRow, visibility: GroupMemberVisibility) => {
            setActionRow(null);
            void setMobileGroupMemberVisibility(row.groupId, visibility);
        },
        []
    );
    const handleLeaveRequest = useCallback((row: MobileMyGroupRow) => {
        setActionRow(null);
        setConfirmState({ kind: 'leave', row });
    }, []);
    const handleConfirm = useCallback(() => {
        if (!confirmState) {
            return;
        }
        const target = confirmState;
        setConfirmState(null);
        if (target.kind === 'leave') {
            void leaveMobileGroup(target.row.groupId);
            return;
        }
        void blockMobileGroup(target.row);
    }, [confirmState]);

    if (mode === 'aggregate') {
        // 外壳已经整页锁定；这里只是兜底（页面被直接渲染时也不发命令、不显示别的账号的数据）。
        return <MobileAccountBoundLockedState reason="aggregate" />;
    }

    const initialLoading =
        !hydrated || status === 'idle' || (status === 'loading' && !hasData);
    const trimmedSearch = search.trim();

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 items-center gap-1 border-b px-3 py-2">
                <div className="relative flex min-w-0 flex-1 items-center">
                    <SearchIcon className="text-muted-foreground pointer-events-none absolute left-3 size-4" />
                    <input
                        type="search"
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder={t('groups.search_placeholder')}
                        aria-label={t('groups.search_placeholder')}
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
                    aria-label={t('groups.filter')}
                    onClick={() => setFilterOpen(true)}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
                >
                    <SlidersHorizontalIcon className="size-5" />
                </button>
                <button
                    type="button"
                    aria-label={t('groups.refresh')}
                    disabled={refreshing}
                    onClick={refresh}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                >
                    {refreshing ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            {initialLoading ? null : (
                <>
                    {status === 'ready' && hasData ? (
                        <p className="text-muted-foreground border-border shrink-0 border-b px-4 py-1.5 text-xs tabular-nums">
                            {t('groups.group_count', {
                                count: visibleGroupCount
                            })}
                        </p>
                    ) : null}
                    {actionError ? (
                        <div className="border-border shrink-0 border-b px-3 py-1.5">
                            <SettingsFailure
                                message={t('groups.action_failed')}
                                detail={actionError}
                            />
                        </div>
                    ) : null}
                    {notice ? (
                        <div className="border-border shrink-0 border-b px-3 py-1.5">
                            <SettingsStatus tone="success">
                                {t(NOTICE_LABEL_KEYS[notice])}
                            </SettingsStatus>
                        </div>
                    ) : null}
                    {membershipError ? (
                        <div className="border-border shrink-0 border-b px-3 py-1.5">
                            <SettingsFailure
                                tone="muted"
                                message={t('groups.membership_load_failed')}
                                detail={membershipError}
                            />
                        </div>
                    ) : null}
                    {status === 'error' && hasData && error ? (
                        <div className="border-border shrink-0 border-b px-3 py-1.5">
                            <SettingsFailure
                                message={t('groups.load_failed')}
                                detail={error}
                            />
                        </div>
                    ) : null}
                </>
            )}

            {initialLoading ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('groups.loading')}</p>
                </div>
            ) : status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('groups.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('groups.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'no-account' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <p className="text-foreground text-base font-medium">
                        {t('groups.no_account')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('groups.no_account_hint')}
                    </p>
                </div>
            ) : status === 'error' && !hasData ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-6">
                    <div className="w-full max-w-sm">
                        <SettingsFailure
                            message={t('groups.load_failed')}
                            detail={error}
                        />
                    </div>
                    <button
                        type="button"
                        onClick={refresh}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : (
                <VirtualRowList
                    rows={listRows}
                    getRowHeight={getMyGroupsRowHeight}
                    getRowKey={getListRowKey}
                    ariaLabel={t('groups.title')}
                    renderRow={(item) =>
                        item.kind === 'header' ? (
                            <MyGroupsSectionHeader
                                section={item.section}
                                count={item.count}
                                open={item.open}
                                onToggle={toggleSection}
                            />
                        ) : item.kind === 'group' ? (
                            <MyGroupRow
                                row={item.row}
                                isOwner={item.isOwner}
                                onOpen={openGroup}
                                onOpenActions={(row) => setActionRow(row)}
                            />
                        ) : (
                            <MyGroupMembershipRow
                                row={item.row}
                                busy={busyGroupId === item.row.groupId}
                                disabled={Boolean(busyGroupId)}
                                onOpen={openGroup}
                                onAction={handleMembershipAction}
                            />
                        )
                    }
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center">
                            <p className="text-foreground text-base font-medium">
                                {trimmedSearch
                                    ? t('groups.empty_search')
                                    : t('groups.empty_title')}
                            </p>
                            {trimmedSearch ? null : (
                                <p className="max-w-sm text-sm leading-relaxed">
                                    {t('groups.empty_description')}
                                </p>
                            )}
                        </div>
                    }
                />
            )}

            <MyGroupsFilterSheet
                open={filterOpen}
                sort={sort}
                groupBy={groupBy}
                onClose={() => setFilterOpen(false)}
                onSortChange={setSort}
                onGroupByChange={setGroupBy}
            />

            <MyGroupsRowActionSheet
                row={actionRow}
                isOwner={actionRow ? isOwnGroup(actionRow, userId) : false}
                busy={Boolean(busyGroupId)}
                onClose={() => setActionRow(null)}
                onSetVisibility={handleSetVisibility}
                onLeave={handleLeaveRequest}
            />

            <MyGroupsConfirmSheet
                open={Boolean(confirmState)}
                title={
                    confirmState?.kind === 'block'
                        ? t('groups.confirm_block_title')
                        : t('groups.confirm_leave_title')
                }
                description={
                    confirmState
                        ? confirmState.kind === 'leave'
                            ? `${confirmState.row.name} — ${t('groups.confirm_leave_warning')}`
                            : confirmState.row.name
                        : ''
                }
                confirmLabel={
                    confirmState?.kind === 'block'
                        ? t('groups.block')
                        : t('groups.leave')
                }
                busy={Boolean(busyGroupId)}
                onCancel={() => setConfirmState(null)}
                onConfirm={handleConfirm}
            />
        </div>
    );
}
