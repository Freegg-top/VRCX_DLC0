// 频道页右栏「成员」（设计稿 a2）：按「在放映厅 / 在听歌 / 在线」分组。
//
// 每行：头像 + 名字（房主带琥珀色皇冠）+ 副行（和我同一个 VRChat 房间 / 所在世界）。
// 房主在别人那一行的行尾有「更多」菜单：移出频道、转让房主。

import {
    ArrowRightLeftIcon,
    CrownIcon,
    MapPinIcon,
    MoreHorizontalIcon,
    UserMinusIcon,
    UserPlusIcon,
    UsersIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type {
    ChannelMember,
    ChannelSnapshot
} from '@/features/party/channel/channelProtocol';
import {
    isChannelHost,
    membersInStage
} from '@/features/party/channel/channelSelectors';
import { useChannelStore } from '@/features/party/channel/channelStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger
} from '@/ui/shadcn/dropdown-menu';

import { ChannelAvatar } from './ChannelAvatar';
import { CHANNEL_THEME_VARS } from './channelTheme';
import { runChannelAction } from './controller';
import { InviteFriendsPopover } from './InviteFriendsPopover';
import { useMemberLocations, type MemberLocation } from './useMemberLocations';

const EMPTY_MEMBERS: readonly ChannelMember[] = [];

type MemberGroup = {
    key: 'watch' | 'listen' | 'online';
    label: string;
    members: ChannelMember[];
};

function buildGroups(
    channel: ChannelSnapshot,
    t: (key: string, options?: Record<string, unknown>) => string
): MemberGroup[] {
    const watch = membersInStage(channel, 'watch');
    const listen = membersInStage(channel, 'listen');
    const online = channel.members.filter((member) => member.stage === null);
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
}

export function ChannelMembersPanel() {
    const { t } = useTranslation();
    const channel = useChannelStore((state) => state.channel);
    const myUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const locations = useMemberLocations(channel?.members ?? EMPTY_MEMBERS);

    if (!channel) {
        return null;
    }

    const isHost = isChannelHost(channel, myUserId);
    const groups = buildGroups(channel, t);

    return (
        <aside
            className="hidden w-[216px] shrink-0 flex-col border-l border-(--ch-line) bg-(--ch-panel) px-3 pt-3.5 pb-3 min-[900px]:flex"
            style={CHANNEL_THEME_VARS}
            data-testid="channel-members-panel"
        >
            <div className="flex h-6 items-center gap-1.5 text-[13px] font-semibold text-(--ch-text)">
                <UsersIcon className="size-3.5 shrink-0" strokeWidth={1.75} />
                {t('view.channel.common.members')}
                {' · '}
                {channel.members.length}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                {groups.map((group) => (
                    <section
                        key={group.key}
                        data-testid={`channel-group-${group.key}`}
                    >
                        <div className="mt-3.5 px-0.5 text-[11px] text-(--ch-text-4)">
                            {group.label}
                        </div>
                        {group.members.map((member) => (
                            <MemberRow
                                key={member.userId}
                                member={member}
                                isHost={member.userId === channel.hostUserId}
                                canManage={isHost && member.userId !== myUserId}
                                location={locations.get(member.userId)}
                            />
                        ))}
                    </section>
                ))}
            </div>
            <div className="mt-auto pt-3">
                <InviteFriendsPopover
                    align="end"
                    trigger={
                        <button
                            type="button"
                            data-testid="channel-members-invite"
                            className="flex h-[30px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-(--ch-line-strong) text-[12.5px] text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)"
                        >
                            <UserPlusIcon className="size-3.5 shrink-0" />
                            {t('view.channel.common.invite_friends')}
                        </button>
                    }
                />
            </div>
        </aside>
    );
}

function MemberRow({
    member,
    isHost,
    canManage,
    location
}: {
    member: ChannelMember;
    isHost: boolean;
    canManage: boolean;
    location: MemberLocation | undefined;
}) {
    const { t } = useTranslation();
    const name = member.displayName || member.userId;
    const sameRoom = location?.sameRoom === true;
    const worldName = location?.worldName ?? null;

    return (
        <div
            className="flex items-center gap-2 px-0.5 py-1.5"
            data-testid={`channel-member-${member.userId}`}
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
                    {isHost ? (
                        <CrownIcon
                            className="size-3 shrink-0 text-[#f59e0b]"
                            role="img"
                            aria-label={t('view.channel.common.host')}
                        />
                    ) : null}
                </div>
                {sameRoom ? (
                    <div
                        className="flex items-center gap-[3px] text-[11px] leading-[1.4] text-[#22c55e]"
                        data-testid={`channel-member-same-room-${member.userId}`}
                    >
                        <MapPinIcon className="size-3 shrink-0" />
                        <span className="truncate">
                            {t('view.channel.common.same_vrchat_room')}
                        </span>
                    </div>
                ) : worldName ? (
                    <div
                        className="flex items-center gap-[3px] text-[11px] leading-[1.4] text-(--ch-text-3)"
                        data-testid={`channel-member-world-${member.userId}`}
                    >
                        <span className="truncate" title={worldName}>
                            {t('view.channel.shell.in_world', {
                                world: worldName
                            })}
                        </span>
                    </div>
                ) : null}
            </div>
            {canManage ? (
                <MemberMenu userId={member.userId} name={name} />
            ) : null}
        </div>
    );
}

function MemberMenu({ userId, name }: { userId: string; name: string }) {
    const { t } = useTranslation();
    const label = t('view.channel.shell.member_actions', { name });
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                aria-label={label}
                title={label}
                data-testid={`channel-member-menu-${userId}`}
                className="flex size-6 shrink-0 items-center justify-center rounded-[6px] text-(--ch-text-4) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)"
            >
                <MoreHorizontalIcon className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-[140px]">
                <DropdownMenuItem
                    variant="destructive"
                    data-testid={`channel-member-kick-${userId}`}
                    onClick={() => {
                        void runChannelAction((controller) =>
                            controller.kickMember(userId)
                        );
                    }}
                >
                    <UserMinusIcon className="size-3.5" />
                    {t('view.channel.shell.kick_member')}
                </DropdownMenuItem>
                <DropdownMenuItem
                    data-testid={`channel-member-transfer-${userId}`}
                    onClick={() => {
                        void runChannelAction((controller) =>
                            controller.transferHost(userId)
                        );
                    }}
                >
                    <ArrowRightLeftIcon className="size-3.5" />
                    {t('view.channel.shell.transfer_host')}
                </DropdownMenuItem>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
