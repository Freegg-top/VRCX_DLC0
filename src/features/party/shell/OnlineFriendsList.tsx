// 「在线好友」列表：频道起始页左栏与「邀请好友」浮层共用。
//
// - 浮层（`popover`）：只列云端登记在线的好友（`store.onlineFriends`），每人一个「邀请」
//   按钮；已经在频道里的人不再列。
// - 起始页（`start`）：把好友名册里在线的人也列出来，没在云端登记的标「未开启此功能」
//   （没法邀请）。这时还不在频道里，邀请按钮禁用。

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { channelErrorTextKey } from '@/features/party/channel/channelSelectors';
import {
    useChannelStore,
    type ChannelErrorCode
} from '@/features/party/channel/channelStore';
import { cn } from '@/lib/utils';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChannelAvatar, safeAvatarUrl } from './ChannelAvatar';
import { CHANNEL_MINI_BUTTON_CLASS } from './channelTheme';
import { runChannelAction } from './controller';

/** 邀请发出后，「已发送」显示这么久。 */
const INVITE_SENT_MS = 2500;
/** 邀请失败后，失败原因在那一行下面显示这么久。 */
const INVITE_FAILED_MS = 6000;

/**
 * 失败原因留在那一行下面提示的只有这两种（对方是旧版本 / 对方已不在线）——
 * 它们是「这个人为什么邀请不了」，贴着人看才有用；其它失败（网络、限流……）
 * 由全局提示统一处理。
 */
const ROW_ERROR_CODES: ReadonlySet<ChannelErrorCode> = new Set([
    'target_outdated',
    'target_offline'
]);

type FriendRow = {
    userId: string;
    displayName: string;
    avatarUrl: string | null;
    /** 云端登记在线（开了「允许好友找到我」）。 */
    registered: boolean;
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

export type OnlineFriendsListProps = {
    variant: 'start' | 'popover';
};

export function OnlineFriendsList({ variant }: OnlineFriendsListProps) {
    const { t } = useTranslation();
    const onlineFriends = useChannelStore((state) => state.onlineFriends);
    const loading = useChannelStore((state) => state.onlineFriendsLoading);
    const failed = useChannelStore((state) => state.onlineFriendsError);
    const invitingUserId = useChannelStore((state) => state.invitingUserId);
    const channel = useChannelStore((state) => state.channel);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);

    const [sentIds, setSentIds] = useState<Record<string, true>>({});
    const [failedById, setFailedById] = useState<
        Record<string, ChannelErrorCode>
    >({});
    const timersRef = useRef(new Map<string, number>());

    useEffect(
        () => () => {
            for (const timer of timersRef.current.values()) {
                window.clearTimeout(timer);
            }
            timersRef.current.clear();
        },
        []
    );

    const rows = useMemo<FriendRow[]>(() => {
        const memberIds = new Set(
            (channel?.members ?? []).map((member) => member.userId)
        );
        const result: FriendRow[] = [];
        const seen = new Set<string>();
        for (const presence of onlineFriends) {
            const userId = String(presence.user_id ?? '').trim();
            if (
                !userId ||
                seen.has(userId) ||
                memberIds.has(userId) ||
                userId === myUserId
            ) {
                continue;
            }
            seen.add(userId);
            const friend = friendsById[userId];
            result.push({
                userId,
                displayName:
                    friend?.displayName || presence.display_name || userId,
                avatarUrl:
                    safeAvatarUrl(friend?.iconUrl) ??
                    safeAvatarUrl(presence.avatar_url),
                registered: true
            });
        }
        if (variant === 'start') {
            for (const id of [...onlineIds, ...activeIds]) {
                const userId = String(id ?? '').trim();
                const friend = userId ? friendsById[userId] : undefined;
                if (
                    !userId ||
                    !friend ||
                    seen.has(userId) ||
                    userId === myUserId
                ) {
                    continue;
                }
                seen.add(userId);
                result.push({
                    userId,
                    displayName: friend.displayName || userId,
                    avatarUrl: safeAvatarUrl(friend.iconUrl),
                    registered: false
                });
            }
        }
        return result;
    }, [
        activeIds,
        channel,
        friendsById,
        myUserId,
        onlineFriends,
        onlineIds,
        variant
    ]);

    function clearLater(userId: string, delayMs: number, clear: () => void) {
        const existing = timersRef.current.get(userId);
        if (existing !== undefined) {
            window.clearTimeout(existing);
        }
        timersRef.current.set(
            userId,
            window.setTimeout(() => {
                timersRef.current.delete(userId);
                clear();
            }, delayMs)
        );
    }

    async function invite(userId: string) {
        setFailedById((current) => withoutKey(current, userId));
        const result = await runChannelAction((controller) =>
            controller.invite(userId)
        );
        if (!result) {
            return;
        }
        if (result.ok) {
            setSentIds((current) => ({ ...current, [userId]: true }));
            clearLater(userId, INVITE_SENT_MS, () => {
                setSentIds((current) => withoutKey(current, userId));
            });
            return;
        }
        setFailedById((current) => ({ ...current, [userId]: result.code }));
        clearLater(userId, INVITE_FAILED_MS, () => {
            setFailedById((current) =>
                current[userId] === result.code
                    ? withoutKey(current, userId)
                    : current
            );
        });
    }

    const canInvite = channel !== null;

    if (rows.length === 0) {
        return (
            <p
                className="px-1 py-6 text-center text-[12px] leading-[1.6] text-(--ch-text-3)"
                data-testid="channel-friends-empty"
            >
                {loading
                    ? t('view.channel.shell.friends_loading')
                    : failed
                      ? t('view.channel.shell.friends_error')
                      : variant === 'popover'
                        ? t('view.channel.shell.invite_empty')
                        : t('view.channel.shell.friends_empty')}
            </p>
        );
    }

    return (
        <ul
            className="flex min-w-0 flex-col"
            data-testid="channel-friends-list"
        >
            {rows.map((row) => {
                const sent = row.userId in sentIds;
                const failure = failedById[row.userId];
                const inviting = invitingUserId === row.userId;
                return (
                    <li
                        key={row.userId}
                        className="min-w-0"
                        data-testid={`channel-friend-${row.userId}`}
                        data-registered={row.registered ? 'true' : 'false'}
                    >
                        <div className="flex h-10 min-w-0 items-center gap-2.5">
                            <ChannelAvatar
                                userId={row.userId}
                                name={row.displayName}
                                avatarUrl={row.avatarUrl}
                                size={26}
                            />
                            <span
                                className={cn(
                                    'min-w-0 flex-1 truncate text-[13px]',
                                    row.registered
                                        ? 'text-(--ch-text)'
                                        : 'text-(--ch-text-4)'
                                )}
                            >
                                {row.displayName}
                            </span>
                            <span className="flex shrink-0 items-center gap-2">
                                {variant === 'start' ? (
                                    <span className="text-[11px] text-(--ch-text-4)">
                                        {row.registered
                                            ? t(
                                                  'view.channel.shell.friend_enabled'
                                              )
                                            : t(
                                                  'view.channel.shell.friend_disabled'
                                              )}
                                    </span>
                                ) : null}
                                {row.registered ? (
                                    <span
                                        title={
                                            canInvite
                                                ? undefined
                                                : t(
                                                      'view.channel.shell.invite_needs_channel'
                                                  )
                                        }
                                    >
                                        <button
                                            type="button"
                                            className={
                                                CHANNEL_MINI_BUTTON_CLASS
                                            }
                                            data-testid={`channel-invite-${row.userId}`}
                                            disabled={
                                                !canInvite ||
                                                invitingUserId !== null ||
                                                sent
                                            }
                                            onClick={() => {
                                                void invite(row.userId);
                                            }}
                                        >
                                            {inviting
                                                ? t(
                                                      'view.channel.shell.inviting'
                                                  )
                                                : sent
                                                  ? t(
                                                        'view.channel.shell.invite_sent'
                                                    )
                                                  : t(
                                                        'view.channel.shell.invite'
                                                    )}
                                        </button>
                                    </span>
                                ) : null}
                            </span>
                        </div>
                        {failure && ROW_ERROR_CODES.has(failure) ? (
                            <p
                                className="pb-1.5 pl-[36px] text-[11px] leading-[1.5] text-(--ch-danger)"
                                data-testid={`channel-invite-error-${row.userId}`}
                            >
                                {t(channelErrorTextKey(failure))}
                            </p>
                        ) : null}
                    </li>
                );
            })}
        </ul>
    );
}
