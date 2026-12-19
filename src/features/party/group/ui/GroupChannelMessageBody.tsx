// 群组频道消息的正文：文字（链接与 @ 胶囊）、图片、卡片。
//
// 文字的切分规则与临时频道一致（`tokenizeChatText`），只是 @ 的名字来自群组频道自己的名单。

import { Fragment, useMemo } from 'react';

import {
    tokenizeChatText,
    type ChatMentionTarget
} from '@/features/party/chat/chatUtils';
import { openExternalLink } from '@/services/shellIntegrationService';

import type { GroupChannelMessage } from './core';
import { GroupChannelCard } from './GroupChannelCards';
import { GroupChannelImage } from './GroupChannelImage';

export function GroupChannelMessageBody({
    message,
    namesById,
    nowMs,
    language
}: {
    message: GroupChannelMessage;
    namesById: ReadonlyMap<string, string>;
    nowMs: number;
    language: string;
}) {
    const text = message.kind === 'text' ? (message.text ?? '') : '';

    const mentionTargets = useMemo<ChatMentionTarget[]>(() => {
        const targets: ChatMentionTarget[] = [];
        for (const userId of message.mentions ?? []) {
            const name = namesById.get(userId);
            if (name) {
                targets.push({ userId, name });
            }
        }
        return targets;
    }, [message.mentions, namesById]);

    const tokens = useMemo(
        () => tokenizeChatText(text, mentionTargets),
        [text, mentionTargets]
    );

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
            {message.kind === 'image' && message.image ? (
                <GroupChannelImage image={message.image} />
            ) : null}
            {message.kind === 'card' && message.card ? (
                <div className="mt-1">
                    <GroupChannelCard
                        card={message.card}
                        nowMs={nowMs}
                        language={language}
                    />
                </div>
            ) : null}
        </>
    );
}
