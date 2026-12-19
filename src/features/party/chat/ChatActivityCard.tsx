// 活动卡片：某人在放映厅播放了某个视频（服务端在换片时生成）。
//
// 完整版：大缩略图 + 一句话 + 「去观看」。
// 精简版（放映厅右侧 300px 宽的栏）：24px 小缩略图 + 最多两行的一句话（标题超长省略）+ 小按钮。

import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { cn } from '@/lib/utils';

import {
    CHAT_CARD_CLASS_NAME,
    CHAT_PINK_BUTTON_CLASS_NAME
} from './chatStyles';
import type { ChatDensity } from './chatUtils';

type ChatActivityCardProps = {
    item: WatchItem | null;
    actorName: string;
    density: ChatDensity;
    onWatch: () => void;
};

export function ChatActivityCard({
    item,
    actorName,
    density,
    onWatch
}: ChatActivityCardProps) {
    const { t } = useTranslation();
    const [coverFailed, setCoverFailed] = useState(false);
    const title = item?.title || t('view.channel.chat.activity_unknown_title');
    const cover = item?.cover && !coverFailed ? item.cover : '';

    if (density === 'slim') {
        return (
            <div
                data-testid="chat-activity-card"
                data-density="slim"
                className={`flex w-full items-center gap-2 py-1.5 pr-1.5 pl-2 ${CHAT_CARD_CLASS_NAME}`}
            >
                <div className="h-4 w-6 shrink-0 overflow-hidden rounded-[3px] bg-gradient-to-br from-[#fb7299] to-[#7c3aed]">
                    {cover ? (
                        <img
                            src={cover}
                            alt=""
                            onError={() => setCoverFailed(true)}
                            className="size-full object-cover"
                        />
                    ) : null}
                </div>
                <div className="text-content-secondary line-clamp-2 min-w-0 flex-1 text-[11.5px] leading-[1.35]">
                    <span className="text-foreground font-medium">
                        {actorName}
                    </span>{' '}
                    {t('view.channel.chat.activity_played', { title })}
                </div>
                <button
                    type="button"
                    onClick={onWatch}
                    className={cn(
                        CHAT_PINK_BUTTON_CLASS_NAME,
                        'h-5 px-1.5 text-[11px]'
                    )}
                >
                    {t('view.channel.chat.go_watch')}
                </button>
            </div>
        );
    }

    return (
        <div
            data-testid="chat-activity-card"
            data-density="full"
            className={`inline-flex max-w-[560px] items-center gap-2.5 py-[7px] pr-2.5 pl-2 ${CHAT_CARD_CLASS_NAME}`}
        >
            <div className="h-7 w-11 shrink-0 overflow-hidden rounded-[4px] bg-gradient-to-br from-[#fb7299] to-[#7c3aed]">
                {cover ? (
                    <img
                        src={cover}
                        alt=""
                        onError={() => setCoverFailed(true)}
                        className="size-full object-cover"
                    />
                ) : null}
            </div>
            <div className="text-content-secondary min-w-0 text-[12.5px] leading-[1.5]">
                <span className="text-foreground font-medium">{actorName}</span>{' '}
                {t('view.channel.chat.activity_played', { title })}
            </div>
            <button
                type="button"
                onClick={onWatch}
                className={CHAT_PINK_BUTTON_CLASS_NAME}
            >
                {t('view.channel.chat.go_watch')}
            </button>
        </div>
    );
}
