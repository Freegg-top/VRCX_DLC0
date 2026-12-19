// 群组频道里的卡片消息：公告 / 开房 / 活动。
//
// 开房卡片带「加入」按钮，走应用现有的进房能力（`instanceActionService`），
// 与实例操作条、启动服务用的是同一套。

import {
    CalendarIcon,
    Gamepad2Icon,
    MegaphoneIcon,
    UsersIcon
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { CHAT_CARD_CLASS_NAME } from '@/features/party/chat/chatStyles';
import { formatChatDivider } from '@/features/party/chat/chatUtils';
import { cn } from '@/lib/utils';
import { joinInstanceWithFallback } from '@/services/instanceActionService';
import { toast } from '@/services/toastService';
import { Spinner } from '@/ui/shadcn/spinner';

import type { GroupCard } from './core';

function CardHead({
    icon,
    label,
    tone = 'default'
}: {
    icon: typeof MegaphoneIcon;
    label: string;
    tone?: 'default' | 'announcement';
}) {
    const Icon = icon;
    return (
        <div
            className={cn(
                'flex items-center gap-1.5 text-[11px]',
                tone === 'announcement'
                    ? 'text-[#f59e0b]'
                    : 'text-content-tertiary'
            )}
        >
            <Icon className="size-3.5 shrink-0" />
            <span className="truncate">{label}</span>
        </div>
    );
}

function InstanceCard({ card }: { card: GroupCard }) {
    const { t } = useTranslation();
    const [joining, setJoining] = useState(false);
    const worldLabel = card.worldName || card.title;

    async function join() {
        if (!card.location || joining) {
            return;
        }
        setJoining(true);
        try {
            const outcome = await joinInstanceWithFallback(card.location, '');
            if (outcome.status === 'failed') {
                toast.add({
                    type: 'error',
                    title: t('view.channel_group.card.join_failed')
                });
            }
        } catch {
            toast.add({
                type: 'error',
                title: t('view.channel_group.card.join_failed')
            });
        } finally {
            setJoining(false);
        }
    }

    return (
        <div
            className={cn(CHAT_CARD_CLASS_NAME, 'w-[320px] max-w-full p-3')}
            data-testid="group-card-instance"
        >
            <CardHead
                icon={Gamepad2Icon}
                label={t('view.channel_group.card.instance')}
            />
            <div className="mt-1 flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    <div className="text-foreground truncate text-[13px] font-medium">
                        {worldLabel}
                    </div>
                    {card.text ? (
                        <p className="text-content-secondary mt-0.5 line-clamp-3 text-[12px] leading-[1.55] break-words whitespace-pre-wrap">
                            {card.text}
                        </p>
                    ) : null}
                </div>
                {card.location ? (
                    <button
                        type="button"
                        data-testid="group-card-instance-join"
                        disabled={joining}
                        onClick={() => {
                            void join();
                        }}
                        className="inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] bg-[#4f8cff] px-3 text-[12px] font-medium text-white transition-opacity disabled:opacity-50"
                    >
                        {joining ? (
                            <Spinner className="size-3" />
                        ) : (
                            <UsersIcon className="size-3" />
                        )}
                        {t('view.channel_group.card.join')}
                    </button>
                ) : null}
            </div>
        </div>
    );
}

export function GroupChannelCard({
    card,
    nowMs,
    language
}: {
    card: GroupCard;
    nowMs: number;
    language: string;
}) {
    const { t } = useTranslation();

    if (card.type === 'instance') {
        return <InstanceCard card={card} />;
    }

    if (card.type === 'announcement') {
        return (
            <div
                className="w-[320px] max-w-full rounded-[9px] border border-[#f59e0b]/35 bg-[#f59e0b]/[.08] p-3"
                data-testid="group-card-announcement"
            >
                <CardHead
                    icon={MegaphoneIcon}
                    label={t('view.channel_group.card.announcement')}
                    tone="announcement"
                />
                <div className="text-foreground mt-1 text-[13px] font-medium break-words">
                    {card.title}
                </div>
                {card.text ? (
                    <p className="text-content-secondary mt-0.5 text-[12px] leading-[1.55] break-words whitespace-pre-wrap">
                        {card.text}
                    </p>
                ) : null}
            </div>
        );
    }

    return (
        <div
            className={cn(CHAT_CARD_CLASS_NAME, 'w-[320px] max-w-full p-3')}
            data-testid="group-card-event"
        >
            <CardHead
                icon={CalendarIcon}
                label={t('view.channel_group.card.event')}
            />
            <div className="text-foreground mt-1 text-[13px] font-medium break-words">
                {card.title}
            </div>
            {card.text ? (
                <p className="text-content-secondary mt-0.5 text-[12px] leading-[1.55] break-words whitespace-pre-wrap">
                    {card.text}
                </p>
            ) : null}
            {card.atMs > 0 ? (
                <div className="text-content-tertiary mt-1.5 text-[11px]">
                    {formatChatDivider(card.atMs, nowMs, language, {
                        today: t('view.channel.chat.today'),
                        yesterday: t('view.channel.chat.yesterday')
                    })}
                </div>
            ) : null}
        </div>
    );
}
