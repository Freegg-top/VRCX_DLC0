// 面板的「房间」视图：成员、同步状态、聊天、快捷表情、邀请更多好友、离开房间。

import {
    CrownIcon,
    HandIcon,
    HeartIcon,
    ListMusicIcon,
    LogOutIcon,
    PartyPopperIcon,
    SendIcon,
    SmileIcon,
    ThumbsUpIcon,
    UserIcon,
    UserPlusIcon,
    type LucideIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useNeteasePlayer } from '@/features/netease-music/player';
import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Avatar, AvatarFallback, AvatarImage } from '@/ui/shadcn/avatar';
import { Button } from '@/ui/shadcn/button';
import { Input } from '@/ui/shadcn/input';

import { safePartyAvatarUrl } from './partyAvatar';
import { partySyncStatusKey } from './PartyEntryButton';
import { PartyOnlineFriends } from './PartyOnlineFriends';
import { partyController } from './partyService';
import { usePartyStore } from './partyStore';
import { PARTY_REACTION_KINDS, type PartyReactionKind } from './partyTypes';

const REACTION_ICONS: Record<PartyReactionKind, LucideIcon> = {
    smile: SmileIcon,
    thumb: ThumbsUpIcon,
    heart: HeartIcon,
    hand: HandIcon,
    party: PartyPopperIcon
};

const REACTION_LABEL_KEYS: Record<PartyReactionKind, string> = {
    smile: 'view.party.reaction_smile',
    thumb: 'view.party.reaction_thumb',
    heart: 'view.party.reaction_heart',
    hand: 'view.party.reaction_hand',
    party: 'view.party.reaction_party'
};

const SYNC_STATUS_DOT = {
    synced: 'bg-emerald-500',
    syncing: 'bg-amber-500 animate-pulse',
    reconnecting: 'bg-destructive animate-pulse'
} as const;

export function PartyRoomView() {
    const { t } = useTranslation();
    const room = usePartyStore((state) => state.room);
    const chat = usePartyStore((state) => state.chat);
    const syncStatus = usePartyStore((state) => state.syncStatus);
    const busy = usePartyStore((state) => state.busy);
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    // 对方分享的歌在自己账号上取不到播放地址时，播放器会写一段原因（如实显示）
    const playerError = useNeteasePlayer((state) => state.error);
    const [draft, setDraft] = useState('');
    const [inviteOpen, setInviteOpen] = useState(false);
    const chatRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const node = chatRef.current;
        if (node) {
            node.scrollTop = node.scrollHeight;
        }
    }, [chat]);

    if (!room) {
        return null;
    }

    const isHost = room.host_user_id === currentUserId;

    return (
        <div className="flex min-w-0 flex-col gap-4">
            <div
                className="flex items-center gap-2 text-xs"
                role="status"
                data-testid="party-sync-status"
                data-status={syncStatus}
            >
                <span
                    className={cn(
                        'size-2 rounded-full',
                        SYNC_STATUS_DOT[syncStatus]
                    )}
                    aria-hidden="true"
                />
                <span>{t(partySyncStatusKey(syncStatus))}</span>
            </div>

            <section className="flex min-w-0 flex-col gap-2">
                <h3 className="text-sm font-medium">
                    {t('view.party.members_title')}
                </h3>
                <ul
                    className="flex flex-wrap gap-1.5"
                    data-testid="party-room-members"
                >
                    {room.members.map((member) => (
                        <li
                            key={member.user_id}
                            className="flex max-w-full items-center gap-1.5 rounded-full border px-2 py-1"
                            data-testid={`party-member-${member.user_id}`}
                        >
                            <Avatar size="sm">
                                {safePartyAvatarUrl(member.avatar_url) ? (
                                    <AvatarImage
                                        src={
                                            safePartyAvatarUrl(
                                                member.avatar_url
                                            ) as string
                                        }
                                        alt=""
                                        loading="lazy"
                                    />
                                ) : null}
                                <AvatarFallback>
                                    <UserIcon
                                        aria-hidden="true"
                                        className="size-3"
                                    />
                                </AvatarFallback>
                            </Avatar>
                            <span className="max-w-28 truncate text-xs">
                                {member.display_name || member.user_id}
                            </span>
                            {member.user_id === room.host_user_id ? (
                                <CrownIcon
                                    className="size-3.5 shrink-0 text-amber-500"
                                    aria-label={t('view.party.host_badge')}
                                />
                            ) : null}
                        </li>
                    ))}
                </ul>
            </section>

            {room.kind === 'listen' && playerError ? (
                <p
                    className="text-destructive text-xs"
                    data-testid="party-player-error"
                >
                    {playerError}
                </p>
            ) : null}

            <section className="flex min-w-0 flex-col gap-2">
                <h3 className="text-sm font-medium">
                    {t('view.party.chat_title')}
                </h3>
                <div
                    ref={chatRef}
                    role="log"
                    aria-live="polite"
                    aria-relevant="additions"
                    className="flex max-h-48 min-h-24 min-w-0 flex-col gap-1.5 overflow-y-auto rounded-lg border p-2"
                    data-testid="party-chat-list"
                >
                    {chat.length === 0 ? (
                        <p className="text-muted-foreground text-xs">
                            {t('view.party.chat_empty')}
                        </p>
                    ) : (
                        chat.map((entry) => (
                            <div
                                key={entry.id}
                                className={cn(
                                    'flex min-w-0 flex-col text-xs',
                                    entry.self && 'items-end'
                                )}
                                data-testid="party-chat-line"
                                data-kind={entry.kind}
                                data-status={entry.status}
                            >
                                {entry.self && entry.status === 'failed' ? (
                                    <span className="flex items-center gap-1">
                                        <span className="text-destructive">
                                            {t('view.party.chat_failed')}
                                        </span>
                                        <Button
                                            type="button"
                                            variant="link"
                                            size="xs"
                                            className="h-auto p-0 text-xs"
                                            data-testid={`party-chat-retry-${entry.id}`}
                                            onClick={() => {
                                                partyController.retryChat(
                                                    entry.id
                                                );
                                            }}
                                        >
                                            {t('view.party.chat_retry')}
                                        </Button>
                                    </span>
                                ) : null}
                                {entry.kind === 'reaction' && entry.reaction ? (
                                    <span className="text-muted-foreground">
                                        {t('view.party.reaction_line', {
                                            name: entry.displayName,
                                            reaction: t(
                                                REACTION_LABEL_KEYS[
                                                    entry.reaction
                                                ]
                                            )
                                        })}
                                    </span>
                                ) : (
                                    <>
                                        <span className="text-muted-foreground">
                                            {entry.displayName}
                                        </span>
                                        <span className="break-words">
                                            {entry.text}
                                        </span>
                                    </>
                                )}
                            </div>
                        ))
                    )}
                </div>

                <form
                    className="flex items-center gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        partyController.sendChat(draft);
                        setDraft('');
                    }}
                >
                    <Input
                        value={draft}
                        maxLength={500}
                        placeholder={t('view.party.chat_placeholder')}
                        aria-label={t('view.party.chat_placeholder')}
                        data-testid="party-chat-input"
                        onChange={(event) => setDraft(event.target.value)}
                    />
                    <Button
                        type="submit"
                        size="sm"
                        data-testid="party-chat-send"
                        disabled={!draft.trim()}
                    >
                        <SendIcon data-icon="inline-start" />
                        {t('view.party.chat_send')}
                    </Button>
                </form>

                <div className="flex items-center gap-1">
                    {PARTY_REACTION_KINDS.map((kind) => {
                        const Icon = REACTION_ICONS[kind];
                        const label = t(REACTION_LABEL_KEYS[kind]);
                        return (
                            <Button
                                key={kind}
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                aria-label={label}
                                title={label}
                                data-testid={`party-reaction-${kind}`}
                                onClick={() => {
                                    partyController.sendReaction(kind);
                                }}
                            >
                                <Icon className="size-4" />
                            </Button>
                        );
                    })}
                </div>
            </section>

            <div className="flex flex-wrap items-center gap-2">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-expanded={inviteOpen}
                    data-testid="party-invite-more"
                    onClick={() => setInviteOpen((open) => !open)}
                >
                    <UserPlusIcon data-icon="inline-start" />
                    {t(
                        inviteOpen
                            ? 'view.party.invite_more_close'
                            : 'view.party.invite_more'
                    )}
                </Button>
                {isHost ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="party-sync-queue"
                        onClick={() => {
                            partyController.pushQueueToRoom();
                        }}
                    >
                        <ListMusicIcon data-icon="inline-start" />
                        {t('view.party.sync_queue')}
                    </Button>
                ) : null}
                <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    data-testid="party-leave"
                    disabled={busy === 'leaving'}
                    onClick={() => {
                        void partyController.leaveRoom();
                    }}
                >
                    <LogOutIcon data-icon="inline-start" />
                    {t(
                        busy === 'leaving'
                            ? 'view.party.leaving'
                            : 'view.party.leave'
                    )}
                </Button>
            </div>

            {inviteOpen ? <PartyOnlineFriends /> : null}
        </div>
    );
}
