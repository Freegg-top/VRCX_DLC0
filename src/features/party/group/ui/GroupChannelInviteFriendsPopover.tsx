// 「邀请好友」浮层：和普通频道的「邀请好友」一样 —— 直接列好友、点一下就发邀请，
// 不用再手动搜用户 ID。
//
// 列表数据来自好友侧栏那份名册（`useFriendsSidebarRosterState`）：在线 → 活跃中 → 离线，
// 已经在频道里的人和自己不再列。
//
// 点一行只做一件事：发「进入频道」的邀请（约定 §9 的 `inviteToChannel`）。
// 发送期间行上显示「邀请中…」并且点不动；成功后行上变「已邀请进频道」，本次会话内不再重复发；
// 失败时行下面给原因（`target_offline` / `target_outdated` / `target_banned` / 通用错误），
// 这一行可以重试。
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
    useMemo,
    useRef,
    useState,
    type ReactElement
} from 'react';
import { useTranslation } from 'react-i18next';

import { useFriendsSidebarRosterState } from '@/components/sidebar/useFriendsSidebarRosterState';
import {
    ChannelAvatar,
    safeAvatarUrl
} from '@/features/party/shell/ChannelAvatar';
import {
    CHANNEL_MINI_BUTTON_CLASS,
    CHANNEL_OVERLAY_SHADOW_CLASS,
    CHANNEL_THEME_VARS
} from '@/features/party/shell/channelTheme';
import { cn } from '@/lib/utils';
import { refreshFriendAndFavoriteSnapshots } from '@/services/backgroundMaintenanceService';
import { toast } from '@/services/toastService';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Input } from '@/ui/shadcn/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';

import { runGroupChannelAction } from './core';
import { useGroupChannelInvite } from './groupChannelInvite';
import {
    groupChannelErrorCodeOf,
    groupChannelInviteErrorKey
} from './groupChannelUiUtils';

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

    /** 频道邀请失败的原因：三种专门的原因各有一句话，其余走通用错误文案。 */
    const channelInviteErrorText = useCallback(
        (error: unknown) =>
            t(groupChannelInviteErrorKey(groupChannelErrorCodeOf(error))),
        [t]
    );

    const markInvited = useCallback((userId: string) => {
        invitedRef.current.add(userId);
        setInvitedIds((current) => ({ ...current, [userId]: true }));
    }, []);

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
                // 只发「进入频道」的邀请：成功记「已邀请进频道」，失败把原因写到行下面。
                const outcome = await runGroupChannelAction((controller) =>
                    controller.inviteToChannel(groupId, userId)
                );
                if (outcome?.ok) {
                    markInvited(userId);
                    return;
                }
                setErrorsById((current) => ({
                    ...current,
                    [userId]: channelInviteErrorText(outcome?.error ?? null)
                }));
            } finally {
                pendingRef.current.delete(userId);
                setPendingIds((current) => withoutKey(current, userId));
            }
        },
        [channelInviteErrorText, groupId, markInvited]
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
    // 入口不做本地权限判断：频道邀请只要求「调用者是频道的有效成员且没被禁言」，由服务器校验，
    // 失败（`forbidden` / `muted` …）按现有错误文案显示在行下面。
    const triggerElement = cloneElement(trigger, {
        disabled: trigger.props.disabled,
        title: trigger.props.title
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
                                                            'view.channel_group.invite_channel_invited'
                                                        )}
                                                    </>
                                                ) : pending ? (
                                                    t(
                                                        'view.channel.chat.inviting'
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
