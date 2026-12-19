// 群组频道页左栏「频道内」：和普通频道的左栏一样 —— 频道头、聊天室 / 一起听 / 放映厅
// 三个入口、频道设置。
//
// 三个入口的点击行为：
//   - 聊天室：当前页（选中态），只显示未读数；
//   - 一起听：已经在参加就直接回网易云页，否则向控制器申请参加，成功后跳到网易云页；
//   - 放映厅：跳到这个群的放映厅页（路由 `/channel/group/:groupId/cinema`）。
//
// 活动状态（`active.listen` / `active.watch` / `me.stage`）统一走 `groupStageView.ts`：
// 字段还没到位时按「没有活动」处理，不会崩。

import {
    ChevronRightIcon,
    ClapperboardIcon,
    CrownIcon,
    DownloadIcon,
    HeadphonesIcon,
    LockIcon,
    MessageSquareIcon,
    MicOffIcon,
    PencilIcon,
    SettingsIcon,
    UserPlusIcon,
    UsersIcon
} from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { FadeInImage } from '@/components/media/FadeInImage';
import { joinArtistNames } from '@/features/netease-music/neteaseTheme';
import type { NeteaseQueueItem } from '@/features/netease-music/player/playerTypes';
import type { WatchItem } from '@/features/party/channel/channelProtocol';
import { currentStageItem } from '@/features/party/channel/channelSelectors';
import {
    ChannelAvatar,
    safeAvatarUrl
} from '@/features/party/shell/ChannelAvatar';
import { ChannelSegmentedControl } from '@/features/party/shell/ChannelSegmentedControl';
import {
    CHANNEL_ICON_GRADIENT_CLASS,
    CHANNEL_SETTING_ROW_CLASS,
    CHANNEL_THEME_VARS
} from '@/features/party/shell/channelTheme';
import {
    stageStatusDotClass,
    stageStatusTextKey,
    type ChannelStageStatus
} from '@/features/party/shell/stageView';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { cn } from '@/lib/utils';
import { convertFileUrlToImageUrl } from '@/services/entityMediaService';
import { useModalStore } from '@/state/modalStore';
import { Switch } from '@/ui/shadcn/switch';

import type { GroupChannelRole } from './core';
import { runGroupChannelActionDetailed } from './core';
import { toastGroupChannelError } from './groupChannelFeedback';
import { GroupChannelInviteFriendsPopover } from './GroupChannelInviteFriendsPopover';
import {
    groupChannelMutedUntilText,
    isGroupChannelModerator,
    type GroupChannelActiveView
} from './groupChannelUiUtils';
import { joinGroupListen, openGroupCinema } from './groupStageActions';
import {
    groupStageParticipants,
    readGroupStageView,
    type GroupStageMember,
    type GroupStageView
} from './groupStageView';

/** 未读角标最多显示 99+。 */
function unreadLabel(count: number): string {
    return count > 99 ? '99+' : String(count);
}

/** 快照里没有「VIP 歌曲」这一项（老快照）时，按默认的「自动跳过」处理。 */
function vipSongPolicyOf(channel: {
    vipSongPolicy?: string;
}): 'skip' | 'trial' {
    return channel.vipSongPolicy === 'trial' ? 'trial' : 'skip';
}

/**
 * 活动入口上的同步状态（规则与普通频道一致）：
 *   - 我正在参加：看本机有没有跟上（`stageSync`）；
 *   - 我没参加：看参加的人是不是都跟上了（服务端给的 `synced`）。
 */
function stageStatusOf(
    view: GroupStageView | null,
    stage: 'listen' | 'watch',
    participants: readonly GroupStageMember[]
): ChannelStageStatus {
    if (!view) {
        return 'idle';
    }
    if (view.myStage === stage) {
        return stage === 'listen'
            ? view.listenSyncStatus
            : view.watchSyncStatus;
    }
    if (!participants.length) {
        return 'idle';
    }
    return participants.every((member) => member.synced !== false)
        ? 'synced'
        : 'syncing';
}

export function GroupChannelSidePanel({
    active,
    onOpenSettings,
    onOpenBackup
}: {
    active: GroupChannelActiveView;
    /** 打开「频道设置」对话框（改频道名）。 */
    onOpenSettings: () => void;
    /** 打开「备份聊天记录」对话框。 */
    onOpenBackup: () => void;
}) {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const confirm = useModalStore((state) => state.confirm);
    const myRole = active.snapshot.me.role;
    const isOwner = myRole === 'owner';
    const stageView = useMemo(() => readGroupStageView(active), [active]);

    // 参加一起听会把我本机的播放列表同步给频道里的所有人：先二次确认再申请。
    const enterListen = useCallback(async () => {
        if (stageView?.myStage === 'listen') {
            navigate('/netease-music');
            return;
        }
        const confirmed = await confirm({
            title: t('view.channel.netease.join_listen_confirm_title'),
            description: t(
                'view.channel.netease.join_listen_confirm_description',
                { count: active.present.length }
            ),
            confirmText: t('view.channel.netease.join_listen_confirm_action'),
            cancelText: t('dialog.alertdialog.cancel')
        });
        if (!confirmed.ok) {
            return;
        }
        void joinGroupListen(active.groupId, navigate);
    }, [
        active.groupId,
        active.present.length,
        confirm,
        navigate,
        stageView?.myStage,
        t
    ]);

    const enterCinema = useCallback(() => {
        openGroupCinema(active.groupId, navigate);
    }, [active.groupId, navigate]);

    return (
        <aside
            className="flex w-[232px] shrink-0 flex-col border-r border-(--ch-line) bg-(--ch-panel) px-2.5 pt-3.5 pb-3"
            style={CHANNEL_THEME_VARS}
            data-testid="group-channel-side-panel"
        >
            <GroupHeader
                active={active}
                isOwner={isOwner}
                onOpenSettings={onOpenSettings}
            />
            <div className="flex flex-col gap-0.5">
                <ChatRoomItem unread={active.unread} />
                <ListenStageItem view={stageView} onEnter={enterListen} />
                <WatchStageItem view={stageView} onEnter={enterCinema} />
            </div>
            <div className="mx-1 mt-3 mb-2.5 h-px bg-(--ch-line-soft)" />
            <div className="mb-1 px-2 text-[11px] text-(--ch-text-4)">
                {t('view.channel.shell.channel_settings')}
            </div>
            <GroupSettings
                active={active}
                myRole={myRole}
                isOwner={isOwner}
                onOpenSettings={onOpenSettings}
                onOpenBackup={onOpenBackup}
            />
        </aside>
    );
}

function GroupHeader({
    active,
    isOwner,
    onOpenSettings
}: {
    active: GroupChannelActiveView;
    isOwner: boolean;
    onOpenSettings: () => void;
}) {
    const { t } = useTranslation();
    const channel = active.snapshot.channel;
    const title = channel.title || channel.groupName;
    const iconUrl = channel.groupIconUrl
        ? convertFileUrlToImageUrl(channel.groupIconUrl, 128)
        : null;
    const owner = active.present.find(
        (member) => member.userId === channel.createdByUserId
    );
    const ownerName = owner?.displayName || channel.createdByUserId;

    return (
        <div className="group/header flex items-center gap-2.5 px-1 pb-3">
            <div
                className={cn(
                    'flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px] text-white',
                    !iconUrl && CHANNEL_ICON_GRADIENT_CLASS
                )}
            >
                {iconUrl ? (
                    <FadeInImage
                        src={iconUrl}
                        alt=""
                        className="size-full object-cover"
                        fallback={<UsersIcon className="size-[18px]" />}
                    />
                ) : (
                    <UsersIcon className="size-[18px]" strokeWidth={1.75} />
                )}
            </div>
            <div className="min-w-0 flex-1">
                <div className="flex min-w-0 items-center gap-1">
                    <span
                        className="truncate text-[14px] leading-[1.3] font-semibold text-(--ch-text)"
                        data-testid="group-channel-title"
                    >
                        {title}
                    </span>
                    {isOwner ? (
                        <button
                            type="button"
                            aria-label={t('view.channel_group.settings_menu')}
                            title={t('view.channel_group.settings_menu')}
                            data-testid="group-channel-rename"
                            onClick={onOpenSettings}
                            className="flex size-5 shrink-0 items-center justify-center rounded-[5px] text-(--ch-text-4) opacity-0 transition-opacity group-hover/header:opacity-100 hover:bg-(--ch-hover) hover:text-(--ch-text) focus-visible:opacity-100"
                        >
                            <PencilIcon className="size-3" />
                        </button>
                    ) : null}
                </div>
                <div className="mt-px truncate text-[11px] text-(--ch-text-3)">
                    {t('view.channel.common.online_count', {
                        count: active.present.length
                    })}
                    {' · '}
                    {t('view.channel_group.message.role_owner')} {ownerName}
                </div>
            </div>
        </div>
    );
}

function ChatRoomItem({ unread }: { unread: number }) {
    const { t } = useTranslation();
    return (
        <div
            className="flex w-full items-start gap-2 rounded-[8px] bg-[#4f8cff]/12 px-2 py-[7px] text-(--ch-text)"
            aria-current="page"
            data-testid="group-item-chat"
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
                        data-testid="group-chat-unread"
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
    participants: readonly GroupStageMember[];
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

function ListenStageItem({
    view,
    onEnter
}: {
    view: GroupStageView | null;
    onEnter: () => void;
}) {
    const { t } = useTranslation();
    const participants = useMemo(
        () => (view ? groupStageParticipants(view, 'listen') : []),
        [view]
    );
    const track = currentStageItem(view?.listen) as NeteaseQueueItem | null;
    const status = stageStatusOf(view, 'listen', participants);
    const artist = track
        ? joinArtistNames(track.artists.map((item) => item.name))
        : '';

    return (
        <button
            type="button"
            data-testid="group-item-listen"
            onClick={onEnter}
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

function WatchStageItem({
    view,
    onEnter
}: {
    view: GroupStageView | null;
    onEnter: () => void;
}) {
    const { t } = useTranslation();
    const participants = useMemo(
        () => (view ? groupStageParticipants(view, 'watch') : []),
        [view]
    );
    // 放映厅的清单装的是 `WatchItem`（`StageState.queue` 的类型是两种清单的联合）。
    const item = currentStageItem(view?.watch) as WatchItem | null;
    const status = stageStatusOf(view, 'watch', participants);
    const cover = item ? safeAvatarUrl(item.cover) : null;

    return (
        <button
            type="button"
            data-testid="group-item-watch"
            onClick={onEnter}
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

function GroupSettings({
    active,
    myRole,
    isOwner,
    onOpenSettings,
    onOpenBackup
}: {
    active: GroupChannelActiveView;
    myRole: GroupChannelRole | null;
    isOwner: boolean;
    onOpenSettings: () => void;
    onOpenBackup: () => void;
}) {
    const { t, i18n } = useTranslation();
    const language = i18n?.language ?? 'en';
    const nowMs = useMinuteNowMs();
    const [pending, setPending] = useState(false);
    // 按钮禁用要等下一次渲染才生效，同步的重复点击用 ref 挡住。
    const pendingRef = useRef(false);

    const channel = active.snapshot.channel;
    const mutedUntilMs = active.snapshot.me.mutedUntilMs;
    const amMuted = typeof mutedUntilMs === 'number' && mutedUntilMs > nowMs;
    const canBackup = isGroupChannelModerator(myRole);
    // 已经在频道里的人不用再邀请（引用稳住，浮层里的列表才不会每次都重算）。
    const presentUserIds = useMemo(
        () => active.present.map((member) => member.userId),
        [active.present]
    );

    /** 改频道设置（仅群主）：选中项以快照为准，等新的快照回来才变；失败弹提示。 */
    const updateChannel = useCallback(
        async (input: {
            hostOnlyControls?: boolean;
            vipSongPolicy?: 'skip' | 'trial';
        }) => {
            if (pendingRef.current) {
                return;
            }
            pendingRef.current = true;
            setPending(true);
            const outcome = await runGroupChannelActionDetailed((controller) =>
                controller.updateChannel(input)
            );
            pendingRef.current = false;
            setPending(false);
            if (!outcome.ok) {
                toastGroupChannelError(t, outcome.error);
            }
        },
        [t]
    );

    return (
        <div className="flex flex-col">
            {isOwner ? (
                <div
                    className="flex h-8 w-full items-center gap-2 px-2 text-[13px] text-(--ch-text-1)"
                    data-testid="group-settings-host-only"
                >
                    <LockIcon className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">
                        {t('view.channel.shell.host_only_controls')}
                    </span>
                    <Switch
                        className="ml-auto"
                        checked={channel.hostOnlyControls}
                        disabled={pending}
                        aria-label={t('view.channel.shell.host_only_controls')}
                        data-testid="group-host-only-switch"
                        onCheckedChange={(checked: boolean) => {
                            void updateChannel({
                                hostOnlyControls: checked
                            });
                        }}
                    />
                </div>
            ) : null}
            {/* VIP 专属歌曲的处理方式（只有群主能改）：文字一行 + 分段控件一行。 */}
            {isOwner ? (
                <div
                    className="flex flex-col"
                    title={t('view.channel.shell.vip_policy_description')}
                    data-testid="group-settings-vip-song"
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
                        disabled={pending}
                        ariaLabel={t('view.channel.shell.vip_policy_label')}
                        testIdPrefix="group-vip-policy"
                        onChange={(policy) => {
                            void updateChannel({ vipSongPolicy: policy });
                        }}
                    />
                </div>
            ) : null}
            {isOwner ? (
                <button
                    type="button"
                    className={CHANNEL_SETTING_ROW_CLASS}
                    data-testid="group-settings-open"
                    onClick={onOpenSettings}
                >
                    <SettingsIcon className="size-3.5 shrink-0" />
                    {t('view.channel_group.settings_menu')}
                </button>
            ) : null}
            <GroupChannelInviteFriendsPopover
                groupId={active.groupId}
                excludeUserIds={presentUserIds}
                align="start"
                trigger={
                    <button
                        type="button"
                        className={cn(
                            CHANNEL_SETTING_ROW_CLASS,
                            'disabled:pointer-events-none disabled:opacity-50'
                        )}
                        data-testid="group-settings-invite"
                    >
                        <UserPlusIcon className="size-3.5 shrink-0" />
                        {t('view.channel_group.invite_to_group')}
                    </button>
                }
            />
            {canBackup ? (
                <button
                    type="button"
                    className={CHANNEL_SETTING_ROW_CLASS}
                    data-testid="group-settings-backup"
                    onClick={onOpenBackup}
                >
                    <DownloadIcon className="size-3.5 shrink-0" />
                    {t('view.channel_group.backup_menu')}
                </button>
            ) : null}
            {amMuted ? (
                <div
                    className="mt-1 flex items-start gap-2 rounded-[8px] bg-[#f59e0b]/12 px-2 py-1.5 text-[12px] leading-[1.5] text-[#f59e0b]"
                    data-testid="group-side-muted"
                >
                    <MicOffIcon className="mt-[2px] size-3.5 shrink-0" />
                    <span>
                        {t('view.channel_group.composer_muted', {
                            time: groupChannelMutedUntilText(
                                mutedUntilMs,
                                language
                            )
                        })}
                    </span>
                </div>
            ) : null}
        </div>
    );
}
