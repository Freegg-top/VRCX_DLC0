// 「邀请好友进群」浮层：和普通频道的「邀请好友」一样 —— 直接列好友、点一下就发群组邀请，
// 不用再手动搜用户 ID。
//
// 列表数据来自好友侧栏那份名册（`useFriendsSidebarRosterState`）：在线 → 活跃中 → 离线，
// 已经在频道里的人和自己不再列。点一行就调 `groupProfileRepository.sendGroupInvite`，
// 行上有「进行中 → 已邀请 / 失败原因」三态；本次会话里邀请过的人不会重复发。
//
// 底部保留「按用户 ID 邀请」（原来的输入框流程，`useGroupChannelInvite`），给不是好友的人用。

import {
    CheckIcon,
    RefreshCwIcon,
    SearchIcon,
    UserPlusIcon
} from 'lucide-react';
import {
    cloneElement,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactElement
} from 'react';
import { useTranslation } from 'react-i18next';

import { hasGroupPermission } from '@/components/dialogs/group-dialog/groupDialogUtils';
import { useFriendsSidebarRosterState } from '@/components/sidebar/useFriendsSidebarRosterState';
import type { GroupProfileRecord } from '@/domain/entities/group';
import {
    ChannelAvatar,
    safeAvatarUrl
} from '@/features/party/shell/ChannelAvatar';
import {
    CHANNEL_MINI_BUTTON_CLASS,
    CHANNEL_OVERLAY_SHADOW_CLASS,
    CHANNEL_THEME_VARS
} from '@/features/party/shell/channelTheme';
import { queryKeys } from '@/lib/entityQueryCache';
import { queryClient } from '@/lib/queryClient';
import { cn } from '@/lib/utils';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { resolveActingUserId } from '@/services/actingIdentityService';
import { refreshFriendAndFavoriteSnapshots } from '@/services/backgroundMaintenanceService';
import { toast } from '@/services/toastService';
import { isRecord } from '@/shared/utils/record';
import { DEFAULT_VRCHAT_API_ENDPOINT } from '@/shared/vrchatEndpoint';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Input } from '@/ui/shadcn/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';

import { useGroupChannelInvite } from './groupChannelInvite';

/** 邀请群组需要的权限（与群组对话框里 `canInviteToGroup` 的判定一致）。 */
const INVITE_PERMISSION = 'group-invites-manage';

type FriendRow = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    presence: 'online' | 'active' | 'offline';
};

/** 去掉一个 key；本来就不在时原样返回（不触发多余的渲染）。 */
function withoutKey<T>(
    current: Record<string, T>,
    userId: string
): Record<string, T> {
    if (!(userId in current)) {
        return current;
    }
    const next = { ...current };
    delete next[userId];
    return next;
}

function normalizeId(value: unknown): string {
    return typeof value === 'string' ? value.trim() : '';
}

/**
 * 从查询缓存里读「我能不能邀请人进这个群」。
 *
 * 只读缓存、不发请求：群组对话框打开过才有条目，没有就返回 null（未知 → 入口照常可用，
 * 由服务器报错兜底）。缓存里我的成员身份对不上当前动作身份（聚焦副号时）同样按未知处理，
 * 免得拿主会话的权限把副号的入口禁掉。
 */
function readCanInviteToGroup(
    groupId: string,
    actingUserId: string
): boolean | null {
    if (!groupId) {
        return null;
    }
    const cached = queryClient.getQueryData(
        queryKeys.group(groupId, true, DEFAULT_VRCHAT_API_ENDPOINT)
    );
    if (!isRecord(cached)) {
        return null;
    }
    const profile = cached as GroupProfileRecord;
    const myMember = isRecord(profile.myMember) ? profile.myMember : null;
    const memberUserId = normalizeId(myMember?.userId);
    if (!memberUserId || (actingUserId && memberUserId !== actingUserId)) {
        return null;
    }
    if (normalizeId(profile.ownerId) === memberUserId) {
        return true;
    }
    if (hasGroupPermission(profile, INVITE_PERMISSION)) {
        return true;
    }
    // 角色没随缓存带回来时判不了（直接权限里没有 ≠ 没有权限），按未知处理。
    const roles = Array.isArray(profile.roles) ? profile.roles : [];
    return roles.length ? false : null;
}

/** 缓存条目变化时跟着重算（群组对话框刷新资料后，入口的可用状态要跟着变）。 */
function useCanInviteToGroup(groupId: string): boolean | null {
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const [, setRevision] = useState(0);

    useEffect(() => {
        const cache = queryClient.getQueryCache();
        return cache.subscribe(() => {
            setRevision((current) => current + 1);
        });
    }, []);

    // 只读缓存、算起来很便宜：每次渲染直接算，不 memo（缓存变了由上面的订阅触发重渲染）。
    return readCanInviteToGroup(
        groupId,
        resolveActingUserId() ?? normalizeId(currentUserId)
    );
}

export type GroupChannelInviteFriendsPopoverProps = {
    groupId: string;
    /** 触发按钮（会被包一层 `PopoverTrigger`）。 */
    trigger: ReactElement<{ disabled?: boolean; title?: string }>;
    /** 已经在频道里的人不再列。 */
    excludeUserIds?: readonly string[];
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'bottom' | 'left' | 'right';
};

export function GroupChannelInviteFriendsPopover({
    groupId,
    trigger,
    excludeUserIds,
    align = 'start',
    side = 'bottom'
}: GroupChannelInviteFriendsPopoverProps) {
    const { t } = useTranslation();
    const roster = useFriendsSidebarRosterState();
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const canInvite = useCanInviteToGroup(groupId);
    const inviteByUserId = useGroupChannelInvite(groupId);

    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [pendingIds, setPendingIds] = useState<Record<string, true>>({});
    const [invitedIds, setInvitedIds] = useState<Record<string, true>>({});
    const [errorsById, setErrorsById] = useState<Record<string, string>>({});
    const [refreshing, setRefreshing] = useState(false);
    const [refreshError, setRefreshError] = useState<string | null>(null);
    // 同步的重复点击用 ref 挡住（按钮禁用要等下一次渲染才生效）。
    const pendingRef = useRef(new Set<string>());
    const invitedRef = useRef(new Set<string>());
    const refreshingRef = useRef(false);

    const rows = useMemo<FriendRow[]>(() => {
        const excluded = new Set(excludeUserIds ?? []);
        const seen = new Set<string>();
        const result: FriendRow[] = [];
        const buckets: [FriendRow['presence'], readonly string[]][] = [
            ['online', roster.onlineIds],
            ['active', roster.activeIds],
            ['offline', roster.offlineIds]
        ];
        for (const [presence, ids] of buckets) {
            for (const rawId of ids) {
                const userId = normalizeId(rawId);
                if (
                    !userId ||
                    seen.has(userId) ||
                    userId === myUserId ||
                    excluded.has(userId)
                ) {
                    continue;
                }
                seen.add(userId);
                const friend = roster.friendsById[userId];
                if (!friend) {
                    continue;
                }
                result.push({
                    userId,
                    displayName: friend.displayName || userId,
                    avatarUrl: safeAvatarUrl(friend.iconUrl),
                    presence
                });
            }
        }
        return result;
    }, [
        excludeUserIds,
        myUserId,
        roster.activeIds,
        roster.friendsById,
        roster.offlineIds,
        roster.onlineIds
    ]);

    const normalizedQuery = query.trim().toLowerCase();
    const visibleRows = useMemo(() => {
        if (!normalizedQuery) {
            return rows;
        }
        return rows.filter((row) =>
            `${row.displayName} ${row.userId}`
                .toLowerCase()
                .includes(normalizedQuery)
        );
    }, [normalizedQuery, rows]);

    const errorText = useCallback(
        (error: unknown) =>
            error instanceof Error && error.message
                ? error.message
                : t('dialog.group.toast.failed_to_send_group_invite'),
        [t]
    );

    const invite = useCallback(
        async (row: FriendRow) => {
            const { userId } = row;
            if (
                pendingRef.current.has(userId) ||
                invitedRef.current.has(userId)
            ) {
                return;
            }
            pendingRef.current.add(userId);
            setPendingIds((current) => ({ ...current, [userId]: true }));
            setErrorsById((current) => withoutKey(current, userId));
            try {
                await groupProfileRepository.sendGroupInvite({
                    groupId,
                    userId
                });
                invitedRef.current.add(userId);
                setInvitedIds((current) => ({ ...current, [userId]: true }));
                toast.add({
                    type: 'success',
                    title: t('dialog.group.success.group_invite_sent')
                });
            } catch (error: unknown) {
                setErrorsById((current) => ({
                    ...current,
                    [userId]: errorText(error)
                }));
            } finally {
                pendingRef.current.delete(userId);
                setPendingIds((current) => withoutKey(current, userId));
            }
        },
        [errorText, groupId, t]
    );

    const refresh = useCallback(async () => {
        if (refreshingRef.current) {
            return;
        }
        refreshingRef.current = true;
        setRefreshing(true);
        setRefreshError(null);
        try {
            await refreshFriendAndFavoriteSnapshots();
        } catch (error: unknown) {
            const message = errorText(error);
            setRefreshError(message);
            toast.add({ type: 'error', title: message });
        } finally {
            refreshingRef.current = false;
            setRefreshing(false);
        }
    }, [errorText]);

    const loading = refreshing || roster.loadStatus === 'running';
    const triggerElement = cloneElement(trigger, {
        disabled: trigger.props.disabled || canInvite === false,
        title:
            canInvite === false
                ? t('view.channel_group.invite_no_permission')
                : trigger.props.title
    });

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger render={triggerElement} />
            <PopoverContent
                align={align}
                side={side}
                sideOffset={8}
                className={cn(
                    'w-[300px] gap-0 rounded-[10px] border border-(--ch-line-strong) bg-(--ch-panel-2) p-0',
                    CHANNEL_OVERLAY_SHADOW_CLASS
                )}
                style={CHANNEL_THEME_VARS}
                data-testid="group-invite-popover"
            >
                <div className="flex items-center gap-2 px-3 pt-2.5 pb-1">
                    <span className="min-w-0 flex-1 text-[13px] font-medium text-(--ch-text)">
                        {t('view.channel_group.invite_to_group')}
                    </span>
                    <span className="text-[11px] text-(--ch-text-3)">
                        {t('view.channel_group.invite_friends_count', {
                            count: visibleRows.length
                        })}
                    </span>
                    <button
                        type="button"
                        aria-label={t('view.channel.shell.refresh')}
                        title={t('view.channel.shell.refresh')}
                        data-testid="group-invite-refresh"
                        disabled={refreshing}
                        onClick={() => {
                            void refresh();
                        }}
                        className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-(--ch-text-3) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text) disabled:opacity-50"
                    >
                        <RefreshCwIcon
                            className={cn(
                                'size-3.5',
                                refreshing && 'animate-spin'
                            )}
                        />
                    </button>
                </div>
                <div className="relative px-3 pt-1.5 pb-2">
                    <SearchIcon
                        className="pointer-events-none absolute top-1/2 left-5 size-3 -translate-y-1/2 text-(--ch-text-4)"
                        aria-hidden="true"
                    />
                    <Input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder={t(
                            'view.channel_group.invite_search_placeholder'
                        )}
                        aria-label={t(
                            'view.channel_group.invite_search_placeholder'
                        )}
                        data-testid="group-invite-search"
                        className="h-7 rounded-[8px] border-(--ch-line-strong) bg-transparent pr-2 pl-7 text-[12px] text-(--ch-text) placeholder:text-(--ch-text-4) md:text-[12px]"
                    />
                </div>
                <div className="max-h-[280px] overflow-y-auto px-3 pb-2">
                    {visibleRows.length === 0 ? (
                        <p
                            className="px-1 py-6 text-center text-[12px] leading-[1.6] text-(--ch-text-3)"
                            data-testid="group-invite-empty"
                        >
                            {loading
                                ? t('view.channel_group.invite_friends_loading')
                                : refreshError || roster.loadStatus === 'error'
                                  ? t('view.channel_group.invite_friends_error')
                                  : normalizedQuery
                                    ? t('view.channel_group.invite_no_match')
                                    : t(
                                          'view.channel_group.invite_friends_empty'
                                      )}
                        </p>
                    ) : (
                        <ul
                            className="flex min-w-0 flex-col"
                            data-testid="group-invite-friends-list"
                        >
                            {visibleRows.map((row) => {
                                const pending = row.userId in pendingIds;
                                const invited = row.userId in invitedIds;
                                const failure = errorsById[row.userId];
                                return (
                                    <li
                                        key={row.userId}
                                        className="min-w-0"
                                        data-testid={`group-invite-friend-${row.userId}`}
                                        data-presence={row.presence}
                                    >
                                        <button
                                            type="button"
                                            className="flex h-10 w-full min-w-0 items-center gap-2.5 rounded-[6px] px-1 text-left transition-colors hover:bg-(--ch-hover) disabled:pointer-events-none"
                                            data-testid={`group-invite-${row.userId}`}
                                            disabled={pending || invited}
                                            onClick={() => {
                                                void invite(row);
                                            }}
                                        >
                                            <ChannelAvatar
                                                userId={row.userId}
                                                name={row.displayName}
                                                avatarUrl={row.avatarUrl}
                                                size={26}
                                            />
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-[13px] leading-[1.35] text-(--ch-text)">
                                                    {row.displayName}
                                                </span>
                                                <span className="flex items-center gap-1 text-[11px] leading-[1.35] text-(--ch-text-4)">
                                                    <span
                                                        className={cn(
                                                            'size-1.5 shrink-0 rounded-full',
                                                            row.presence ===
                                                                'online'
                                                                ? 'bg-(--ch-green)'
                                                                : row.presence ===
                                                                    'active'
                                                                  ? 'bg-(--ch-amber)'
                                                                  : 'bg-(--ch-text-5)'
                                                        )}
                                                        aria-hidden="true"
                                                    />
                                                    {t(
                                                        `view.channel_group.invite_presence_${row.presence}`
                                                    )}
                                                </span>
                                            </span>
                                            <span
                                                className={cn(
                                                    CHANNEL_MINI_BUTTON_CLASS,
                                                    invited &&
                                                        'border-transparent text-(--ch-green)'
                                                )}
                                                data-testid={`group-invite-state-${row.userId}`}
                                            >
                                                {invited ? (
                                                    <>
                                                        <CheckIcon className="size-3" />
                                                        {t(
                                                            'view.channel_group.invite_invited'
                                                        )}
                                                    </>
                                                ) : pending ? (
                                                    t(
                                                        'view.channel.shell.inviting'
                                                    )
                                                ) : (
                                                    t(
                                                        'view.channel.shell.invite'
                                                    )
                                                )}
                                            </span>
                                        </button>
                                        {failure ? (
                                            <p
                                                className="pb-1.5 pl-[36px] text-[11px] leading-[1.5] text-(--ch-danger)"
                                                data-testid={`group-invite-error-${row.userId}`}
                                            >
                                                {failure}
                                            </p>
                                        ) : null}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    {/* 刷新失败但列表里还有人：原因贴在列表下面，别让那一行悄悄消失。 */}
                    {refreshError && visibleRows.length > 0 ? (
                        <p
                            className="px-1 pt-2 text-[11px] leading-[1.5] text-(--ch-danger)"
                            data-testid="group-invite-refresh-error"
                        >
                            {t('view.channel_group.invite_friends_error')}
                        </p>
                    ) : null}
                </div>
                <div className="border-t border-(--ch-line-soft) px-3 py-2">
                    <button
                        type="button"
                        data-testid="group-invite-by-user-id"
                        onClick={() => {
                            setOpen(false);
                            inviteByUserId();
                        }}
                        className="flex h-7 w-full items-center gap-2 rounded-[6px] px-1 text-left text-[12px] text-(--ch-text-3) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)"
                    >
                        <UserPlusIcon className="size-3.5 shrink-0" />
                        {t('view.channel_group.invite_by_user_id')}
                    </button>
                </div>
            </PopoverContent>
        </Popover>
    );
}
