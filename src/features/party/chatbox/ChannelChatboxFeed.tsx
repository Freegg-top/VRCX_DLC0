// 频道 → VRChat 聊天框的运行时接线（挂在频道外壳里，不渲染任何东西）。
//
//   1. 「在一起」状态：频道状态变化后，把三段文字写进聊天框（稍等片刻再写，合并连续变化）；
//      离开频道或组件卸载时清空。
//   2. 互动提醒：收到邀请、被 @、有人在放映厅开始播放时各发一行字（节流 5 秒一条）。
//      刚进入频道时已有的消息和邀请不补发。

import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { commands } from '@/platform/tauri/bindings';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    isChannelInvite,
    type ChannelSnapshot,
    type ChannelStageKind,
    type InboxInvite
} from '../channel/channelProtocol';
import {
    latestConfirmedSeq,
    memberDisplayName
} from '../channel/channelSelectors';
import {
    useChannelStore,
    type ChannelChatMessage
} from '../channel/channelStore';
import { groupMemberName, useGroupStageView } from '../group/ui/groupStageView';
import {
    createNotifyThrottle,
    useChannelChatboxSettings
} from './channelChatboxSettingsStore';
import {
    buildChannelChatboxStrings,
    buildGroupChannelChatboxStrings,
    cinemaLine,
    inviteLine,
    mentionLine,
    type ChannelChatboxStrings
} from './channelChatboxStrings';

/** 状态文字延后写入的时间：合并「加入频道 + 切活动 + 第一首歌」这种连续变化。 */
export const CHATBOX_STATUS_WRITE_DELAY_MS = 800;

export type NotifyCursor = {
    channelId: string | null;
    inviteIds: Set<string>;
    lastMessageSeq: number;
};

export function createNotifyCursor(): NotifyCursor {
    return { channelId: null, inviteIds: new Set(), lastMessageSeq: 0 };
}

/**
 * 算出这次变化需要发的提醒行，并把游标推进到最新。
 * 换了频道（包括退出频道）时只重置游标、不产生任何提醒。
 */
export function collectNotifyLines(
    cursor: NotifyCursor,
    params: {
        channel: ChannelSnapshot | null;
        invites: readonly InboxInvite[];
        messages: readonly ChannelChatMessage[];
        myUserId: string | null;
        myStage: ChannelStageKind | null;
        t: TFunction;
    }
): string[] {
    const { channel, invites, messages, myUserId, myStage, t } = params;
    const channelId = channel?.id ?? null;
    if (cursor.channelId !== channelId) {
        cursor.channelId = channelId;
        cursor.inviteIds = new Set(invites.map((invite) => invite.id));
        cursor.lastMessageSeq = latestConfirmedSeq(messages);
        return [];
    }
    const lines: string[] = [];
    for (const invite of invites) {
        if (cursor.inviteIds.has(invite.id)) {
            continue;
        }
        cursor.inviteIds.add(invite.id);
        if (isChannelInvite(invite)) {
            lines.push(inviteLine(t, invite.from_display_name, invite.title));
        }
    }
    for (const message of messages) {
        if (
            message.pending ||
            message.seq <= cursor.lastMessageSeq ||
            message.fromUserId === myUserId
        ) {
            continue;
        }
        if (message.seq > cursor.lastMessageSeq) {
            cursor.lastMessageSeq = message.seq;
        }
        if (
            message.kind === 'text' &&
            myUserId !== null &&
            message.mentions.includes(myUserId) &&
            message.text
        ) {
            lines.push(
                mentionLine(
                    t,
                    memberDisplayName(channel, message.fromUserId),
                    message.text
                )
            );
        } else if (
            message.kind === 'activity' &&
            message.item &&
            myStage !== 'watch'
        ) {
            lines.push(
                cinemaLine(
                    t,
                    memberDisplayName(channel, message.fromUserId),
                    message.item.title
                )
            );
        }
    }
    return lines;
}

function sameStrings(a: ChannelChatboxStrings, b: ChannelChatboxStrings) {
    return (
        a.channel === b.channel &&
        a.together === b.together &&
        a.status === b.status
    );
}

export function ChannelChatboxFeed() {
    const { t, i18n } = useTranslation();
    const channel = useChannelStore((state) => state.channel);
    const myStage = useChannelStore((state) => state.myStage);
    const messages = useChannelStore((state) => state.messages);
    const invites = useChannelStore((state) => state.invites);
    const groupStage = useGroupStageView();
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const notifyEnabled = useChannelChatboxSettings(
        (state) => state.notifyEnabled
    );
    const writtenRef = useRef<ChannelChatboxStrings>({
        channel: '',
        together: '',
        status: ''
    });
    const cursorRef = useRef(createNotifyCursor());
    const throttleRef = useRef(createNotifyThrottle());

    // 1. 「在一起」状态（普通频道优先；不在普通频道里时看群组频道）
    useEffect(() => {
        const next =
            channel || !groupStage
                ? buildChannelChatboxStrings({
                      channel,
                      myUserId,
                      myStage,
                      t
                  })
                : buildGroupChannelChatboxStrings({
                      title: groupStage.title || groupStage.groupName,
                      myUserId,
                      myStage: groupStage.myStage,
                      stage:
                          groupStage.myStage === 'listen'
                              ? groupStage.listen
                              : groupStage.myStage === 'watch'
                                ? groupStage.watch
                                : null,
                      memberIds: groupStage.members.map(
                          (member) => member.userId
                      ),
                      nameOf: (userId) => groupMemberName(groupStage, userId),
                      t
                  });
        if (sameStrings(next, writtenRef.current)) {
            return;
        }
        const timer = setTimeout(() => {
            writtenRef.current = next;
            void commands
                .appChatboxChannelSet(next.channel, next.together, next.status)
                .catch(() => {
                    // 不在程序壳里，或聊天框服务暂时不可用：下次状态变化时会再写
                });
        }, CHATBOX_STATUS_WRITE_DELAY_MS);
        return () => clearTimeout(timer);
    }, [channel, groupStage, myUserId, myStage, t, i18n.language]);

    // 卸载时清空，避免频道页关闭后聊天框还留着上一次的状态
    useEffect(
        () => () => {
            void commands.appChatboxChannelSet('', '', '').catch(() => {});
        },
        []
    );

    // 2. 互动提醒（开关关着时也推进游标，之后打开开关不会把旧消息补发一遍）
    useEffect(() => {
        const lines = collectNotifyLines(cursorRef.current, {
            channel,
            invites,
            messages,
            myUserId,
            myStage,
            t
        });
        if (!notifyEnabled) {
            return;
        }
        for (const line of lines) {
            if (!throttleRef.current(line)) {
                continue;
            }
            void commands.appChatboxSend(line).catch(() => {});
        }
    }, [channel, invites, messages, myUserId, myStage, notifyEnabled, t]);

    return null;
}
