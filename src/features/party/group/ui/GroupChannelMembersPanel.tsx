// 群组频道页右栏「成员」：和普通频道的成员栏一样，按「在放映厅 / 在听歌 / 在线」分组。
//
// 每行：头像 + 名字 + 角色标记（群主 / 管理员）+ 所在位置；我能管的人行尾有「更多」菜单
// （查看资料、禁言时长、解除禁言、封禁 / 解除封禁）。
//
// 约定里没有「列出全部成员」的接口，所以这里只列当前在线的人，底部给出已核实的成员总数。

import {
    BanIcon,
    MapPinIcon,
    MicOffIcon,
    MoreHorizontalIcon,
    SearchIcon,
    UserIcon,
    UserPlusIcon,
    UsersIcon
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ChannelMember } from '@/features/party/channel/channelProtocol';
import { ChannelAvatar } from '@/features/party/shell/ChannelAvatar';
import { CHANNEL_THEME_VARS } from '@/features/party/shell/channelTheme';
import {
    useMemberLocations,
    type MemberLocation
} from '@/features/party/shell/useMemberLocations';
import { cn } from '@/lib/utils';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuGroup,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuSeparator,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';
import { Input } from '@/ui/shadcn/input';

import type { GroupChannelPresent } from './core';
import { GroupChannelInviteFriendsPopover } from './GroupChannelInviteFriendsPopover';
import {
    BannedMarker,
    GROUP_CHANNEL_MUTE_DURATIONS,
    groupChannelMemberCanAct,
    groupChannelMemberIsMuted,
    MutedMarker,
    openGroupChannelMemberProfile,
    type GroupChannelMemberActions
} from './GroupChannelMembers';
import { GroupChannelRoleBadge } from './GroupChannelMessageItem';
import {
    groupChannelComposerMembers,
    isGroupChannelModerator,
    type GroupChannelActiveView
} from './groupChannelUiUtils';
import { readGroupStageView } from './groupStageView';

/** 成员栏里用到的 testid 前缀（和聊天区点头像弹出的成员名片区分开，两边可能同时在屏上）。 */
const PANEL_TEST_ID_PREFIX = 'group-panel-member';

type MemberGroup = {
    key: 'watch' | 'listen' | 'online';
    label: string;
    members: GroupChannelPresent[];
};

function matchesQuery(member: GroupChannelPresent, query: string): boolean {
    if (!query) {
        return true;
    }
    const haystack = `${member.displayName} ${member.userId}`.toLowerCase();
    return haystack.includes(query);
}

export function GroupChannelMembersPanel({
    active,
    actions
}: {
    active: GroupChannelActiveView;
    actions: GroupChannelMemberActions;
}) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');

    // 我刚封禁的人：服务器把他移出在线名单之前，先在这里隐藏。
    const visible = useMemo(
        () =>
            active.present.filter(
                (member) => !actions.bannedNamesById.has(member.userId)
            ),
        [active.present, actions.bannedNamesById]
    );
    // 已经在频道里的人不用再邀请（引用稳住，浮层里的列表才不会每次都重算）。
    const visibleUserIds = useMemo(
        () => visible.map((member) => member.userId),
        [visible]
    );
    const filtered = useMemo(() => {
        const normalized = query.trim().toLowerCase();
        return visible.filter((member) => matchesQuery(member, normalized));
    }, [query, visible]);

    const locationMembers = useMemo<ChannelMember[]>(
        () => groupChannelComposerMembers(visible),
        [visible]
    );
    const locations = useMemberLocations(locationMembers);

    const groups = useMemo<MemberGroup[]>(() => {
        // 活动快照由 `groupStageView.ts` 统一读（字段没到位时按「没有活动」处理）。
        const view = readGroupStageView(active);
        const watchIds = new Set(view?.watch?.participants ?? []);
        const listenIds = new Set(view?.listen?.participants ?? []);
        const watch = filtered.filter((member) => watchIds.has(member.userId));
        const listen = filtered.filter(
            (member) =>
                !watchIds.has(member.userId) && listenIds.has(member.userId)
        );
        const online = filtered.filter(
            (member) =>
                !watchIds.has(member.userId) && !listenIds.has(member.userId)
        );
        return (
            [
                {
                    key: 'watch' as const,
                    label: t('view.channel.shell.group_watch', {
                        count: watch.length
                    }),
                    members: watch
                },
                {
                    key: 'listen' as const,
                    label: t('view.channel.shell.group_listen', {
                        count: listen.length
                    }),
                    members: listen
                },
                {
                    key: 'online' as const,
                    label: t('view.channel.shell.group_online', {
                        count: online.length
                    }),
                    members: online
                }
            ] as MemberGroup[]
        ).filter((group) => group.members.length > 0);
    }, [active, filtered, t]);

    const bannedEntries = [...actions.bannedNamesById.entries()];
    const canUnban = isGroupChannelModerator(actions.myRole);
    const memberCount = active.snapshot.channel.memberCount;

    return (
        <aside
            className="hidden w-[216px] shrink-0 flex-col border-l border-(--ch-line) bg-(--ch-panel) px-3 pt-3.5 pb-3 min-[900px]:flex"
            style={CHANNEL_THEME_VARS}
            data-testid="group-channel-members-panel"
        >
            <div className="flex h-6 items-center gap-1.5 text-[13px] font-semibold text-(--ch-text)">
                <UsersIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
                {t('view.channel.common.members')}
                {' · '}
                {visible.length}
            </div>
            <div className="relative mt-2">
                <SearchIcon
                    className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-(--ch-text-4)"
                    aria-hidden="true"
                />
                <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder={t(
                        'view.channel_group.members.search_placeholder'
                    )}
                    aria-label={t(
                        'view.channel_group.members.search_placeholder'
                    )}
                    data-testid="group-members-search"
                    className="h-7 rounded-[8px] border-(--ch-line-strong) bg-transparent pr-2 pl-7 text-[12px] text-(--ch-text) placeholder:text-(--ch-text-4) md:text-[12px]"
                />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {groups.map((group) => (
                    <section
                        key={group.key}
                        data-testid={`group-members-group-${group.key}`}
                    >
                        <div className="mt-3.5 px-0.5 text-[11px] text-(--ch-text-4)">
                            {group.label}
                        </div>
                        {group.members.map((member) => (
                            <MemberRow
                                key={member.userId}
                                member={member}
                                actions={actions}
                                location={locations.get(member.userId)}
                            />
                        ))}
                    </section>
                ))}
                {!groups.length ? (
                    <div
                        className="mt-3.5 px-0.5 text-[12px] text-(--ch-text-3)"
                        data-testid="group-members-empty"
                    >
                        {query.trim()
                            ? t('view.channel_group.members.no_match')
                            : t('view.channel_group.members.empty')}
                    </div>
                ) : null}
                {canUnban && bannedEntries.length ? (
                    <section data-testid="group-panel-banned-section">
                        <div className="mt-3.5 px-0.5 text-[11px] text-(--ch-text-4)">
                            {t('view.channel_group.mod_banned_section')}
                        </div>
                        {bannedEntries.map(([userId, name]) => (
                            <div
                                key={userId}
                                data-testid={`group-panel-banned-${userId}`}
                                className="flex items-center gap-2 px-0.5 py-1.5"
                            >
                                <span className="min-w-0 flex-1 truncate text-[13px] leading-[1.35] text-(--ch-text)">
                                    {name}
                                </span>
                                <BannedMarker
                                    userId={userId}
                                    testIdPrefix={PANEL_TEST_ID_PREFIX}
                                />
                                <button
                                    type="button"
                                    data-testid={`${PANEL_TEST_ID_PREFIX}-unban-${userId}`}
                                    disabled={actions.busyUserId === userId}
                                    onClick={() => actions.onUnban(userId)}
                                    className="flex h-6 shrink-0 items-center rounded-[6px] px-2 text-[11px] text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text) disabled:pointer-events-none disabled:opacity-50"
                                >
                                    {t('view.channel_group.mod_unban')}
                                </button>
                            </div>
                        ))}
                    </section>
                ) : null}
            </div>
            <div className="mt-auto flex flex-col gap-2 pt-3">
                <div
                    className="rounded-[8px] border border-(--ch-line-strong) px-2.5 py-2"
                    data-testid="group-members-all"
                >
                    <div className="flex items-center gap-1.5 text-[12.5px] text-(--ch-text-1)">
                        <UsersIcon className="size-3.5 shrink-0" />
                        {t('view.channel_group.members.all_title', {
                            count: memberCount
                        })}
                    </div>
                    <p className="mt-1 text-[11px] leading-[1.5] text-(--ch-text-4)">
                        {t('view.channel_group.members.online_only_note')}
                    </p>
                </div>
                <GroupChannelInviteFriendsPopover
                    groupId={active.groupId}
                    excludeUserIds={visibleUserIds}
                    align="end"
                    trigger={
                        <button
                            type="button"
                            data-testid="group-members-invite"
                            className="flex h-[30px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-(--ch-line-strong) text-[12.5px] text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text) disabled:pointer-events-none disabled:opacity-50"
                        >
                            <UserPlusIcon className="size-3.5 shrink-0" />
                            {t('view.channel_group.invite_to_group')}
                        </button>
                    }
                />
            </div>
        </aside>
    );
}

function MemberRow({
    member,
    actions,
    location
}: {
    member: GroupChannelPresent;
    actions: GroupChannelMemberActions;
    location: MemberLocation | undefined;
}) {
    const { t } = useTranslation();
    const name = member.displayName || member.userId;
    const sameRoom = location?.sameRoom === true;
    const worldName = location?.worldName ?? null;

    return (
        <div
            className="flex items-center gap-2 px-0.5 py-1.5"
            data-testid={`${PANEL_TEST_ID_PREFIX}-${member.userId}`}
        >
            <ChannelAvatar
                userId={member.userId}
                name={name}
                avatarUrl={member.avatarUrl}
                size={28}
            />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 text-[13px] leading-[1.35] text-(--ch-text)">
                    <span className="truncate">{name}</span>
                    <GroupChannelRoleBadge role={member.role} />
                    <MutedMarker
                        userId={member.userId}
                        actions={actions}
                        testIdPrefix={PANEL_TEST_ID_PREFIX}
                    />
                </div>
                {sameRoom ? (
                    <div
                        className="flex items-center gap-[3px] text-[11px] leading-[1.4] text-[#22c55e]"
                        data-testid={`${PANEL_TEST_ID_PREFIX}-same-room-${member.userId}`}
                    >
                        <MapPinIcon className="size-3 shrink-0" />
                        <span className="truncate">
                            {t('view.channel.common.same_vrchat_room')}
                        </span>
                    </div>
                ) : worldName ? (
                    <div
                        className="flex items-center gap-[3px] text-[11px] leading-[1.4] text-(--ch-text-3)"
                        data-testid={`${PANEL_TEST_ID_PREFIX}-world-${member.userId}`}
                    >
                        <span className="truncate" title={worldName}>
                            {t('view.channel.shell.in_world', {
                                world: worldName
                            })}
                        </span>
                    </div>
                ) : null}
            </div>
            {groupChannelMemberCanAct(actions, member) ? (
                <MemberMenu member={member} actions={actions} />
            ) : null}
        </div>
    );
}

function MemberMenu({
    member,
    actions
}: {
    member: GroupChannelPresent;
    actions: GroupChannelMemberActions;
}) {
    const { t } = useTranslation();
    const name = member.displayName || member.userId;
    const label = t('view.channel.shell.member_actions', { name });
    const busy = actions.busyUserId === member.userId;
    const muted = groupChannelMemberIsMuted(actions, member.userId);
    const banned = actions.bannedNamesById.has(member.userId);

    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                aria-label={label}
                title={label}
                data-testid={`${PANEL_TEST_ID_PREFIX}-menu-${member.userId}`}
                className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-(--ch-text-4) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)"
            >
                <MoreHorizontalIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[140px]">
                <DropdownMenuItem
                    data-testid={`${PANEL_TEST_ID_PREFIX}-profile-${member.userId}`}
                    onClick={() => openGroupChannelMemberProfile(member)}
                >
                    <UserIcon className="size-3.5" />
                    {t('view.channel_group.members.open_profile')}
                </DropdownMenuItem>
                {banned ? (
                    <DropdownMenuItem
                        data-testid={`${PANEL_TEST_ID_PREFIX}-unban-${member.userId}`}
                        disabled={busy}
                        onClick={() => actions.onUnban(member.userId)}
                    >
                        {t('view.channel_group.mod_unban')}
                    </DropdownMenuItem>
                ) : (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuGroup>
                            <DropdownMenuLabel>
                                {t('view.channel_group.mod_mute')}
                            </DropdownMenuLabel>
                            {GROUP_CHANNEL_MUTE_DURATIONS.map((duration) => (
                                <DropdownMenuItem
                                    key={duration.minutes}
                                    data-testid={`${PANEL_TEST_ID_PREFIX}-mute-${member.userId}-${duration.minutes}`}
                                    disabled={busy}
                                    onClick={() =>
                                        actions.onMute(
                                            member.userId,
                                            duration.minutes
                                        )
                                    }
                                >
                                    <MicOffIcon
                                        className={cn(
                                            'size-3.5',
                                            muted && 'text-[#f59e0b]'
                                        )}
                                    />
                                    {t(duration.key)}
                                </DropdownMenuItem>
                            ))}
                            {muted ? (
                                <DropdownMenuItem
                                    data-testid={`${PANEL_TEST_ID_PREFIX}-unmute-${member.userId}`}
                                    disabled={busy}
                                    onClick={() =>
                                        actions.onUnmute(member.userId)
                                    }
                                >
                                    {t('view.channel_group.mod_unmute')}
                                </DropdownMenuItem>
                            ) : null}
                        </DropdownMenuGroup>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                            variant="destructive"
                            data-testid={`${PANEL_TEST_ID_PREFIX}-ban-${member.userId}`}
                            disabled={busy}
                            onClick={() =>
                                actions.onRequestBan(member.userId, name)
                            }
                        >
                            <BanIcon className="size-3.5" />
                            {t('view.channel_group.mod_ban')}
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
