// 频道页中栏：聊天区本体。
//
// 聊天界面（消息列表、输入框、表情、图片、活动卡片）由另一位同事在
// `@/features/party/chat` 里实现，这里只负责给它一块位置，不做任何包装逻辑。

import { ChannelChatPanel } from '@/features/party/chat';

export function ChannelChatSlot() {
    return (
        <div
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            data-testid="channel-chat-slot"
        >
            <ChannelChatPanel variant="full" />
        </div>
    );
}
