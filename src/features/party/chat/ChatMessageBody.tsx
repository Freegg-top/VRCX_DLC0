// 消息正文：文字（链接与 @ 胶囊）、图片、链接卡片。
// 完整版与精简版共用这一套渲染。

import { Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import { openExternalLink } from '@/services/shellIntegrationService';

import { ChatImageAttachment } from './ChatImageAttachment';
import { ChatLinkCardList } from './ChatLinkCards';
import {
    detectChatLinkCards,
    tokenizeChatText,
    type ChatDensity,
    type ChatMentionTarget
} from './chatUtils';

type ChatMessageBodyProps = {
    message: ChannelChatMessage;
    density: ChatDensity;
    membersById: ReadonlyMap<string, ChannelMember>;
    inChannel: boolean;
    myUserId: string | null;
};

export function ChatMessageBody({
    message,
    density,
    membersById,
    inChannel,
    myUserId
}: ChatMessageBodyProps) {
    const { t } = useTranslation();
    const text = message.kind === 'text' ? (message.text ?? '') : '';

    const mentionTargets = useMemo<ChatMentionTarget[]>(() => {
        const targets: ChatMentionTarget[] = [];
        for (const userId of message.mentions ?? []) {
            const name = membersById.get(userId)?.displayName;
            if (name) {
                targets.push({ userId, name });
            }
        }
        return targets;
    }, [message.mentions, membersById]);

    const tokens = useMemo(
        () => tokenizeChatText(text, mentionTargets),
        [text, mentionTargets]
    );
    const cards = useMemo(() => detectChatLinkCards(text), [text]);

    return (
        <>
            {text ? (
                <p className="text-foreground text-[13px] leading-[1.55] break-words whitespace-pre-wrap">
                    {tokens.map((token, index) => {
                        if (token.type === 'link') {
                            return (
                                <a
                                    key={index}
                                    href={token.href}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    onClick={(event) => {
                                        event.preventDefault();
                                        void openExternalLink(token.href);
                                    }}
                                    className="text-[#4f8cff] underline-offset-2 hover:underline"
                                >
                                    {token.value}
                                </a>
                            );
                        }
                        if (token.type === 'mention') {
                            return (
                                <span
                                    key={index}
                                    data-mention={token.userId}
                                    className="inline-block rounded-[4px] bg-[#4f8cff]/16 px-[5px] leading-[1.45] text-[#4f8cff] dark:text-[#8ab4ff]"
                                >
                                    {token.value}
                                </span>
                            );
                        }
                        return <Fragment key={index}>{token.value}</Fragment>;
                    })}
                </p>
            ) : null}
            {message.kind === 'image' ? (
                message.image ? (
                    <ChatImageAttachment
                        image={message.image}
                        density={density}
                    />
                ) : (
                    <div className="border-stroke-default bg-foreground/[.03] text-content-tertiary mt-0.5 flex h-[112px] w-[200px] max-w-full items-center justify-center rounded-lg border border-dashed text-[12px]">
                        {t('view.channel.chat.image_expired')}
                    </div>
                )
            ) : null}
            <ChatLinkCardList
                cards={cards}
                density={density}
                inChannel={inChannel}
                myUserId={myUserId}
            />
        </>
    );
}
