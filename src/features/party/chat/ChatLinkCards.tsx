// 消息正文里的链接卡片：B 站视频 →「在放映厅播放」，网易云歌曲 / 歌单 →「加入一起听」。
//
// 完整版：图标 + 标题 +（域名 · 时长）+ 按钮。
// 精简版（放映厅右侧 300px 宽的栏）：一行——图标 + 标题（省略）+ 小按钮，不显示域名。

import { AudioLines, MonitorPlay } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import { biliVideoDetail } from '@/features/mini-bili/miniBiliRepository';
import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';
import { toast } from '@/services/toastService';

import { channelController } from './chatController';
import { toastChannelError, toastChannelResult } from './chatFeedback';
import {
    CHAT_CARD_CLASS_NAME,
    CHAT_PINK_BUTTON_CLASS_NAME,
    CHAT_RED_BUTTON_CLASS_NAME
} from './chatStyles';
import {
    chatLinkHost,
    chatLinkLabel,
    formatChatDuration,
    type ChatDensity,
    type ChatLinkCard
} from './chatUtils';

type BiliCardInfo = {
    title: string;
    cover: string;
    durationMs: number;
    cid: number | null;
};

const biliInfoCache = new Map<string, Promise<BiliCardInfo | null>>();

function loadBiliCardInfo(bvid: string): Promise<BiliCardInfo | null> {
    const cached = biliInfoCache.get(bvid);
    if (cached) {
        return cached;
    }
    const request = biliVideoDetail({ bvid })
        .then((detail) => ({
            title: detail.title ?? '',
            cover: detail.pic ?? '',
            durationMs: Math.max(0, Math.round((detail.duration ?? 0) * 1000)),
            cid:
                typeof detail.cid === 'number' && detail.cid > 0
                    ? detail.cid
                    : null
        }))
        .catch(() => {
            // 失败不缓存：下次再显示这张卡片时可以重试。
            biliInfoCache.delete(bvid);
            return null;
        });
    biliInfoCache.set(bvid, request);
    return request;
}

/** 会话内的视频信息缓存（退出频道 / 退出登录时清掉）。 */
export function clearChatLinkCardCache(): void {
    biliInfoCache.clear();
}

const CARD_CLASS_NAME = `flex w-[260px] max-w-full min-w-0 flex-col p-2.5 ${CHAT_CARD_CLASS_NAME}`;

type ChatLinkCardFrameProps = {
    kind: 'bili' | 'netease';
    density: ChatDensity;
    icon: ReactNode;
    title: string;
    /** 完整版标题的断词方式（B 站标题按词断，网易云链接任意位置断）。 */
    titleClassName?: string;
    subtitle: string;
    hint: string;
    buttonClassName: string;
    buttonLabel: string;
    disabled: boolean;
    onClick: () => void;
};

/** 卡片的两种排版：完整版（竖排）与精简版（一行）。 */
function ChatLinkCardFrame({
    kind,
    density,
    icon,
    title,
    titleClassName,
    subtitle,
    hint,
    buttonClassName,
    buttonLabel,
    disabled,
    onClick
}: ChatLinkCardFrameProps) {
    const button = (
        <button
            type="button"
            disabled={disabled}
            title={hint || undefined}
            onClick={onClick}
            className={buttonClassName}
        >
            {buttonLabel}
        </button>
    );

    if (density === 'slim') {
        return (
            <div
                data-testid="chat-link-card"
                data-density="slim"
                data-link-kind={kind}
                className="w-full min-w-0"
            >
                <div
                    className={`flex w-full items-center gap-1.5 py-1 pr-1.5 pl-2 ${CHAT_CARD_CLASS_NAME}`}
                >
                    {icon}
                    <span className="text-foreground min-w-0 flex-1 truncate text-[12px]">
                        {title}
                    </span>
                    {button}
                </div>
                {hint ? (
                    <div className="text-content-tertiary mt-0.5 truncate px-2 text-[10.5px]">
                        {hint}
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div
            data-testid="chat-link-card"
            data-density="full"
            data-link-kind={kind}
            className={CARD_CLASS_NAME}
        >
            <div className="flex items-start gap-[7px]">
                {icon}
                <span
                    className={cn(
                        'text-foreground line-clamp-2 text-[12px] leading-[1.45]',
                        titleClassName ?? 'break-words'
                    )}
                >
                    {title}
                </span>
            </div>
            <div className="text-content-tertiary mt-[3px] truncate text-[11px]">
                {subtitle}
            </div>
            <div className="mt-[9px]">{button}</div>
            {hint ? (
                <div className="text-content-tertiary mt-1 text-[11px]">
                    {hint}
                </div>
            ) : null}
        </div>
    );
}

function ChatBiliCard({
    card,
    density,
    inChannel,
    myUserId
}: {
    card: Extract<ChatLinkCard, { kind: 'bili' }>;
    density: ChatDensity;
    inChannel: boolean;
    myUserId: string | null;
}) {
    const { t } = useTranslation();
    const [info, setInfo] = useState<BiliCardInfo | null>(null);
    const [loading, setLoading] = useState(Boolean(card.bvid));
    const [playing, setPlaying] = useState(false);

    useEffect(() => {
        if (!card.bvid) {
            setInfo(null);
            setLoading(false);
            return undefined;
        }
        let cancelled = false;
        setLoading(true);
        loadBiliCardInfo(card.bvid).then((value) => {
            if (cancelled) {
                return;
            }
            setInfo(value);
            setLoading(false);
        });
        return () => {
            cancelled = true;
        };
    }, [card.bvid]);

    const host = chatLinkHost(card.url);
    const title = info?.title || chatLinkLabel(card.url);
    const subtitle = info
        ? `${host} · ${formatChatDuration(info.durationMs)}`
        : host;
    const hint = !inChannel
        ? t('view.channel.chat.join_channel_hint')
        : !card.bvid || (!loading && !info)
          ? t('view.channel.chat.video_unavailable')
          : '';
    const disabled = !inChannel || loading || !info || playing;

    const handlePlay = async () => {
        if (!card.bvid || !info || playing) {
            return;
        }
        setPlaying(true);
        try {
            const item: WatchItem = {
                uid: `bili:${card.bvid}:${Date.now().toString(36)}`,
                bvid: card.bvid,
                cid: info.cid,
                title: info.title || chatLinkLabel(card.url),
                cover: info.cover,
                durationMs: info.durationMs,
                live: false,
                addedBy: myUserId ?? ''
            };
            toastChannelResult(
                t,
                await channelController.enqueueWatchItems([item], true)
            );
        } catch {
            toastChannelError(t);
        } finally {
            setPlaying(false);
        }
    };

    return (
        <ChatLinkCardFrame
            kind="bili"
            density={density}
            icon={
                <MonitorPlay
                    className={cn(
                        'shrink-0 text-[#fb7299]',
                        density === 'slim' ? 'size-3.5' : 'mt-0.5 size-[15px]'
                    )}
                />
            }
            title={title}
            subtitle={subtitle}
            hint={hint}
            buttonClassName={cn(
                CHAT_PINK_BUTTON_CLASS_NAME,
                density === 'slim' && 'h-5 px-1.5 text-[11px]'
            )}
            buttonLabel={t('view.channel.chat.watch_in_cinema')}
            disabled={disabled}
            onClick={() => {
                void handlePlay();
            }}
        />
    );
}

function ChatNeteaseCard({
    card,
    density,
    inChannel
}: {
    card: Extract<ChatLinkCard, { kind: 'netease' }>;
    density: ChatDensity;
    inChannel: boolean;
}) {
    const { t } = useTranslation();
    const hint = inChannel ? '' : t('view.channel.chat.join_channel_hint');
    return (
        <ChatLinkCardFrame
            kind="netease"
            density={density}
            icon={
                <AudioLines
                    className={cn(
                        'shrink-0 text-[#ec4141]',
                        density === 'slim' ? 'size-3.5' : 'mt-0.5 size-[15px]'
                    )}
                />
            }
            title={chatLinkLabel(card.url)}
            titleClassName="break-all"
            subtitle={t(
                card.itemKind === 'song'
                    ? 'view.channel.chat.netease_song'
                    : 'view.channel.chat.netease_playlist'
            )}
            hint={hint}
            buttonClassName={cn(
                CHAT_RED_BUTTON_CLASS_NAME,
                density === 'slim' && 'h-5 px-1.5 text-[11px]'
            )}
            buttonLabel={t('view.channel.chat.join_listen')}
            disabled={!inChannel}
            onClick={() => {
                // 第一期：一起听的歌只能在网易云页面里点，这里只给提示。
                toast.add({
                    type: 'info',
                    title: t('view.channel.chat.listen_on_netease_page')
                });
            }}
        />
    );
}

type ChatLinkCardListProps = {
    cards: readonly ChatLinkCard[];
    density: ChatDensity;
    inChannel: boolean;
    myUserId: string | null;
    className?: string;
};

export function ChatLinkCardList({
    cards,
    density,
    inChannel,
    myUserId,
    className
}: ChatLinkCardListProps) {
    if (!cards.length) {
        return null;
    }
    return (
        <div
            className={cn(
                density === 'slim'
                    ? 'mt-1.5 flex flex-col gap-1.5'
                    : 'mt-2 flex flex-wrap gap-2.5',
                className
            )}
        >
            {cards.map((card) =>
                card.kind === 'bili' ? (
                    <ChatBiliCard
                        key={card.key}
                        card={card}
                        density={density}
                        inChannel={inChannel}
                        myUserId={myUserId}
                    />
                ) : (
                    <ChatNeteaseCard
                        key={card.key}
                        card={card}
                        density={density}
                        inChannel={inChannel}
                    />
                )
            )}
        </div>
    );
}
