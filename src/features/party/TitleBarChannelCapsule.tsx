// 顶栏频道按钮：标题栏动作区最前面（搜索框左侧）的一个图标按钮，所有页面都能看到。
//
// 样式与它右边那一排图标按钮（铃铛、主题、置顶、侧栏、简洁模式）完全同款：
// 同一个 `Button`（ghost / icon-sm）+ 同一串标题栏图标按钮类名，图标是 lucide 的 `Hash`。
//   - 没在频道里、也没有群组频道：点击跳 `/channel`；
//   - 在频道里：点击弹出下拉菜单（频道头、聊天室、一起听、放映厅、邀请好友、复制邀请码、退出频道）；
//     我正在参加活动时按钮右下角有状态小圆点（已同步绿 / 同步中琥珀 / 连接中断红），没参加不显示；
//   - 有未读消息时右上角是红色数字角标（做法与铃铛按钮一致）：临时频道的未读 + 群组频道的未读；
//   - 下拉菜单末尾是「群组频道」：每个频道一行（群名、未读数、最新一条消息），点击进那个群的频道页。
// 悬停说明用 `StatusBarHoverCard`：标题是频道名，状态一行是「N 人已同步」或「N 人在听 · N 人在看」。
//
// 由 `useTitleBarActions` 挂在标题栏动作区的最前面（更新按钮之前）。

import {
    ClapperboardIcon,
    CopyIcon,
    HashIcon,
    HeadphonesIcon,
    LogOutIcon,
    MessageSquareIcon,
    UserPlusIcon,
    UsersRoundIcon
} from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { StatusBarHoverCard } from '@/components/layout/status-bar/StatusBarHoverCard';
import type {
    ChannelSnapshot,
    ChannelStageKind
} from '@/features/party/channel/channelProtocol';
import {
    currentStageItem,
    memberDisplayName,
    membersInStage,
    syncedParticipantsCount,
    unreadMessageCount
} from '@/features/party/channel/channelSelectors';
import {
    CHANNEL_ROUTE,
    useChannelStore
} from '@/features/party/channel/channelStore';
import { cn } from '@/lib/utils';
import { copyTextToClipboard } from '@/services/clipboardService';
import { runAfterRestoringNormalWindow } from '@/services/windowModeService';
import { usePreferencesStore } from '@/state/preferencesStore';
import { useShellStore } from '@/state/shellStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';

import {
    buildGroupChannelRoute,
    useGroupChannelStore,
    type GroupChannelListItem
} from './group/ui/core';
import {
    CHANNEL_ICON_GRADIENT_CLASS,
    CHANNEL_OVERLAY_SHADOW_CLASS,
    CHANNEL_THEME_VARS
} from './shell/channelTheme';
import { runChannelAction } from './shell/controller';
import { InviteFriendsPopover } from './shell/InviteFriendsPopover';
import { resolveStageStatus, stageStatusDotClass } from './shell/stageView';

/** 未读角标最多显示 99+。 */
function unreadLabel(count: number): string {
    return count > 99 ? '99+' : String(count);
}

/** 群组频道列表还没拉过（`null`）时的空列表：引用固定，界面不会白白重渲染。 */
const EMPTY_GROUP_CHANNELS: GroupChannelListItem[] = [];

/** 群组频道一行下面的预览：最新一条消息；没有消息时给一句说明。 */
function groupChannelPreview(
    item: GroupChannelListItem,
    t: (key: string) => string
): string {
    if (!item.lastMessage) {
        return item.reverifyRequired
            ? t('view.channel_group.start.reverify')
            : t('view.channel_group.capsule_no_messages');
    }
    // 图片消息的正文是空串
    return (
        item.lastMessage.text?.trim() ||
        t('view.channel_group.message.quote_image')
    );
}

// 与 `useTitleBarActions.tsx` 里的 `TITLE_BAR_ICON_BUTTON_CLASS` 是同一串类名。
// 那边的常量没有导出，而 `components → features` 是单向依赖（标题栏反过来借用这个组件），
// 不能为了一个类名把依赖方向倒过来，所以这里照抄一份：改动时两边要一起改。
const TITLE_BAR_ICON_BUTTON_CLASS =
    'text-muted-foreground hover:text-foreground size-7 min-w-7 rounded-md px-0 hover:bg-(--state-hover-surface)';

const MENU_ROW_CLASS =
    'flex items-center gap-[9px] rounded-[7px] px-2 py-[7px] text-[13px] text-(--ch-text)';

const MENU_TWO_LINE_ROW_CLASS =
    'grid grid-cols-[16px_minmax(0,1fr)] items-center gap-x-[9px] gap-y-px rounded-[7px] px-2 py-[7px] text-[13px] text-(--ch-text)';

const MENU_BADGE_CLASS =
    'inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-[#ec4141] px-[5px] text-[10px] leading-none font-semibold text-white';

const MENU_SEPARATOR_CLASS = 'mx-1 my-[5px] h-px bg-(--ch-line-soft)';

export function TitleBarChannelCapsule() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const channel = useChannelStore((state) => state.channel);
    const myStage = useChannelStore((state) => state.myStage);
    const stageSync = useChannelStore((state) => state.stageSync);
    const messages = useChannelStore((state) => state.messages);
    const lastReadSeq = useChannelStore((state) => state.lastReadSeq);
    const groupList = useGroupChannelStore((state) => state.list);
    const simpleMode = usePreferencesStore((state) => state.simpleMode);
    const shortcutHintsVisible = useShellStore(
        (state) => state.shortcutHintsVisible
    );
    const [menuOpen, setMenuOpen] = useState(false);
    // 浮层记的是「为哪个频道打开的」：频道没了（或换了）浮层自然收起，不会残留到下一个频道。
    const [inviteChannelId, setInviteChannelId] = useState<string | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);

    // 标题栏的其它按钮在快捷键提示面板出现时会让出悬停卡，这里照做。
    const hintsVisible = shortcutHintsVisible && !simpleMode;
    const groupChannels = groupList ?? EMPTY_GROUP_CHANNELS;
    const channelUnread = channel
        ? unreadMessageCount(messages, lastReadSeq)
        : 0;
    const groupUnread = groupChannels.reduce(
        (total, item) => total + Math.max(0, Number(item.unread) || 0),
        0
    );
    const unread = channelUnread + groupUnread;
    // 有临时频道或群组频道时点开是菜单；两样都没有才直接跳频道页。
    const hasMenu = channel !== null || groupChannels.length > 0;
    const listening = channel ? membersInStage(channel, 'listen').length : 0;
    const watching = channel ? membersInStage(channel, 'watch').length : 0;
    const inviteOpen = channel !== null && inviteChannelId === channel.id;
    // 状态圆点只表达「我正在参加的活动」的同步情况；没参加活动就不显示。
    const stageStatus =
        channel && myStage
            ? resolveStageStatus(channel, myStage, myStage, stageSync)
            : null;
    const statusDot = stageStatus ? (
        <span
            className={cn(
                'absolute right-0.5 bottom-0.5 size-1.5 rounded-full',
                stageStatusDotClass(stageStatus)
            )}
            data-testid="channel-capsule-dot"
            data-status={stageStatus}
            aria-hidden="true"
        />
    ) : null;
    const unreadBadge =
        unread > 0 ? (
            <Badge
                className="absolute top-0.5 right-1 h-3 min-w-3 rounded-full px-0.5 py-0 text-[7px] leading-none"
                data-testid="channel-capsule-unread"
            >
                {unreadLabel(unread)}
            </Badge>
        ) : null;

    function go(path: string) {
        runAfterRestoringNormalWindow(() => {
            navigate(path);
        });
    }

    function openListen() {
        setMenuOpen(false);
        if (myStage === 'listen') {
            go('/netease-music');
            return;
        }
        void runChannelAction((controller) => controller.setStage('listen'));
    }

    function openWatch() {
        setMenuOpen(false);
        void runChannelAction((controller) => controller.setStage('watch'));
    }

    function copyInviteCode() {
        if (!channel) {
            return;
        }
        setMenuOpen(false);
        void copyTextToClipboard(channel.code, {
            successMessage: t('view.channel.shell.invite_code_copied'),
            errorMessage: t('view.channel.shell.copy_failed')
        });
    }

    const subLine = channel
        ? `${t('view.channel.common.online_count', {
              count: channel.members.length
          })} · ${t('view.channel.common.host')} ${memberDisplayName(
              channel,
              channel.hostUserId
          )}`
        : '';
    // 悬停卡右上角的状态：我在参加活动 →「N 人已同步」；没参加 →「N 人在听 · N 人在看」。
    const stateLine = !channel
        ? undefined
        : myStage
          ? t('view.channel.common.synced_count', {
                count: syncedParticipantsCount(channel, myStage)
            })
          : `${t('view.channel.common.listening_count', {
                count: listening
            })} · ${t('view.channel.common.watching_count', { count: watching })}`;
    // 悬停卡的说明行：正在播放的歌或视频（先看一起听，再看放映厅）；都没有时说明还没开始播放。
    const nowPlayingItem = channel
        ? (currentStageItem(channel.listen) ?? currentStageItem(channel.watch))
        : null;
    const nowPlayingLine = channel
        ? nowPlayingItem
            ? t('view.channel.common.now_playing', {
                  title:
                      'title' in nowPlayingItem
                          ? nowPlayingItem.title
                          : nowPlayingItem.name
              })
            : t('view.channel.common.nothing_playing')
        : undefined;

    const triggerButton = (
        <Button
            ref={triggerRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn(TITLE_BAR_ICON_BUTTON_CLASS, 'relative')}
            aria-label={
                channel ? channel.title : t('view.channel.common.channel')
            }
            data-testid="channel-capsule"
            data-state={channel ? (myStage ? 'stage' : 'room') : 'idle'}
            data-stage={myStage ?? undefined}
            onClick={hasMenu ? undefined : () => go(CHANNEL_ROUTE)}
        >
            <HashIcon data-icon="icon" />
            {statusDot}
            {unreadBadge}
        </Button>
    );

    return (
        <>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
                <StatusBarHoverCard
                    icon={<HashIcon />}
                    title={
                        channel
                            ? channel.title
                            : t('view.channel.common.channel')
                    }
                    state={stateLine}
                    // 操作行已经写了「单击 打开频道菜单」，说明行改放正在播放的内容，避免同一句话出现两遍
                    description={
                        channel
                            ? nowPlayingLine
                            : t('view.channel.shell.capsule_not_in_channel')
                    }
                    actions={{
                        click: hasMenu
                            ? t('view.channel.shell.capsule_open_menu')
                            : t('view.channel.shell.capsule_open_channel')
                    }}
                    suppressed={hintsVisible || menuOpen || inviteOpen}
                    side="bottom"
                    trigger={
                        hasMenu ? (
                            <DropdownMenuTrigger render={triggerButton} />
                        ) : (
                            triggerButton
                        )
                    }
                />
                {hasMenu ? (
                    <DropdownMenuContent
                        align="end"
                        side="bottom"
                        sideOffset={6}
                        className={cn(
                            'w-[300px] rounded-[10px] border border-(--ch-line-strong) bg-(--ch-panel-2) p-[5px]',
                            CHANNEL_OVERLAY_SHADOW_CLASS
                        )}
                        style={CHANNEL_THEME_VARS}
                        data-testid="channel-capsule-menu"
                    >
                        {channel ? (
                            <>
                                <div className="flex items-center gap-2.5 px-2 pt-[7px] pb-[9px]">
                                    <div
                                        className={cn(
                                            'flex size-[34px] shrink-0 items-center justify-center rounded-[9px] text-white',
                                            CHANNEL_ICON_GRADIENT_CLASS
                                        )}
                                    >
                                        <HashIcon
                                            className="size-[18px]"
                                            strokeWidth={1.75}
                                        />
                                    </div>
                                    <div className="min-w-0">
                                        <div className="truncate text-[13px] leading-[1.35] font-semibold text-(--ch-text)">
                                            {channel.title}
                                        </div>
                                        <div className="truncate text-[11px] leading-[1.4] text-(--ch-text-2)">
                                            {subLine}
                                        </div>
                                    </div>
                                </div>
                                <DropdownMenuItem
                                    className={MENU_ROW_CLASS}
                                    data-testid="channel-menu-chat"
                                    onClick={() => {
                                        setMenuOpen(false);
                                        go(CHANNEL_ROUTE);
                                    }}
                                >
                                    <MessageSquareIcon className="size-[15px] text-(--ch-text-1)" />
                                    <span className="min-w-0 flex-1">
                                        {t('view.channel.common.chat_room')}
                                    </span>
                                    {channelUnread > 0 ? (
                                        <span className={MENU_BADGE_CLASS}>
                                            {unreadLabel(channelUnread)}
                                        </span>
                                    ) : null}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    className={MENU_TWO_LINE_ROW_CLASS}
                                    data-testid="channel-menu-listen"
                                    onClick={openListen}
                                >
                                    <HeadphonesIcon className="size-[15px] text-(--ch-red)" />
                                    <span>
                                        {t('view.channel.common.listen')}
                                    </span>
                                    <span className="col-span-2 truncate text-[11px] leading-[1.45] text-(--ch-text-2)">
                                        {stageDescription(channel, 'listen', t)}
                                    </span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    className={MENU_TWO_LINE_ROW_CLASS}
                                    data-testid="channel-menu-watch"
                                    onClick={openWatch}
                                >
                                    <ClapperboardIcon className="size-[15px] text-(--ch-pink)" />
                                    <span>
                                        {t('view.channel.common.cinema')}
                                    </span>
                                    <span className="col-span-2 truncate text-[11px] leading-[1.45] text-(--ch-text-2)">
                                        {stageDescription(channel, 'watch', t)}
                                    </span>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator
                                    className={MENU_SEPARATOR_CLASS}
                                />
                                <DropdownMenuItem
                                    className={MENU_ROW_CLASS}
                                    data-testid="channel-menu-invite"
                                    onClick={() => {
                                        setMenuOpen(false);
                                        setInviteChannelId(channel.id);
                                    }}
                                >
                                    <UserPlusIcon className="size-[15px] text-(--ch-text-1)" />
                                    <span className="min-w-0 flex-1">
                                        {t(
                                            'view.channel.common.invite_friends'
                                        )}
                                    </span>
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    className={MENU_ROW_CLASS}
                                    data-testid="channel-menu-copy-code"
                                    onClick={copyInviteCode}
                                >
                                    <CopyIcon className="size-[15px] text-(--ch-text-1)" />
                                    <span className="min-w-0 flex-1">
                                        {t(
                                            'view.channel.shell.copy_invite_code'
                                        )}
                                    </span>
                                    <span className="shrink-0 font-mono text-[11px] tracking-[0.6px] text-(--ch-text-2)">
                                        {channel.code}
                                    </span>
                                </DropdownMenuItem>
                                <DropdownMenuSeparator
                                    className={MENU_SEPARATOR_CLASS}
                                />
                                <DropdownMenuItem
                                    className={cn(
                                        MENU_ROW_CLASS,
                                        'text-(--ch-danger) [&_svg]:text-(--ch-danger)'
                                    )}
                                    data-testid="channel-menu-leave"
                                    onClick={() => {
                                        setMenuOpen(false);
                                        void runChannelAction((controller) =>
                                            controller.leaveChannel()
                                        );
                                    }}
                                >
                                    <LogOutIcon className="size-[15px]" />
                                    <span className="min-w-0 flex-1">
                                        {t('view.channel.common.leave_channel')}
                                    </span>
                                </DropdownMenuItem>
                            </>
                        ) : null}
                        {groupChannels.length > 0 ? (
                            <>
                                {channel ? (
                                    <DropdownMenuSeparator
                                        className={MENU_SEPARATOR_CLASS}
                                    />
                                ) : null}
                                <div
                                    className="px-2 pt-[5px] pb-px text-[11px] leading-[1.4] text-(--ch-text-2)"
                                    data-testid="channel-menu-groups-title"
                                >
                                    {t(
                                        'view.channel_group.capsule_group_channels'
                                    )}
                                </div>
                                <div
                                    className="max-h-[240px] overflow-y-auto"
                                    data-testid="channel-menu-groups"
                                >
                                    {groupChannels.map((item) => {
                                        const itemUnread = Math.max(
                                            0,
                                            Number(item.unread) || 0
                                        );
                                        return (
                                            <DropdownMenuItem
                                                key={item.groupId}
                                                className={
                                                    MENU_TWO_LINE_ROW_CLASS
                                                }
                                                data-testid={`channel-menu-group-${item.groupId}`}
                                                onClick={() => {
                                                    setMenuOpen(false);
                                                    go(
                                                        buildGroupChannelRoute(
                                                            item.groupId
                                                        )
                                                    );
                                                }}
                                            >
                                                <UsersRoundIcon className="size-[15px] text-(--ch-text-1)" />
                                                <span className="flex min-w-0 items-center gap-2">
                                                    <span className="min-w-0 flex-1 truncate">
                                                        {item.groupName ||
                                                            item.title ||
                                                            item.groupId}
                                                    </span>
                                                    {itemUnread > 0 ? (
                                                        <span
                                                            className={
                                                                MENU_BADGE_CLASS
                                                            }
                                                            data-testid={`channel-menu-group-unread-${item.groupId}`}
                                                        >
                                                            {unreadLabel(
                                                                itemUnread
                                                            )}
                                                        </span>
                                                    ) : null}
                                                </span>
                                                <span className="col-span-2 truncate text-[11px] leading-[1.45] text-(--ch-text-2)">
                                                    {groupChannelPreview(
                                                        item,
                                                        t
                                                    )}
                                                </span>
                                            </DropdownMenuItem>
                                        );
                                    })}
                                </div>
                            </>
                        ) : null}
                    </DropdownMenuContent>
                ) : null}
            </DropdownMenu>
            {channel ? (
                <InviteFriendsPopover
                    open={inviteOpen}
                    onOpenChange={(next) => {
                        setInviteChannelId(next ? channel.id : null);
                    }}
                    anchor={triggerRef}
                    align="end"
                />
            ) : null}
        </>
    );
}

/** 菜单里活动那一行的副标题：「正在播放《…》· N 人在听 / 看」。 */
function stageDescription(
    channel: ChannelSnapshot,
    stage: ChannelStageKind,
    t: (key: string, options?: Record<string, unknown>) => string
): string {
    const item = currentStageItem(channel[stage]);
    const title = item ? ('name' in item ? item.name : item.title) : null;
    const nowPlaying = title
        ? t('view.channel.common.now_playing', { title })
        : t('view.channel.common.nothing_playing');
    const count = membersInStage(channel, stage).length;
    const countLabel = t(
        stage === 'listen'
            ? 'view.channel.common.listening_count'
            : 'view.channel.common.watching_count',
        { count }
    );
    return `${nowPlaying} · ${countLabel}`;
}
