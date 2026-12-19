// 输入区：多行输入（Enter 发送、Shift+Enter 换行、输入法组合中不发送）、
// 回复预览条、本地图片预览（点按钮 / 粘贴 / 拖拽）、@ 成员浮层。
// 精简版（放映厅）只有一行输入框 + 圆形发送按钮。

import { AtSign, CornerUpLeft, ImagePlus, Send, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
    ChangeEvent,
    ClipboardEvent,
    DragEvent,
    KeyboardEvent
} from 'react';
import { useTranslation } from 'react-i18next';

import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import type { ChannelChatMessage } from '@/features/party/channel/channelStore';
import { CHANNEL_MAX_MESSAGE_CHARS } from '@/features/party/channel/channelStore';
import { cn } from '@/lib/utils';

import { channelController } from './chatController';
import { ChatMentionPicker } from './ChatMentionPicker';
import {
    chatQuotePreviewText,
    matchChatMentionUserIds,
    type ChatDensity,
    type ChatMentionTarget
} from './chatUtils';

type ChatComposerProps = {
    density: ChatDensity;
    channelTitle: string;
    members: readonly ChannelMember[];
    myUserId: string | null;
    replyTo: ChannelChatMessage | null;
    replyAuthorName: string;
    onCancelReply: () => void;
    /** 发一条文字消息；失败由面板提示（控制器会留下一条「未送达」的本地消息）。 */
    onSend: (
        text: string,
        options: { replyTo: number | null; mentions: string[] }
    ) => void;
    /** 发一张图片；返回 false 表示没发出去，预览留在输入区里等重试。 */
    onSendImage: (file: File) => Promise<boolean>;
    /**
     * 用户正在输入。缺省通知临时频道控制器（频道聊天、放映厅）；
     * 群组频道复用这个输入区，但不该往临时频道里报「正在输入」。
     */
    onTyping?: () => void;
};

type StagedImage = { file: File; url: string };

const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp';

const ICON_BUTTON_CLASS_NAME =
    'flex size-7 items-center justify-center rounded-[6px] text-content-secondary transition-colors hover:bg-foreground/10 hover:text-foreground';

/** 光标前正在输入的那个 `@查询`；没有就返回 null。 */
function detectMentionQuery(text: string, caret: number): string | null {
    const before = text.slice(0, caret);
    const at = before.lastIndexOf('@');
    if (at < 0) {
        return null;
    }
    const query = before.slice(at + 1);
    if (/[\s@]/.test(query)) {
        return null;
    }
    return query;
}

function notifyChannelTyping() {
    channelController.notifyTyping();
}

export function ChatComposer({
    density,
    channelTitle,
    members,
    myUserId,
    replyTo,
    replyAuthorName,
    onCancelReply,
    onSend,
    onSendImage,
    onTyping = notifyChannelTyping
}: ChatComposerProps) {
    const { t } = useTranslation();
    const isFull = density === 'full';
    const [value, setValue] = useState('');
    const [staged, setStaged] = useState<StagedImage | null>(null);
    const [mentionQuery, setMentionQuery] = useState<string | null>(null);
    const [mentionIndex, setMentionIndex] = useState(0);
    const [dragging, setDragging] = useState(false);
    const composingRef = useRef(false);
    const inputRef = useRef<HTMLTextAreaElement | HTMLInputElement | null>(
        null
    );
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const pendingCaretRef = useRef<number | null>(null);

    // 预览用的 object URL 归输入区所有：换图、删图、卸载时释放。
    useEffect(() => {
        return () => {
            if (staged) {
                URL.revokeObjectURL(staged.url);
            }
        };
    }, [staged]);

    useLayoutEffect(() => {
        const caret = pendingCaretRef.current;
        if (caret === null) {
            return;
        }
        pendingCaretRef.current = null;
        const element = inputRef.current;
        if (!element) {
            return;
        }
        element.focus();
        element.setSelectionRange(caret, caret);
    }, [value]);

    const mentionTargets = useMemo<ChatMentionTarget[]>(
        () =>
            members.map((member) => ({
                userId: member.userId,
                name: member.displayName
            })),
        [members]
    );

    const mentionMembers = useMemo(() => {
        if (mentionQuery === null) {
            return [];
        }
        const query = mentionQuery.toLowerCase();
        return members.filter(
            (member) =>
                member.userId !== myUserId &&
                (!query || member.displayName.toLowerCase().includes(query))
        );
    }, [members, mentionQuery, myUserId]);

    const activeIndex = Math.min(
        mentionIndex,
        Math.max(0, mentionMembers.length - 1)
    );

    const stageImage = (file: File) => {
        if (!file.type.startsWith('image/')) {
            return;
        }
        setStaged({ file, url: URL.createObjectURL(file) });
    };

    const handleChange = (
        event: ChangeEvent<HTMLTextAreaElement | HTMLInputElement>
    ) => {
        const next = event.target.value;
        const caret = event.target.selectionStart ?? next.length;
        setValue(next);
        setMentionIndex(0);
        setMentionQuery(isFull ? detectMentionQuery(next, caret) : null);
        if (next) {
            onTyping();
        }
    };

    const insertMention = (member: ChannelMember) => {
        const element = inputRef.current;
        const caret = element?.selectionStart ?? value.length;
        const at = value.lastIndexOf('@', Math.max(0, caret - 1));
        const start = at >= 0 ? at : value.length;
        const inserted = `@${member.displayName} `;
        pendingCaretRef.current = start + inserted.length;
        setValue(`${value.slice(0, start)}${inserted}${value.slice(caret)}`);
        setMentionQuery(null);
        setMentionIndex(0);
    };

    const handleAtButton = () => {
        const element = inputRef.current;
        const start = element?.selectionStart ?? value.length;
        const end = element?.selectionEnd ?? start;
        pendingCaretRef.current = start + 1;
        setValue(`${value.slice(0, start)}@${value.slice(end)}`);
        setMentionIndex(0);
        setMentionQuery('');
    };

    const handleSend = async () => {
        const text = value.trim();
        if (!text && !staged) {
            return;
        }
        setMentionQuery(null);
        if (text) {
            onSend(text, {
                replyTo: replyTo?.seq ?? null,
                mentions: matchChatMentionUserIds(text, mentionTargets)
            });
            setValue('');
        }
        if (staged) {
            const sent = await onSendImage(staged.file);
            if (sent) {
                setStaged(null);
            }
        }
    };

    const handleKeyDown = (
        event: KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>
    ) => {
        if (mentionQuery !== null && isFull) {
            if (event.key === 'ArrowDown') {
                event.preventDefault();
                setMentionIndex((index) =>
                    mentionMembers.length
                        ? (index + 1) % mentionMembers.length
                        : 0
                );
                return;
            }
            if (event.key === 'ArrowUp') {
                event.preventDefault();
                setMentionIndex((index) =>
                    mentionMembers.length
                        ? (index - 1 + mentionMembers.length) %
                          mentionMembers.length
                        : 0
                );
                return;
            }
            if (event.key === 'Enter' || event.key === 'Tab') {
                const member = mentionMembers[activeIndex];
                if (member) {
                    event.preventDefault();
                    insertMention(member);
                    return;
                }
            }
            if (event.key === 'Escape') {
                event.preventDefault();
                setMentionQuery(null);
                return;
            }
        }
        if (event.key === 'Enter' && !event.shiftKey) {
            if (event.nativeEvent.isComposing || composingRef.current) {
                return;
            }
            event.preventDefault();
            void handleSend();
        }
    };

    const handlePaste = (
        event: ClipboardEvent<HTMLTextAreaElement | HTMLInputElement>
    ) => {
        if (!isFull) {
            return;
        }
        const files = Array.from(event.clipboardData?.files ?? []);
        const image = files.find((file) => file.type.startsWith('image/'));
        if (image) {
            event.preventDefault();
            stageImage(image);
        }
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
        if (!isFull) {
            return;
        }
        event.preventDefault();
        setDragging(false);
        const files = Array.from(event.dataTransfer?.files ?? []);
        const image = files.find((file) => file.type.startsWith('image/'));
        if (image) {
            stageImage(image);
        }
    };

    const canSend = Boolean(value.trim()) || Boolean(staged);

    if (!isFull) {
        return (
            <div className="border-stroke-subtle flex shrink-0 items-center gap-2 border-t px-3 py-2.5">
                <input
                    ref={(element) => {
                        inputRef.current = element;
                    }}
                    type="text"
                    value={value}
                    maxLength={CHANNEL_MAX_MESSAGE_CHARS}
                    placeholder={t(
                        'view.channel.chat.composer_placeholder_plain'
                    )}
                    onChange={handleChange}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    onCompositionStart={() => {
                        composingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                        composingRef.current = false;
                    }}
                    className="border-stroke-default bg-surface-raised text-foreground placeholder:text-content-tertiary h-8 min-w-0 flex-1 rounded-[8px] border px-2.5 text-[12px] outline-none focus-visible:border-[#4f8cff]"
                />
                <button
                    type="button"
                    aria-label={t('view.channel.chat.send')}
                    disabled={!canSend}
                    onClick={() => {
                        void handleSend();
                    }}
                    className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#4f8cff] text-white transition-opacity disabled:opacity-50"
                >
                    <Send className="size-3.5" />
                </button>
            </div>
        );
    }

    return (
        <div
            className="relative mx-4 mb-3 shrink-0"
            onDragEnter={(event) => {
                event.preventDefault();
                setDragging(true);
            }}
            onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
        >
            {mentionQuery !== null ? (
                <ChatMentionPicker
                    members={mentionMembers}
                    activeIndex={activeIndex}
                    onSelect={insertMention}
                    onHighlight={setMentionIndex}
                />
            ) : null}
            <div
                className={cn(
                    'bg-surface-raised overflow-hidden rounded-[10px] border transition-colors',
                    dragging ? 'border-[#4f8cff]' : 'border-stroke-default'
                )}
            >
                {replyTo ? (
                    <div className="border-stroke-subtle bg-foreground/[.02] text-content-secondary flex h-7 items-center gap-1.5 border-b px-2.5 text-[12px]">
                        <CornerUpLeft className="size-3 shrink-0" />
                        <span className="shrink-0">
                            {t('view.channel.chat.replying_to')}
                        </span>
                        <span className="text-foreground/85 truncate">
                            {t('view.channel.chat.quote_line', {
                                name: replyAuthorName,
                                text: chatQuotePreviewText(replyTo, t)
                            })}
                        </span>
                        <button
                            type="button"
                            aria-label={t('view.channel.chat.cancel_reply')}
                            onClick={onCancelReply}
                            className="text-content-tertiary hover:text-foreground ml-auto flex size-5 shrink-0 items-center justify-center rounded transition-colors"
                        >
                            <X className="size-3" />
                        </button>
                    </div>
                ) : null}
                {staged ? (
                    <div className="px-3 pt-2">
                        <div className="relative inline-block">
                            <img
                                src={staged.url}
                                alt=""
                                className="max-h-[112px] max-w-[200px] rounded-lg object-cover"
                            />
                            <button
                                type="button"
                                aria-label={t('view.channel.chat.remove_image')}
                                onClick={() => setStaged(null)}
                                className="absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full bg-black/62 text-white transition-colors hover:bg-black/80"
                            >
                                <X className="size-3" />
                            </button>
                        </div>
                    </div>
                ) : null}
                <textarea
                    ref={(element) => {
                        inputRef.current = element;
                    }}
                    value={value}
                    rows={1}
                    maxLength={CHANNEL_MAX_MESSAGE_CHARS}
                    placeholder={
                        channelTitle
                            ? t('view.channel.chat.composer_placeholder', {
                                  title: channelTitle
                              })
                            : t('view.channel.chat.composer_placeholder_plain')
                    }
                    onChange={handleChange}
                    onKeyDown={handleKeyDown}
                    onPaste={handlePaste}
                    onCompositionStart={() => {
                        composingRef.current = true;
                    }}
                    onCompositionEnd={() => {
                        composingRef.current = false;
                    }}
                    className="text-foreground placeholder:text-content-tertiary block [field-sizing:content] max-h-40 min-h-[40px] w-full resize-none overflow-y-auto bg-transparent px-3 py-2.5 text-[13px] leading-[1.5] outline-none"
                />
                <div className="flex items-center gap-0.5 px-2 pb-1.5">
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept={IMAGE_ACCEPT}
                        className="hidden"
                        onChange={(event) => {
                            const file = event.target.files?.[0];
                            if (file) {
                                stageImage(file);
                            }
                            event.target.value = '';
                        }}
                    />
                    <button
                        type="button"
                        aria-label={t('view.channel.chat.image_button')}
                        title={t('view.channel.chat.image_button')}
                        onClick={() => fileInputRef.current?.click()}
                        className={ICON_BUTTON_CLASS_NAME}
                    >
                        <ImagePlus className="size-3.5" />
                    </button>
                    <button
                        type="button"
                        aria-label={t('view.channel.chat.mention_button')}
                        title={t('view.channel.chat.mention_button')}
                        onClick={handleAtButton}
                        className={ICON_BUTTON_CLASS_NAME}
                    >
                        <AtSign className="size-3.5" />
                    </button>
                    <span className="text-content-tertiary mr-2.5 ml-auto text-[11px]">
                        {t('view.channel.chat.send_hint')}
                    </span>
                    <button
                        type="button"
                        disabled={!canSend}
                        onClick={() => {
                            void handleSend();
                        }}
                        className="h-[26px] rounded-[6px] bg-[#4f8cff] px-3 text-[12px] font-medium text-white transition-opacity disabled:opacity-50"
                    >
                        {t('view.channel.chat.send')}
                    </button>
                </div>
            </div>
        </div>
    );
}
