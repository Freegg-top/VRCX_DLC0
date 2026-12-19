// 频道页左栏「频道内」（设计稿 a2）：频道头、聊天室 / 一起听 / 放映厅、频道设置。
//
// 三个入口的点击行为：
//   - 聊天室：当前页（选中态），只显示未读数；
//   - 一起听：已经在参加就直接回网易云页，否则向控制器申请参加（成功后控制器自己跳页）；
//   - 放映厅：向控制器申请参加（成功后控制器自己跳到 `/channel/cinema`）。

import {
    BellRingIcon,
    ChevronRightIcon,
    ClapperboardIcon,
    CrownIcon,
    HashIcon,
    HeadphonesIcon,
    LockIcon,
    LogOutIcon,
    MessageSquareIcon,
    MessageSquareTextIcon,
    PencilIcon,
    Trash2Icon,
    UserPlusIcon
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { joinArtistNames } from '@/features/netease-music/neteaseTheme';
import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';
import type {
    ChannelMember,
    ChannelSnapshot,
    ChannelStageKind,
    ChannelVipSongPolicy,
    WatchItem
} from '@/features/party/channel/channelProtocol';
import {
    currentStageItem,
    isChannelHost,
    memberDisplayName,
    membersInStage,
    unreadMessageCount
} from '@/features/party/channel/channelSelectors';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { useChannelChatboxSettings } from '@/features/party/chatbox';
import { cn } from '@/lib/utils';
import { useModalStore } from '@/state/modalStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Input } from '@/ui/shadcn/input';
import { Switch } from '@/ui/shadcn/switch';

import { ChannelAvatar, safeAvatarUrl } from './ChannelAvatar';
import { ChannelSegmentedControl } from './ChannelSegmentedControl';
import {
    CHANNEL_ICON_GRADIENT_CLASS,
    CHANNEL_SETTING_ROW_CLASS,
    CHANNEL_THEME_VARS
} from './channelTheme';
import { runChannelAction } from './controller';
import { InviteFriendsPopover } from './InviteFriendsPopover';
import {
    resolveStageStatus,
    stageStatusDotClass,
    stageStatusTextKey,
    type ChannelStageStatus
} from './stageView';

/** 未读角标最多显示 99+。 */
function unreadLabel(count: number): string {
    return count > 99 ? '99+' : String(count);
}

/** 频道名长度上限（改名用）。 */
const CHANNEL_TITLE_MAX_LENGTH = 40;

/** 快照里没有「VIP 歌曲」这一项（老快照）时，按默认的「自动跳过」处理。 */
function vipSongPolicyOf(channel: ChannelSnapshot): ChannelVipSongPolicy {
    return channel.vipSongPolicy === 'trial' ? 'trial' : 'skip';
}

export function ChannelSidePanel() {
    const { t } = useTranslation();
    const channel = useChannelStore((state) => state.channel);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);

    if (!channel) {
        return null;
    }

    return (
        <aside
            className="flex w-[232px] shrink-0 flex-col border-r border-(--ch-line) bg-(--ch-panel) px-2.5 pt-3.5 pb-3"
            style={CHANNEL_THEME_VARS}
            data-testid="channel-side-panel"
        >
            <ChannelHeader
                channel={channel}
                isHost={isChannelHost(channel, myUserId)}
            />
            <div className="flex flex-col gap-0.5">
                <ChatRoomItem />
                <ListenStageItem channel={channel} />
                <WatchStageItem channel={channel} />
            </div>
            <div className="mx-1 mt-3 mb-2.5 h-px bg-(--ch-line-soft)" />
            <div className="mb-1 px-2 text-[11px] text-(--ch-text-4)">
                {t('view.channel.shell.channel_settings')}
            </div>
            <ChannelSettings
                channel={channel}
                isHost={isChannelHost(channel, myUserId)}
            />
        </aside>
    );
}

function ChannelHeader({
    channel,
    isHost
}: {
    channel: ChannelSnapshot;
    isHost: boolean;
}) {
    const { t } = useTranslation();
    const [editing, setEditing] = useState(false);
    const [draft, setDraft] = useState(channel.title);
    // 回车 / 失焦 / Esc 一次编辑只处理一次：Esc 取消之后紧接着的失焦不能再把草稿提交上去，
    // 回车提交之后的失焦也不能再提交一次。
    const handledRef = useRef(false);

    useEffect(() => {
        if (!editing) {
            setDraft(channel.title);
        }
    }, [channel.title, editing]);

    function commit() {
        if (handledRef.current) {
            return;
        }
        handledRef.current = true;
        setEditing(false);
        const title = draft.trim();
        if (!title || title === channel.title) {
            setDraft(channel.title);
            return;
        }
        void runChannelAction((controller) => controller.renameChannel(title));
    }

    function startEditing() {
        handledRef.current = false;
        setDraft(channel.title);
        setEditing(true);
    }

    return (
        <div className="group/header flex items-center gap-2.5 px-1 pb-3">
            <div
                className={cn(
                    'flex size-9 shrink-0 items-center justify-center rounded-[10px] text-white',
                    CHANNEL_ICON_GRADIENT_CLASS
                )}
            >
                <HashIcon className="size-[18px]" strokeWidth={1.75} />
            </div>
            <div className="min-w-0 flex-1">
                {editing ? (
                    <Input
                        value={draft}
                        autoFocus
                        maxLength={CHANNEL_TITLE_MAX_LENGTH}
                        aria-label={t('view.channel.shell.rename_channel')}
                        data-testid="channel-rename-input"
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                                event.preventDefault();
                                commit();
                            } else if (event.key === 'Escape') {
                                event.preventDefault();
                                handledRef.current = true;
                                setEditing(false);
                                setDraft(channel.title);
                            }
                        }}
                        onBlur={commit}
                        className="h-6 rounded-[6px] px-1.5 text-[14px] font-semibold md:text-[14px]"
                    />
                ) : (
                    <div className="flex min-w-0 items-center gap-1">
                        <span
                            className="truncate text-[14px] leading-[1.3] font-semibold text-(--ch-text)"
                            data-testid="channel-title"
                        >
                            {channel.title}
                        </span>
                        {isHost ? (
                            <button
                                type="button"
                                aria-label={t(
                                    'view.channel.shell.rename_channel'
                                )}
                                title={t('view.channel.shell.rename_channel')}
                                data-testid="channel-rename"
                                onClick={startEditing}
                                className="flex size-5 shrink-0 items-center justify-center rounded-[5px] text-(--ch-text-4) opacity-0 transition-opacity group-hover/header:opacity-100 hover:bg-(--ch-hover) hover:text-(--ch-text) focus-visible:opacity-100"
                            >
                                <PencilIcon className="size-3" />
                            </button>
                        ) : null}
                    </div>
                )}
                <div className="mt-px truncate text-[11px] text-(--ch-text-3)">
                    {t('view.channel.common.online_count', {
                        count: channel.members.length
                    })}
                    {' · '}
                    {t('view.channel.common.host')}{' '}
                    {memberDisplayName(channel, channel.hostUserId)}
                </div>
            </div>
        </div>
    );
}

function ChatRoomItem() {
    const { t } = useTranslation();
    const messages = useChannelStore((state) => state.messages);
    const lastReadSeq = useChannelStore((state) => state.lastReadSeq);
    const unread = unreadMessageCount(messages, lastReadSeq);

    return (
        <div
            className="flex w-full items-start gap-2 rounded-[8px] bg-[#4f8cff]/12 px-2 py-[7px] text-(--ch-text)"
            aria-current="page"
            data-testid="channel-item-chat"
        >
            <MessageSquareIcon
                className="mt-[3px] size-3.5 shrink-0"
                strokeWidth={1.75}
            />
            <div className="flex h-5 min-w-0 flex-1 items-center text-[13px]">
                <span>{t('view.channel.common.chat_room')}</span>
                {unread > 0 ? (
                    <span
                        className="ml-auto inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#ec4141] px-1 text-[11px] leading-none text-white"
                        data-testid="channel-chat-unread"
                    >
                        {unreadLabel(unread)}
                    </span>
                ) : null}
            </div>
        </div>
    );
}

/** 活动入口下面那一行：参加者头像 + 「N 人在听 / 看」+ 同步状态。 */
function StageMeta({
    participants,
    countLabel,
    status
}: {
    participants: ChannelMember[];
    countLabel: string;
    status: ChannelStageStatus;
}) {
    const { t } = useTranslation();
    const textKey = stageStatusTextKey(status);
    return (
        <span className="mt-[5px] flex items-center gap-[5px] text-[11px] text-(--ch-text-3)">
            {participants.length > 0 ? (
                <span className="flex shrink-0 items-center">
                    {participants.slice(0, 3).map((member) => (
                        <ChannelAvatar
                            key={member.userId}
                            userId={member.userId}
                            name={member.displayName}
                            avatarUrl={member.avatarUrl}
                            size={16}
                            className="-ml-1 ring-2 ring-(--ch-panel) first:ml-0"
                        />
                    ))}
                </span>
            ) : null}
            <span>{countLabel}</span>
            {textKey ? (
                <>
                    <span
                        className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            stageStatusDotClass(status)
                        )}
                        aria-hidden="true"
                    />
                    <span>{t(textKey)}</span>
                </>
            ) : null}
        </span>
    );
}

function useStageStatus(channel: ChannelSnapshot, stage: ChannelStageKind) {
    const myStage = useChannelStore((state) => state.myStage);
    const stageSync = useChannelStore((state) => state.stageSync);
    return resolveStageStatus(channel, stage, myStage, stageSync);
}

function ListenStageItem({ channel }: { channel: ChannelSnapshot }) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const myStage = useChannelStore((state) => state.myStage);
    const participants = membersInStage(channel, 'listen');
    const track = currentStageItem(channel.listen) as NeteaseQueueItem | null;
    const status = useStageStatus(channel, 'listen');
    const artist = track
        ? joinArtistNames(track.artists.map((item) => item.name))
        : '';

    return (
        <button
            type="button"
            data-testid="channel-item-listen"
            onClick={() => {
                if (myStage === 'listen') {
                    navigate('/netease-music');
                    return;
                }
                void runChannelAction((controller) =>
                    controller.setStage('listen')
                );
            }}
            className="flex w-full items-start gap-2 rounded-[8px] px-2 py-[7px] text-left text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)"
        >
            <HeadphonesIcon
                className="mt-[3px] size-3.5 shrink-0 text-(--ch-red)"
                strokeWidth={1.75}
            />
            <span className="min-w-0 flex-1">
                <span className="flex h-5 items-center text-[13px]">
                    {t('view.channel.common.listen')}
                    <ChevronRightIcon className="ml-auto size-3 text-(--ch-text-4)" />
                </span>
                <span className="mt-1 block">
                    {track ? (
                        <>
                            <span className="block truncate text-[11px] leading-[1.5] text-(--ch-text-3)">
                                {artist
                                    ? t(
                                          'view.channel.shell.now_playing_artist',
                                          { artist }
                                      )
                                    : t('view.channel.common.now_playing', {
                                          title: track.name
                                      })}
                            </span>
                            <span className="block truncate text-[12px] leading-[1.4] text-(--ch-text-1)">
                                {t('view.channel.shell.title_quoted', {
                                    title: track.name
                                })}
                            </span>
                        </>
                    ) : (
                        <span className="block text-[11px] leading-[1.5] text-(--ch-text-3)">
                            {t('view.channel.common.nothing_playing')}
                        </span>
                    )}
                    <StageMeta
                        participants={participants}
                        countLabel={t('view.channel.common.listening_count', {
                            count: participants.length
                        })}
                        status={status}
                    />
                </span>
            </span>
        </button>
    );
}

function WatchStageItem({ channel }: { channel: ChannelSnapshot }) {
    const { t } = useTranslation();
    const participants = membersInStage(channel, 'watch');
    // 放映厅的清单装的是 `WatchItem`（`StageState.queue` 的类型是两种清单的联合）。
    const item = currentStageItem(channel.watch) as WatchItem | null;
    const status = useStageStatus(channel, 'watch');
    const cover = item ? safeAvatarUrl(item.cover) : null;

    return (
        <button
            type="button"
            data-testid="channel-item-watch"
            onClick={() => {
                void runChannelAction((controller) =>
                    controller.setStage('watch')
                );
            }}
            className="flex w-full items-start gap-2 rounded-[8px] px-2 py-[7px] text-left text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)"
        >
            <ClapperboardIcon
                className="mt-[3px] size-3.5 shrink-0 text-(--ch-pink)"
                strokeWidth={1.75}
            />
            <span className="min-w-0 flex-1">
                <span className="flex h-5 items-center text-[13px]">
                    {t('view.channel.common.cinema')}
                    <ChevronRightIcon className="ml-auto size-3 text-(--ch-text-4)" />
                </span>
                <span className="mt-1 block">
                    {item ? (
                        <span className="flex items-start gap-2">
                            <span className="h-10 w-16 shrink-0 overflow-hidden rounded-[5px] bg-[linear-gradient(135deg,#fb7299,#7c3aed)]">
                                {cover ? (
                                    <img
                                        src={cover}
                                        alt=""
                                        loading="lazy"
                                        className="size-full object-cover"
                                    />
                                ) : null}
                            </span>
                            <span className="line-clamp-2 text-[12px] leading-[1.4] text-(--ch-text-1)">
                                {t('view.channel.shell.title_quoted', {
                                    title: item.title
                                })}
                            </span>
                        </span>
                    ) : (
                        <span className="block text-[11px] leading-[1.5] text-(--ch-text-3)">
                            {t('view.channel.common.nothing_playing')}
                        </span>
                    )}
                    <StageMeta
                        participants={participants}
                        countLabel={t('view.channel.common.watching_count', {
                            count: participants.length
                        })}
                        status={status}
                    />
                </span>
            </span>
        </button>
    );
}

function ChannelSettings({
    channel,
    isHost
}: {
    channel: ChannelSnapshot;
    isHost: boolean;
}) {
    const { t } = useTranslation();
    const confirm = useModalStore((state) => state.confirm);
    const [vipPolicyPending, setVipPolicyPending] = useState(false);
    // 按钮禁用要等下一次渲染才生效，同步的重复点击用 ref 挡住。
    const vipPolicyPendingRef = useRef(false);
    const chatboxSupported = useChannelChatboxSettings(
        (state) => state.supported
    );
    const chatboxStatusLinked = useChannelChatboxSettings(
        (state) => state.statusLinked
    );
    const chatboxNotifyEnabled = useChannelChatboxSettings(
        (state) => state.notifyEnabled
    );
    const chatboxBusy = useChannelChatboxSettings((state) => state.busy);
    const chatboxError = useChannelChatboxSettings((state) => state.error);
    const initChatbox = useChannelChatboxSettings((state) => state.init);
    const setChatboxStatusLinked = useChannelChatboxSettings(
        (state) => state.setStatusLinked
    );
    const setChatboxNotifyEnabled = useChannelChatboxSettings(
        (state) => state.setNotifyEnabled
    );

    // 进入频道后读一次聊天框配置，确认当前版本支持「频道状态」显示项
    useEffect(() => {
        void initChatbox();
    }, [initChatbox]);

    async function dissolve() {
        const result = await confirm({
            title: t('view.channel.shell.dissolve_confirm_title'),
            description: t('view.channel.shell.dissolve_confirm_description'),
            confirmText: t('view.channel.shell.dissolve_confirm_action'),
            destructive: true
        });
        if (!result.ok) {
            return;
        }
        void runChannelAction((controller) => controller.dissolveChannel());
    }

    // 选中项以快照为准：请求发出去之后要等服务端把新的快照带回来才变，
    // 这期间两段都禁用（失败就保持原样，原因由控制器写进 `store.error` 统一提示）。
    async function changeVipSongPolicy(policy: ChannelVipSongPolicy) {
        if (vipPolicyPendingRef.current) {
            return;
        }
        vipPolicyPendingRef.current = true;
        setVipPolicyPending(true);
        try {
            await runChannelAction((controller) =>
                controller.setVipSongPolicy(policy)
            );
        } finally {
            vipPolicyPendingRef.current = false;
            setVipPolicyPending(false);
        }
    }

    return (
        <div className="flex flex-col">
            <InviteFriendsPopover
                align="start"
                trigger={
                    <button
                        type="button"
                        className={CHANNEL_SETTING_ROW_CLASS}
                        data-testid="channel-settings-invite"
                    >
                        <UserPlusIcon className="size-3.5 shrink-0" />
                        {t('view.channel.common.invite_friends')}
                    </button>
                }
            />
            {isHost ? (
                <div
                    className="flex h-8 w-full items-center gap-2 px-2 text-[13px] text-(--ch-text-1)"
                    data-testid="channel-settings-host-only"
                >
                    <LockIcon className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                        {t('view.channel.shell.host_only_controls')}
                    </span>
                    <Switch
                        className="ml-auto"
                        checked={channel.hostOnlyControls}
                        aria-label={t('view.channel.shell.host_only_controls')}
                        data-testid="channel-host-only-switch"
                        onCheckedChange={(checked: boolean) => {
                            void runChannelAction((controller) =>
                                controller.setHostOnlyControls(checked)
                            );
                        }}
                    />
                </div>
            ) : null}
            {/* VIP 专属歌曲的处理方式（只有房主能改）：文字一行 + 分段控件一行。 */}
            {isHost ? (
                <div
                    className="flex flex-col"
                    title={t('view.channel.shell.vip_policy_description')}
                    data-testid="channel-settings-vip-song"
                >
                    <div className="flex h-8 w-full items-center gap-2 px-2 text-[13px] text-(--ch-text-1)">
                        <CrownIcon
                            className="size-3.5 shrink-0"
                            strokeWidth={1.75}
                        />
                        <span className="min-w-0 flex-1 truncate">
                            {t('view.channel.shell.vip_policy_label')}
                        </span>
                    </div>
                    <ChannelSegmentedControl
                        className="mx-2"
                        value={vipSongPolicyOf(channel)}
                        options={[
                            {
                                value: 'skip',
                                label: t('view.channel.shell.vip_policy_skip')
                            },
                            {
                                value: 'trial',
                                label: t('view.channel.shell.vip_policy_trial')
                            }
                        ]}
                        disabled={vipPolicyPending}
                        ariaLabel={t('view.channel.shell.vip_policy_label')}
                        testIdPrefix="channel-vip-policy"
                        onChange={(policy) => {
                            void changeVipSongPolicy(policy);
                        }}
                    />
                </div>
            ) : null}
            {/* 聊天框联动的两个开关（状态行 + 互动提醒），逻辑在 party/chatbox 里。 */}
            <label
                className={cn(
                    'flex h-8 w-full items-center gap-2 px-2 text-[13px] text-(--ch-text-1)',
                    chatboxSupported && !chatboxBusy
                        ? 'cursor-pointer'
                        : 'opacity-60'
                )}
                title={t('view.channel.chatbox.status_description')}
                data-testid="channel-settings-chatbox"
            >
                <MessageSquareTextIcon className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                    {t('view.channel.shell.sync_to_chatbox')}
                </span>
                <Switch
                    className="ml-auto"
                    checked={chatboxStatusLinked}
                    disabled={!chatboxSupported || chatboxBusy}
                    aria-label={t('view.channel.shell.sync_to_chatbox')}
                    data-testid="channel-chatbox-status-switch"
                    onCheckedChange={(checked: boolean) => {
                        void setChatboxStatusLinked(checked);
                    }}
                />
            </label>
            {chatboxError ? (
                <p
                    className="px-2 text-xs text-(--ch-danger)"
                    data-testid="channel-chatbox-error"
                >
                    {t(chatboxError)}
                </p>
            ) : null}
            <label
                className={cn(
                    'flex h-8 w-full items-center gap-2 px-2 text-[13px] text-(--ch-text-1)',
                    chatboxBusy ? 'opacity-60' : 'cursor-pointer'
                )}
                title={t('view.channel.chatbox.notify_description')}
                data-testid="channel-settings-chatbox-notify"
            >
                <BellRingIcon className="size-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                    {t('view.channel.chatbox.notify_switch')}
                </span>
                <Switch
                    className="ml-auto"
                    checked={chatboxNotifyEnabled}
                    disabled={chatboxBusy}
                    aria-label={t('view.channel.chatbox.notify_switch')}
                    data-testid="channel-chatbox-notify-switch"
                    onCheckedChange={(checked: boolean) => {
                        void setChatboxNotifyEnabled(checked);
                    }}
                />
            </label>
            <button
                type="button"
                className={cn(
                    CHANNEL_SETTING_ROW_CLASS,
                    'text-(--ch-danger) hover:text-(--ch-danger)'
                )}
                data-testid="channel-settings-leave"
                onClick={() => {
                    void runChannelAction((controller) =>
                        controller.leaveChannel()
                    );
                }}
            >
                <LogOutIcon className="size-3.5 shrink-0" />
                {t('view.channel.common.leave_channel')}
            </button>
            {isHost ? (
                <button
                    type="button"
                    className={cn(
                        CHANNEL_SETTING_ROW_CLASS,
                        'text-(--ch-danger) hover:text-(--ch-danger)'
                    )}
                    data-testid="channel-settings-dissolve"
                    onClick={() => {
                        void dissolve();
                    }}
                >
                    <Trash2Icon className="size-3.5 shrink-0" />
                    {t('view.channel.shell.dissolve_channel')}
                </button>
            ) : null}
        </div>
    );
}
