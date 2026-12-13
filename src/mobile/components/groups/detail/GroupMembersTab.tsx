import { SearchIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { cn } from '@/lib/utils';

import {
    banMobileGroupMember,
    kickMobileGroupMember,
    loadMobileGroupMemberRoleIds,
    loadMobileGroupMembers,
    loadMoreMobileGroupMembers,
    setMobileGroupMemberRole
} from '../../../runtime/mobileGroupDetailController';
import { describeMobileCommandError } from '../../../runtime/mobileHost';
import { useMobileGroupDetailStore } from '../../../state/mobileGroupDetailStore';
import { BottomSheet } from '../../feed/BottomSheet';
import {
    GROUP_PERMISSION_BANS_MANAGE,
    GROUP_PERMISSION_MEMBERS_REMOVE,
    GROUP_PERMISSION_ROLES_ASSIGN,
    GROUP_TRANSFER_MIN_SEARCH_LENGTH,
    hasGroupPermission,
    sortGroupRoleRows,
    type MobileGroupMemberRow,
    type MobileGroupProfile
} from './groupDetailModel';
import {
    GroupChip,
    GroupListStateView,
    GroupLoadMore,
    GroupSectionTitle,
    GroupSheetAction,
    GroupUserRow,
    useGroupConfirm
} from './GroupDetailParts';

/**
 * 成员页签：搜索（≥ 3 字符走 `members/search`）、角色筛选、分页。
 *
 * 行上操作按**后端给的权限**显示（`myMember.permissions` / 角色权限）：
 * 踢出 `group-members-remove`、封禁 `group-bans-manage`、改角色 `group-roles-assign`。
 * 踢人 / 封禁必须先二次确认；命令失败时行保持原样并显示后端错误（不谎报成功）。
 */

const SEARCH_DEBOUNCE_MS = 300;

type MemberRoleState = {
    status: 'loading' | 'ready' | 'error';
    ids: string[];
    error: string | null;
};

function MemberRoleSheet({
    member,
    group,
    busy,
    onClose
}: {
    member: MobileGroupMemberRow;
    group: MobileGroupProfile;
    busy: boolean;
    onClose: () => void;
}) {
    const { t } = useTranslation('mobile');
    const [state, setState] = useState<MemberRoleState>({
        status: 'loading',
        ids: [],
        error: null
    });
    const requestRef = useRef(0);

    useEffect(() => {
        const requestId = ++requestRef.current;
        setState({ status: 'loading', ids: [], error: null });
        void loadMobileGroupMemberRoleIds(member.userId)
            .then((ids) => {
                if (requestId !== requestRef.current) {
                    return;
                }
                setState({ status: 'ready', ids, error: null });
            })
            .catch((error: unknown) => {
                if (requestId !== requestRef.current) {
                    return;
                }
                setState({
                    status: 'error',
                    ids: [],
                    error: describeMobileCommandError(error)
                });
            });
    }, [member.userId]);

    const roles = useMemo(() => sortGroupRoleRows(group.roles), [group.roles]);

    const toggle = (roleId: string, assigned: boolean) => {
        const next = assigned
            ? state.ids.filter((id) => id !== roleId)
            : [...state.ids, roleId];
        void setMobileGroupMemberRole(
            member.userId,
            roleId,
            !assigned,
            next
        ).then((ok) => {
            if (ok) {
                setState((current) => ({ ...current, ids: next }));
            }
        });
    };

    return (
        <BottomSheet
            open
            title={t('groupdetail.member_roles_title', {
                name: member.displayName
            })}
            closeLabel={t('groupdetail.action_close')}
            onClose={onClose}
        >
            {state.status === 'loading' ? (
                <p className="text-muted-foreground px-3 py-6 text-sm">
                    {t('groupdetail.member_roles_loading')}
                </p>
            ) : null}
            {state.status === 'error' ? (
                <p className="text-destructive px-3 py-6 text-sm break-words">
                    {t('groupdetail.member_roles_failed')}
                    {state.error ? `：${state.error}` : ''}
                </p>
            ) : null}
            {state.status === 'ready' && roles.length === 0 ? (
                <p className="text-muted-foreground px-3 py-6 text-sm">
                    {t('groupdetail.member_roles_empty')}
                </p>
            ) : null}
            {state.status === 'ready' && roles.length > 0 ? (
                <div className="flex flex-col">
                    <p className="text-muted-foreground px-3 pt-2 pb-1 text-xs leading-relaxed">
                        {t('groupdetail.member_role_assign_hint')}
                    </p>
                    {roles.map((role) => {
                        const assigned = state.ids.includes(role.id);
                        return (
                            <GroupSheetAction
                                key={role.id}
                                disabled={busy}
                                onClick={() => toggle(role.id, assigned)}
                            >
                                <span className="min-w-0 flex-1 truncate">
                                    {role.name || role.id}
                                </span>
                                <GroupChip
                                    tone={assigned ? 'primary' : 'muted'}
                                >
                                    {assigned
                                        ? t('groupdetail.member_role_added')
                                        : t(
                                              'groupdetail.member_role_not_added'
                                          )}
                                </GroupChip>
                            </GroupSheetAction>
                        );
                    })}
                </div>
            ) : null}
        </BottomSheet>
    );
}

function MemberRow({
    member,
    group,
    onOpen
}: {
    member: MobileGroupMemberRow;
    group: MobileGroupProfile;
    onOpen: (member: MobileGroupMemberRow) => void;
}) {
    const { t } = useTranslation('mobile');
    const roleNames = useMemo(() => {
        const byId = new Map(group.roles.map((role) => [role.id, role.name]));
        return member.roleIds
            .map((roleId) => byId.get(roleId) || roleId)
            .filter(Boolean)
            .slice(0, 2);
    }, [group.roles, member.roleIds]);

    return (
        <GroupUserRow
            displayName={member.displayName}
            iconUrl={member.iconUrl}
            actionLabel={t('groupdetail.members_actions')}
            onClick={() => onOpen(member)}
            meta={
                <>
                    {roleNames.map((name) => (
                        <GroupChip key={name}>{name}</GroupChip>
                    ))}
                    {member.isRepresenting ? (
                        <GroupChip tone="primary">
                            {t('groupdetail.representing')}
                        </GroupChip>
                    ) : null}
                </>
            }
        />
    );
}

export function GroupMembersTab({
    group,
    groupId,
    busy
}: {
    group: MobileGroupProfile;
    groupId: string;
    busy: boolean;
}) {
    const { t } = useTranslation('mobile');
    const navigate = useNavigate();
    const { request: requestConfirm } = useGroupConfirm();

    const members = useMobileGroupDetailStore((state) => state.members);
    const memberQuery = useMobileGroupDetailStore((state) => state.memberQuery);
    const memberRoleId = useMobileGroupDetailStore(
        (state) => state.memberRoleId
    );
    const setMemberQuery = useMobileGroupDetailStore(
        (state) => state.setMemberQuery
    );
    const setMemberRoleId = useMobileGroupDetailStore(
        (state) => state.setMemberRoleId
    );
    const setMembers = useMobileGroupDetailStore((state) => state.setMembers);

    const [input, setInput] = useState(memberQuery);
    const [sheetMember, setSheetMember] = useState<MobileGroupMemberRow | null>(
        null
    );
    const [rolesMember, setRolesMember] = useState<MobileGroupMemberRow | null>(
        null
    );
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const canRemove = hasGroupPermission(
        group,
        GROUP_PERMISSION_MEMBERS_REMOVE
    );
    const canBan = hasGroupPermission(group, GROUP_PERMISSION_BANS_MANAGE);
    const canAssign = hasGroupPermission(group, GROUP_PERMISSION_ROLES_ASSIGN);

    // 首次进入 / 筛选条件变化后拉第一页；已有数据（切回页签）不重复拉。
    useEffect(() => {
        if (members.status !== 'idle') {
            return;
        }
        void loadMobileGroupMembers();
    }, [members.status, groupId, memberQuery, memberRoleId]);

    useEffect(
        () => () => {
            if (debounceRef.current) {
                clearTimeout(debounceRef.current);
            }
        },
        []
    );

    const applyQuery = (value: string) => {
        setMemberQuery(value);
        setMembers({
            status: 'idle',
            rows: [],
            error: null,
            errorKind: 'failed',
            hasMore: false,
            loadingMore: false
        });
    };

    const handleInput = (value: string) => {
        setInput(value);
        if (debounceRef.current) {
            clearTimeout(debounceRef.current);
        }
        debounceRef.current = setTimeout(() => {
            debounceRef.current = null;
            applyQuery(value.trim());
        }, SEARCH_DEBOUNCE_MS);
    };

    const handleRole = (roleId: string) => {
        setMemberRoleId(roleId);
        setMembers({
            status: 'idle',
            rows: [],
            error: null,
            errorKind: 'failed',
            hasMore: false,
            loadingMore: false
        });
    };

    const trimmedQuery = memberQuery.trim();
    const queryTooShort =
        trimmedQuery.length > 0 &&
        trimmedQuery.length < GROUP_TRANSFER_MIN_SEARCH_LENGTH;
    const roles = useMemo(() => sortGroupRoleRows(group.roles), [group.roles]);
    const searching = trimmedQuery.length >= GROUP_TRANSFER_MIN_SEARCH_LENGTH;

    return (
        <div className="flex flex-col">
            <div className="flex flex-col gap-2 px-4 pt-3">
                <div className="relative flex items-center">
                    <SearchIcon
                        aria-hidden="true"
                        className="text-muted-foreground pointer-events-none absolute left-3 size-4"
                    />
                    <input
                        type="search"
                        value={input}
                        aria-label={t('groupdetail.members_search_label')}
                        placeholder={t(
                            'groupdetail.members_search_placeholder'
                        )}
                        onChange={(event) => handleInput(event.target.value)}
                        className="border-input bg-background text-foreground placeholder:text-muted-foreground focus-visible:border-ring h-12 w-full rounded-xl border pr-12 pl-9 text-base outline-none [&::-webkit-search-cancel-button]:hidden"
                    />
                    {input ? (
                        <button
                            type="button"
                            aria-label={t('common.close')}
                            onClick={() => {
                                setInput('');
                                applyQuery('');
                            }}
                            className="text-muted-foreground absolute right-0 flex size-11 items-center justify-center rounded-full"
                        >
                            <XIcon className="size-4" />
                        </button>
                    ) : null}
                </div>

                {roles.length > 0 ? (
                    <div
                        role="group"
                        aria-label={t('groupdetail.members_role_filter')}
                        className="flex [scrollbar-width:none] gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden"
                    >
                        <button
                            type="button"
                            aria-pressed={memberRoleId === ''}
                            onClick={() => handleRole('')}
                            className={cn(
                                'min-h-11 shrink-0 rounded-full border px-4 text-sm',
                                memberRoleId === ''
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border text-foreground'
                            )}
                        >
                            {t('groupdetail.members_role_all')}
                        </button>
                        {roles.map((role) => (
                            <button
                                key={role.id}
                                type="button"
                                aria-pressed={memberRoleId === role.id}
                                onClick={() => handleRole(role.id)}
                                className={cn(
                                    'min-h-11 shrink-0 rounded-full border px-4 text-sm',
                                    memberRoleId === role.id
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border text-foreground'
                                )}
                            >
                                {role.name || role.id}
                            </button>
                        ))}
                    </div>
                ) : null}
            </div>

            {queryTooShort ? (
                <p className="text-muted-foreground px-4 py-10 text-center text-sm">
                    {t('groupdetail.members_search_hint')}
                </p>
            ) : (
                <GroupListStateView
                    status={members.status}
                    error={members.error}
                    errorKind={members.errorKind}
                    failureKey={
                        searching
                            ? 'groupdetail.members_search_failed'
                            : 'groupdetail.members_load_failed'
                    }
                    emptyKey="groupdetail.members_empty"
                    isEmpty={members.rows.length === 0}
                    onRetry={() => void loadMobileGroupMembers()}
                >
                    <div className="border-border bg-card mx-4 mt-3 overflow-hidden rounded-xl border">
                        {members.rows.map((member) => (
                            <MemberRow
                                key={member.userId}
                                member={member}
                                group={group}
                                onOpen={(row) => setSheetMember(row)}
                            />
                        ))}
                    </div>
                    <GroupLoadMore
                        hasMore={members.hasMore}
                        loadingMore={members.loadingMore}
                        error={members.error}
                        onLoadMore={() => void loadMoreMobileGroupMembers()}
                    />
                </GroupListStateView>
            )}

            {sheetMember ? (
                <BottomSheet
                    open
                    title={sheetMember.displayName}
                    closeLabel={t('groupdetail.action_close')}
                    onClose={() => setSheetMember(null)}
                >
                    <div className="flex flex-col">
                        <GroupSectionTitle>
                            {t('groupdetail.members_actions')}
                        </GroupSectionTitle>
                        <GroupSheetAction
                            onClick={() => {
                                const userId = sheetMember.userId;
                                setSheetMember(null);
                                navigate(`/friend/${userId}`);
                            }}
                        >
                            {t('groupdetail.member_open_profile')}
                        </GroupSheetAction>
                        {canAssign ? (
                            <GroupSheetAction
                                disabled={busy}
                                onClick={() => {
                                    const member = sheetMember;
                                    setSheetMember(null);
                                    setRolesMember(member);
                                }}
                            >
                                {t('groupdetail.member_roles')}
                            </GroupSheetAction>
                        ) : null}
                        {canRemove ? (
                            <GroupSheetAction
                                destructive
                                disabled={busy}
                                onClick={() => {
                                    const member = sheetMember;
                                    setSheetMember(null);
                                    requestConfirm({
                                        title: t('groupdetail.confirm_title'),
                                        description: t(
                                            'groupdetail.confirm_kick',
                                            { name: member.displayName }
                                        ),
                                        confirmLabel: t(
                                            'groupdetail.member_kick'
                                        ),
                                        destructive: true,
                                        run: () => {
                                            void kickMobileGroupMember(
                                                member.userId
                                            );
                                        }
                                    });
                                }}
                            >
                                {t('groupdetail.member_kick')}
                            </GroupSheetAction>
                        ) : null}
                        {canBan ? (
                            <GroupSheetAction
                                destructive
                                disabled={busy}
                                onClick={() => {
                                    const member = sheetMember;
                                    setSheetMember(null);
                                    requestConfirm({
                                        title: t('groupdetail.confirm_title'),
                                        description: t(
                                            'groupdetail.confirm_ban',
                                            { name: member.displayName }
                                        ),
                                        confirmLabel: t(
                                            'groupdetail.member_ban'
                                        ),
                                        destructive: true,
                                        run: () => {
                                            void banMobileGroupMember(
                                                member.userId
                                            );
                                        }
                                    });
                                }}
                            >
                                {t('groupdetail.member_ban')}
                            </GroupSheetAction>
                        ) : null}
                    </div>
                </BottomSheet>
            ) : null}

            {rolesMember ? (
                <MemberRoleSheet
                    member={rolesMember}
                    group={group}
                    busy={busy}
                    onClose={() => setRolesMember(null)}
                />
            ) : null}
        </div>
    );
}
