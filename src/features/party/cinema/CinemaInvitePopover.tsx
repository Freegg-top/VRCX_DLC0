// 「邀请好友」：列出在线且开了「允许好友找到我」的好友，逐个发频道邀请。
//
// 好友名单与「正在邀请谁」都读 `useChannelStore`，发送走 `channelController.invite`。

import { RefreshCwIcon, UserPlusIcon } from 'lucide-react';
import { useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { channelController } from '@/features/party/channel/channelController';
import { channelErrorTextKey } from '@/features/party/channel/channelSelectors';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Popover, PopoverContent, PopoverTrigger } from '@/ui/shadcn/popover';
import { Spinner } from '@/ui/shadcn/spinner';

import { CINEMA_OUTLINE_BUTTON_CLASS, cinemaAvatarTone } from './cinemaTheme';

export function CinemaInvitePopover(): JSX.Element {
    const { t } = useTranslation();
    const friends = useChannelStore((state) => state.onlineFriends);
    const loading = useChannelStore((state) => state.onlineFriendsLoading);
    const invitingUserId = useChannelStore((state) => state.invitingUserId);
    const [open, setOpen] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleOpenChange = (next: boolean) => {
        setOpen(next);
        if (!next) {
            setError(null);
            return;
        }
        if (useChannelStore.getState().onlineFriends.length === 0) {
            void channelController.refreshOnlineFriends();
        }
    };

    const handleInvite = async (userId: string) => {
        setError(null);
        const result = await channelController.invite(userId);
        if (!result.ok) {
            setError(t(channelErrorTextKey(result.code)));
        }
    };

    return (
        <Popover open={open} onOpenChange={handleOpenChange}>
            <PopoverTrigger
                render={
                    <button
                        type="button"
                        className={CINEMA_OUTLINE_BUTTON_CLASS}
                        aria-label={t('view.channel.common.invite_friends')}
                        data-testid="cinema-invite-trigger"
                    />
                }
            >
                <UserPlusIcon className="size-3.5" />
                {t('view.channel.common.invite_friends')}
            </PopoverTrigger>
            <PopoverContent
                align="end"
                className="w-64 gap-2"
                data-testid="cinema-invite-popover"
            >
                <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium">
                        {t('view.channel.common.invite_friends')}
                    </p>
                    <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex size-6 items-center justify-center rounded-md transition-colors outline-none focus-visible:ring-2 disabled:opacity-50"
                        disabled={loading}
                        aria-label={t('view.channel.cinema.invite_refresh')}
                        title={t('view.channel.cinema.invite_refresh')}
                        data-testid="cinema-invite-refresh"
                        onClick={() => {
                            void channelController.refreshOnlineFriends();
                        }}
                    >
                        <RefreshCwIcon className="size-3.5" />
                    </button>
                </div>

                {error ? (
                    <p className="text-destructive text-xs" role="alert">
                        {error}
                    </p>
                ) : null}

                <div className="no-scrollbar flex max-h-60 min-h-0 flex-col gap-0.5 overflow-y-auto">
                    {friends.map((friend) => (
                        <div
                            key={friend.user_id}
                            className="hover:bg-muted flex items-center gap-2 rounded-md px-1.5 py-1"
                            data-testid={`cinema-invite-friend-${friend.user_id}`}
                        >
                            <Avatar className="size-6">
                                {friend.avatar_url ? (
                                    <AvatarImage
                                        src={friend.avatar_url}
                                        alt=""
                                        referrerPolicy="no-referrer"
                                    />
                                ) : null}
                                <AvatarFallback
                                    className={`text-[11px] text-white ${cinemaAvatarTone(friend.user_id)}`}
                                >
                                    {friend.display_name.slice(0, 1)}
                                </AvatarFallback>
                            </Avatar>
                            <span className="min-w-0 flex-1 truncate text-xs">
                                {friend.display_name}
                            </span>
                            <button
                                type="button"
                                className="text-muted-foreground hover:text-foreground hover:bg-muted border-border focus-visible:ring-ring shrink-0 rounded-md border px-2 py-0.5 text-[11px] transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50"
                                disabled={invitingUserId === friend.user_id}
                                data-testid={`cinema-invite-send-${friend.user_id}`}
                                onClick={() => {
                                    void handleInvite(friend.user_id);
                                }}
                            >
                                {invitingUserId === friend.user_id ? (
                                    <Spinner className="size-3" />
                                ) : (
                                    t('view.channel.cinema.invite_action')
                                )}
                            </button>
                        </div>
                    ))}
                    {!loading && friends.length === 0 ? (
                        <p
                            className="text-muted-foreground py-4 text-center text-xs"
                            data-testid="cinema-invite-empty"
                        >
                            {t('view.channel.cinema.invite_empty')}
                        </p>
                    ) : null}
                    {loading ? (
                        <p className="text-muted-foreground flex items-center justify-center gap-2 py-4 text-xs">
                            <Spinner className="size-3.5" />
                        </p>
                    ) : null}
                </div>
            </PopoverContent>
        </Popover>
    );
}
