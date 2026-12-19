// 名片：点头像或名字弹出。频道成员信息 + 只读的好友数据（在线、位置、共同好友）。

import {
    Clapperboard,
    Crown,
    Hand,
    Headphones,
    MapPin,
    User,
    UserPlus
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { presencePlace } from '@/domain/friends/presence';
import {
    channelErrorTextKey,
    channelMember,
    isChannelHost
} from '@/features/party/channel/channelSelectors';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { useWorldSummaries } from '@/lib/useWorldSummaries';
import { openUserDialog } from '@/services/dialogService';
import { toast } from '@/services/toastService';
import { parseLocation, type ParsedLocation } from '@/shared/utils/location';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useFriendStatsStore } from '@/state/friendStatsStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChatAvatar } from './ChatAvatar';
import { channelController } from './chatController';
import { toastChannelError } from './chatFeedback';
import { ChatPopover } from './ChatPopover';

function isSameInstance(left: ParsedLocation, right: ParsedLocation): boolean {
    if (!left.isRealInstance || !right.isRealInstance) {
        return false;
    }
    if (!left.worldId || left.worldId !== right.worldId) {
        return false;
    }
    const leftInstance = left.instanceId.split('~')[0];
    const rightInstance = right.instanceId.split('~')[0];
    return Boolean(leftInstance) && leftInstance === rightInstance;
}

const ACTION_BUTTON_CLASS_NAME =
    'flex h-7 flex-1 items-center justify-center gap-1.5 rounded-[6px] bg-foreground/[.06] px-2 text-[12px] whitespace-nowrap text-foreground/90 transition-colors hover:bg-foreground/[.1] disabled:pointer-events-none disabled:opacity-50';

type ChatMemberCardProps = {
    userId: string;
    anchor: HTMLElement | null;
    onClose: () => void;
};

export function ChatMemberCard({
    userId,
    anchor,
    onClose
}: ChatMemberCardProps) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState<'nudge' | 'invite' | null>(null);
    const channel = useChannelStore((state) => state.channel);
    const friend = useFriendRosterStore((state) => state.friendsById[userId]);
    const stats = useFriendStatsStore((state) => state.byUserId[userId]);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const myLocation = useRuntimeStore(
        (state) =>
            state.auth.currentUserSnapshot?.location ??
            state.gameState.currentLocation
    );

    const member = channelMember(channel, userId);
    const displayName = member?.displayName || friend?.displayName || userId;
    const isHost = isChannelHost(channel, userId);
    const isMe = Boolean(myUserId && myUserId === userId);

    const friendLocation = friend?.$presence
        ? (presencePlace(friend.$presence)?.location ?? null)
        : null;
    const worldIds = useMemo(
        () =>
            friendLocation?.isRealInstance && friendLocation.worldId
                ? [friendLocation.worldId]
                : [],
        [friendLocation]
    );
    const worldSummaries = useWorldSummaries(worldIds);
    const worldName = friendLocation?.worldId
        ? (worldSummaries.get(friendLocation.worldId)?.name ?? '')
        : '';
    const sameInstance = useMemo(() => {
        if (!friendLocation || !myLocation) {
            return false;
        }
        return isSameInstance(parseLocation(myLocation), friendLocation);
    }, [friendLocation, myLocation]);

    const mutualCount =
        stats && !stats.mutualOptedOut && typeof stats.mutualCount === 'number'
            ? stats.mutualCount
            : null;

    const canInvite = Boolean(friend) && !member && !isMe;

    const handleNudge = async () => {
        if (busy) {
            return;
        }
        setBusy('nudge');
        try {
            await channelController.sendNudge(userId);
        } catch {
            toastChannelError(t);
        } finally {
            setBusy(null);
        }
    };

    const handleInvite = async () => {
        if (busy) {
            return;
        }
        setBusy('invite');
        try {
            const result = await channelController.invite(userId);
            if (result.ok) {
                toast.add({
                    type: 'success',
                    title: t('view.channel.chat.invite_sent', {
                        name: displayName
                    })
                });
            } else {
                toast.add({
                    type: 'error',
                    title: t(channelErrorTextKey(result.code))
                });
            }
        } catch {
            toastChannelError(t);
        } finally {
            setBusy(null);
        }
    };

    return (
        <ChatPopover
            open
            anchor={anchor}
            onClose={onClose}
            className="border-stroke-default bg-popover w-[260px] rounded-[10px] border p-[11px] shadow-2xl"
        >
            <div className="flex items-center gap-2.5">
                <ChatAvatar
                    userId={userId}
                    displayName={displayName}
                    avatarUrl={member?.avatarUrl ?? friend?.iconUrl ?? null}
                    size="lg"
                />
                <div className="min-w-0">
                    <div className="text-foreground truncate text-[14px] leading-[1.3] font-semibold">
                        {displayName}
                    </div>
                    <div className="text-content-tertiary truncate font-mono text-[11px] leading-[1.4]">
                        {userId}
                    </div>
                </div>
            </div>
            <div className="mt-[9px] flex flex-wrap items-center gap-2">
                {member ? (
                    <span className="text-content-secondary flex items-center gap-1.5 text-[11px]">
                        <i className="size-1.5 rounded-full bg-[#22c55e] shadow-[0_0_0_2px_rgba(34,197,94,.16)]" />
                        {t('view.channel.chat.online')}
                    </span>
                ) : (
                    <span className="text-content-tertiary text-[11px]">
                        {t('view.channel.chat.left_channel')}
                    </span>
                )}
                {isHost ? (
                    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-[#f59e0b]/12 px-[7px] text-[11px] text-[#f59e0b]">
                        <Crown className="size-3" />
                        {t('view.channel.common.host')}
                    </span>
                ) : null}
                {member?.stage === 'listen' ? (
                    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-[#ec4141]/12 px-[7px] text-[11px] text-[#f08a8a]">
                        <Headphones className="size-3" />
                        {t('view.channel.chat.in_listen')}
                    </span>
                ) : null}
                {member?.stage === 'watch' ? (
                    <span className="inline-flex h-5 items-center gap-1 rounded-full bg-[#fb7299]/12 px-[7px] text-[11px] text-[#fb7299]">
                        <Clapperboard className="size-3" />
                        {t('view.channel.chat.in_watch')}
                    </span>
                ) : null}
            </div>
            {mutualCount !== null || worldName || sameInstance ? (
                <div className="text-content-secondary mt-[9px] text-[12px] leading-[1.6]">
                    {mutualCount !== null ? (
                        <div>
                            {t('view.channel.chat.mutual_friends', {
                                count: mutualCount
                            })}
                        </div>
                    ) : null}
                    {worldName ? (
                        <div>
                            {t('view.channel.chat.now_in_world', {
                                name: worldName
                            })}
                        </div>
                    ) : null}
                    {sameInstance ? (
                        <div className="flex items-center gap-1 text-[#22c55e]">
                            <MapPin className="size-3" />
                            {t('view.channel.common.same_vrchat_room')}
                        </div>
                    ) : null}
                </div>
            ) : null}
            <div className="mt-[11px] flex gap-1.5">
                <button
                    type="button"
                    onClick={() =>
                        openUserDialog({
                            userId,
                            title: displayName,
                            seedData: friend ?? null
                        })
                    }
                    className={ACTION_BUTTON_CLASS_NAME}
                >
                    <User className="size-[13px]" />
                    {t('view.channel.chat.view_profile')}
                </button>
                {!isMe ? (
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                            void handleNudge();
                        }}
                        className={ACTION_BUTTON_CLASS_NAME}
                    >
                        <Hand className="size-[13px]" />
                        {t('view.channel.chat.nudge')}
                    </button>
                ) : null}
                {canInvite ? (
                    <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => {
                            void handleInvite();
                        }}
                        className={ACTION_BUTTON_CLASS_NAME}
                    >
                        <UserPlus className="size-[13px]" />
                        {t('view.channel.chat.invite')}
                    </button>
                ) : null}
            </div>
        </ChatPopover>
    );
}
