// 「在线好友」列表：云端已登记在线的好友，每人一个「邀请」按钮。

import { RefreshCwIcon, UserIcon } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';

import { partyController } from './partyService';
import { usePartyStore } from './partyStore';
import { usePartyFriendIds, usePartyFriendRows } from './usePartyFriends';

export function PartyOnlineFriends() {
    const { t } = useTranslation();
    const rows = usePartyFriendRows();
    const friendIds = usePartyFriendIds();
    const loading = usePartyStore((state) => state.onlineFriendsLoading);
    const failed = usePartyStore((state) => state.onlineFriendsError);
    const invitingUserId = usePartyStore((state) => state.invitingUserId);
    const room = usePartyStore((state) => state.room);
    const memberIds = useMemo(
        () => new Set((room?.members ?? []).map((member) => member.user_id)),
        [room]
    );
    const visibleRows = rows.filter((row) => !memberIds.has(row.userId));
    // 大厅里还没有房间：邀请无从谈起，按钮禁用并提示先创建房间
    const canInvite = Boolean(room);

    return (
        <section className="flex min-w-0 flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-medium">
                    {t('view.party.friends_title')}
                </h3>
                <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-testid="party-friends-refresh"
                    disabled={loading}
                    onClick={() => {
                        void partyController.refreshOnlineFriends(friendIds);
                    }}
                >
                    <RefreshCwIcon data-icon="inline-start" />
                    {t('view.party.friends_refresh')}
                </Button>
            </div>
            {!canInvite ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="party-invite-needs-room"
                >
                    {t('view.party.invite_needs_room')}
                </p>
            ) : null}
            {failed ? (
                <p
                    className="text-destructive text-xs"
                    data-testid="party-friends-error"
                >
                    {t('view.party.friends_error')}
                </p>
            ) : null}
            {visibleRows.length === 0 ? (
                <p
                    className="text-muted-foreground text-xs"
                    data-testid="party-friends-empty"
                >
                    {loading
                        ? t('view.party.friends_loading')
                        : failed
                          ? t('view.party.friends_error')
                          : t('view.party.friends_empty')}
                </p>
            ) : (
                <ul className="flex max-h-48 min-w-0 flex-col gap-1 overflow-y-auto">
                    {visibleRows.map((row) => (
                        <li
                            key={row.userId}
                            className="flex min-w-0 items-center gap-2 rounded-md px-1 py-1"
                            data-testid={`party-friend-row-${row.userId}`}
                        >
                            <Avatar size="sm">
                                {row.avatarUrl ? (
                                    <AvatarImage
                                        src={row.avatarUrl}
                                        alt=""
                                        loading="lazy"
                                    />
                                ) : null}
                                <AvatarFallback>
                                    <UserIcon
                                        aria-hidden="true"
                                        className="size-3"
                                    />
                                </AvatarFallback>
                            </Avatar>
                            <span className="min-w-0 flex-1 truncate text-sm">
                                {row.displayName}
                            </span>
                            <Button
                                type="button"
                                size="xs"
                                variant="outline"
                                data-testid={`party-invite-${row.userId}`}
                                disabled={!canInvite || invitingUserId !== null}
                                onClick={() => {
                                    void partyController.invite(row.userId);
                                }}
                            >
                                {invitingUserId === row.userId
                                    ? t('view.party.inviting')
                                    : t('view.party.invite')}
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
