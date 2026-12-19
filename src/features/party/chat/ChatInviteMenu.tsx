// 聊天页头右上角的「邀请好友」：列出在线且还没在频道里的好友，点一下发邀请。

import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { channelErrorTextKey } from '@/features/party/channel/channelSelectors';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { toast } from '@/services/toastService';

import { ChatAvatar } from './ChatAvatar';
import { channelController } from './chatController';
import { toastChannelError } from './chatFeedback';
import { ChatPopover } from './ChatPopover';

type ChatInviteMenuProps = {
    anchor: HTMLElement | null;
    onClose: () => void;
};

export function ChatInviteMenu({ anchor, onClose }: ChatInviteMenuProps) {
    const { t } = useTranslation();
    const channel = useChannelStore((state) => state.channel);
    const onlineFriends = useChannelStore((state) => state.onlineFriends);
    const loading = useChannelStore((state) => state.onlineFriendsLoading);
    const invitingUserId = useChannelStore((state) => state.invitingUserId);

    useEffect(() => {
        void channelController.refreshOnlineFriends().catch(() => undefined);
    }, []);

    const memberIds = new Set(
        (channel?.members ?? []).map((member) => member.userId)
    );
    const rows = onlineFriends.filter(
        (friend) => !memberIds.has(friend.user_id)
    );

    const handleInvite = async (userId: string) => {
        try {
            const result = await channelController.invite(userId);
            if (result.ok) {
                toast.add({
                    type: 'success',
                    title: t('view.channel.chat.invite_sent', {
                        name:
                            onlineFriends.find(
                                (friend) => friend.user_id === userId
                            )?.display_name || userId
                    })
                });
                return;
            }
            toast.add({
                type: 'error',
                title: t(channelErrorTextKey(result.code))
            });
        } catch {
            toastChannelError(t);
        }
    };

    return (
        <ChatPopover
            open
            anchor={anchor}
            onClose={onClose}
            align="end"
            className="border-stroke-default bg-popover w-[240px] rounded-[9px] border p-1 shadow-2xl"
        >
            <div className="text-content-tertiary px-2 py-1 text-[11px]">
                {t('view.channel.common.invite_friends')}
            </div>
            {rows.length ? (
                rows.map((friend) => (
                    <button
                        key={friend.user_id}
                        type="button"
                        disabled={invitingUserId !== null}
                        onClick={() => {
                            void handleInvite(friend.user_id);
                        }}
                        className="text-foreground hover:bg-foreground/[.06] flex h-[30px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] transition-colors disabled:opacity-60"
                    >
                        <ChatAvatar
                            userId={friend.user_id}
                            displayName={friend.display_name || friend.user_id}
                            avatarUrl={friend.avatar_url}
                            size="xs"
                        />
                        <span className="truncate">
                            {friend.display_name || friend.user_id}
                        </span>
                        {invitingUserId === friend.user_id ? (
                            <span className="text-content-tertiary ml-auto shrink-0 text-[11px]">
                                {t('view.channel.chat.inviting')}
                            </span>
                        ) : null}
                    </button>
                ))
            ) : (
                <div className="text-content-tertiary px-2 py-1.5 text-[12px]">
                    {loading
                        ? t('view.channel.chat.invite_loading')
                        : t('view.channel.chat.invite_empty')}
                </div>
            )}
        </ChatPopover>
    );
}
