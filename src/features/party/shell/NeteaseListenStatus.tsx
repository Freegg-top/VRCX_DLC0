// 网易云页头的频道状态胶囊（设计稿 a3）：音质下拉旁边那一枚。
//
//   - 不在频道里：`Headphones` +「一起听」，点击跳频道页；
//   - 在频道里、没参加：`Headphones` +「一起听」，点击参加一起听；
//   - 在频道里、正在一起听：+ 参加者头像（最多 3 个）+「N 人已同步」+ 状态点，点击退出一起听；
//   - 正在群组频道里一起听：同一枚胶囊，显示「和 <群组名> 的 N 人一起听」，点击回群组频道。
//
// 在频道里时旁边还有一枚「邀请好友」描边小按钮。
//
// 这里不直接用 react-router 的 `useNavigate`：宿主页面（`NeteaseMusicPage`）的现有单测
// 没有包 Router，跳频道页走 `channelNavigate`（由 `ChannelHost` 登记）。

import { HeadphonesIcon, UserPlusIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import {
    membersInStage,
    syncedParticipantsCount
} from '@/features/party/channel/channelSelectors';
import {
    CHANNEL_ROUTE,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { buildGroupChannelRoute } from '@/features/party/group/groupChannelProtocol';
import { useGroupListenState } from '@/features/party/group/ui/useGroupListenState';
import { cn } from '@/lib/utils';
import { useModalStore } from '@/state/modalStore';

import { ChannelAvatar } from './ChannelAvatar';
import { runChannelAction } from './controller';
import { InviteFriendsPopover } from './InviteFriendsPopover';
import { channelNavigate } from './navigation';
import { stageStatusDotClass } from './stageView';

/** 头像最多显示 3 个。 */
const MAX_AVATARS = 3;

const CAPSULE_CLASS =
    'flex h-7 shrink-0 items-center gap-1.5 rounded-(--ne-radius-pill) border border-(--ne-border) bg-(--ne-card) px-[11px] text-xs whitespace-nowrap text-(--ne-text) transition-colors hover:bg-(--ne-card-hover)';

export function NeteaseListenStatus() {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const channel = useChannelStore((state) => state.channel);
    const myStage = useChannelStore((state) => state.myStage);
    const listenSync = useChannelStore((state) => state.stageSync.listen);
    const groupListen = useGroupListenState();
    const inChannel = channel !== null;
    const listening = inChannel && myStage === 'listen';
    const participants: ChannelMember[] = channel
        ? membersInStage(channel, 'listen')
        : [];
    const syncedCount = channel
        ? syncedParticipantsCount(channel, 'listen')
        : 0;

    const label = !inChannel
        ? t('view.channel.netease.open_channel')
        : listening
          ? t('view.channel.netease.leave_listen')
          : t('view.channel.netease.join_listen');

    /**
     * 跳频道页 / 参加一起听都要先二次确认（参加后播放列表会同步给频道里的所有人）；
     * 退出一起听不拦。
     */
    const handleClick = async () => {
        if (!inChannel) {
            const confirmed = await confirm({
                title: t('view.channel.netease.open_channel_confirm_title'),
                description: t(
                    'view.channel.netease.open_channel_confirm_description'
                ),
                confirmText: t('view.channel.cinema.go_to_channel'),
                cancelText: t('dialog.alertdialog.cancel')
            });
            if (!confirmed.ok) {
                return;
            }
            channelNavigate(CHANNEL_ROUTE);
            return;
        }
        if (listening) {
            void runChannelAction((controller) => controller.setStage(null));
            return;
        }
        const confirmed = await confirm({
            title: t('view.channel.netease.join_listen_confirm_title'),
            description: t(
                'view.channel.netease.join_listen_confirm_description',
                { count: channel?.members.length ?? 0 }
            ),
            confirmText: t('view.channel.netease.join_listen_confirm_action'),
            cancelText: t('dialog.alertdialog.cancel')
        });
        if (!confirmed.ok) {
            return;
        }
        void runChannelAction((controller) => controller.setStage('listen'));
    };

    // 群组频道的一起听：同一枚胶囊，点击回群组频道页（普通频道没在听时才显示）。
    if (groupListen && !listening) {
        const groupLabel = t('view.channel_group.back_to_group');
        return (
            <button
                type="button"
                aria-label={groupLabel}
                title={groupLabel}
                data-testid="ne-channel-listen"
                data-state="group"
                onClick={() => {
                    channelNavigate(
                        buildGroupChannelRoute(groupListen.groupId)
                    );
                }}
                className={CAPSULE_CLASS}
            >
                <HeadphonesIcon className="size-3.5 shrink-0 text-(--ne-accent)" />
                <span>{t('view.channel.common.listen')}</span>
                <span
                    className="mx-0.5 size-[3px] shrink-0 rounded-full bg-(--ne-text-3)"
                    aria-hidden="true"
                />
                {groupListen.participants.length > 0 ? (
                    <span
                        className="flex shrink-0 items-center"
                        data-testid="ne-channel-listen-avatars"
                    >
                        {groupListen.participants
                            .slice(0, MAX_AVATARS)
                            .map((member) => (
                                <ChannelAvatar
                                    key={member.userId}
                                    userId={member.userId}
                                    name={member.displayName}
                                    avatarUrl={member.avatarUrl}
                                    size={20}
                                    className="-ml-1 ring-1 ring-(--ne-card) first:ml-0"
                                />
                            ))}
                    </span>
                ) : null}
                <span data-testid="ne-channel-listen-group">
                    {t('view.channel_group.netease_listen_with_group', {
                        name: groupListen.name,
                        count: groupListen.participants.length
                    })}
                </span>
                <span
                    className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        stageStatusDotClass(groupListen.syncStatus)
                    )}
                    data-testid="ne-channel-listen-dot"
                    data-status={groupListen.syncStatus}
                    aria-hidden="true"
                />
            </button>
        );
    }

    return (
        <>
            <button
                type="button"
                aria-label={label}
                title={label}
                data-testid="ne-channel-listen"
                data-state={
                    !inChannel ? 'idle' : listening ? 'joined' : 'available'
                }
                onClick={() => {
                    void handleClick();
                }}
                className={CAPSULE_CLASS}
            >
                <HeadphonesIcon className="size-3.5 shrink-0 text-(--ne-accent)" />
                {/* 正在一起听时直接把「退出一起听」写在胶囊上，别让人猜这一枚是干嘛的。 */}
                <span>
                    {listening
                        ? t('view.channel.netease.leave_listen')
                        : t('view.channel.common.listen')}
                </span>
                {listening ? (
                    <>
                        <span
                            className="mx-0.5 size-[3px] shrink-0 rounded-full bg-(--ne-text-3)"
                            aria-hidden="true"
                        />
                        {participants.length > 0 ? (
                            <span
                                className="flex shrink-0 items-center"
                                data-testid="ne-channel-listen-avatars"
                            >
                                {participants
                                    .slice(0, MAX_AVATARS)
                                    .map((member) => (
                                        <ChannelAvatar
                                            key={member.userId}
                                            userId={member.userId}
                                            name={member.displayName}
                                            avatarUrl={member.avatarUrl}
                                            size={20}
                                            className="-ml-1 ring-1 ring-(--ne-card) first:ml-0"
                                        />
                                    ))}
                            </span>
                        ) : null}
                        <span data-testid="ne-channel-listen-synced">
                            {t('view.channel.common.synced_count', {
                                count: syncedCount
                            })}
                        </span>
                        <span
                            className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                stageStatusDotClass(listenSync.status)
                            )}
                            data-testid="ne-channel-listen-dot"
                            data-status={listenSync.status}
                            aria-hidden="true"
                        />
                    </>
                ) : null}
            </button>
            {inChannel ? (
                <InviteFriendsPopover
                    align="end"
                    trigger={
                        <button
                            type="button"
                            data-testid="ne-channel-invite"
                            className="flex h-7 shrink-0 items-center gap-[5px] rounded-(--ne-radius-pill) border border-(--ne-border) px-[11px] text-xs whitespace-nowrap text-(--ne-text-2) transition-colors hover:bg-(--ne-card-hover) hover:text-(--ne-text)"
                        >
                            <UserPlusIcon className="size-3 shrink-0" />
                            {t('view.channel.common.invite_friends')}
                        </button>
                    }
                />
            ) : null}
        </>
    );
}
