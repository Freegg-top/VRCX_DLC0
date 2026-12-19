// 频道页（路由 `/channel`）。
//
// 没在频道里 → 起始页（创建 / 加入）；在频道里 → 三栏：频道内 | 聊天室 | 成员。

import { useChannelStore } from '@/features/party/channel/channelStore';

import { ChannelChatSlot } from './ChannelChatSlot';
import { ChannelMembersPanel } from './ChannelMembersPanel';
import { ChannelSidePanel } from './ChannelSidePanel';
import { ChannelStartPage } from './ChannelStartPage';

export function ChannelPage() {
    const channel = useChannelStore((state) => state.channel);

    if (!channel) {
        return <ChannelStartPage />;
    }

    return (
        <div
            className="flex h-full min-h-0 min-w-0 overflow-hidden"
            data-testid="channel-room"
        >
            <ChannelSidePanel />
            <ChannelChatSlot />
            <ChannelMembersPanel />
        </div>
    );
}
