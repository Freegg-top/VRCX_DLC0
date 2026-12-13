import {
    ChevronDownIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    UsersIcon
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { cn } from '@/lib/utils';

import { MobileAvatar } from '../MobileAvatar';
import {
    resolveGroupName,
    type FriendGroupEntry,
    type FriendGroupMember
} from './friendGroupsModel';

/** 群组行高度（px）：图标 + 名称 + 计数两行。 */
export const FRIEND_GROUP_ROW_HEIGHT = 76;
/** 成员行高度（px）：44px 头像 + 单行昵称。 */
export const FRIEND_GROUP_MEMBER_ROW_HEIGHT = 52;
/** 成员分页行高度（px）。 */
export const FRIEND_GROUP_PAGER_ROW_HEIGHT = 56;

/** 展开态下的扁平行（虚拟滚动按固定行高定位）。 */
export type FriendGroupsListRow =
    | {
          kind: 'group';
          key: string;
          entry: FriendGroupEntry;
          expanded: boolean;
          memberCount: number;
      }
    | {
          kind: 'member';
          key: string;
          groupId: string;
          member: FriendGroupMember;
      }
    | { kind: 'empty'; key: string; groupId: string }
    | {
          kind: 'pager';
          key: string;
          groupId: string;
          page: number;
          total: number;
      };

export function getFriendGroupsRowHeight(row: FriendGroupsListRow): number {
    if (row.kind === 'group') {
        return FRIEND_GROUP_ROW_HEIGHT;
    }
    if (row.kind === 'member') {
        return FRIEND_GROUP_MEMBER_ROW_HEIGHT;
    }
    if (row.kind === 'pager') {
        return FRIEND_GROUP_PAGER_ROW_HEIGHT;
    }
    return FRIEND_GROUP_MEMBER_ROW_HEIGHT;
}

/**
 * 群组行：名称（点进群组详情）+ 好友数 / 总成员数 + 展开成员。
 *
 * 桌面是一行可展开的表格行（群组名 / 好友数 / 成员数 / 展开成员）；
 * 手机端把「进群组」与「展开成员」拆成两个 ≥ 44px 的触控目标。
 */
export function FriendGroupRow({
    entry,
    expanded,
    memberCount,
    onToggle
}: {
    entry: FriendGroupEntry;
    expanded: boolean;
    memberCount: number;
    onToggle: (groupId: string) => void;
}) {
    const { t } = useTranslation('mobile');
    const name = resolveGroupName(entry);
    return (
        <div className="flex h-full w-full items-center gap-2 px-3">
            <Link
                to={`/groups/${encodeURIComponent(entry.id)}`}
                aria-label={`${t('friendgroups.open_group')} · ${name}`}
                className="mobile-pressable flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-1"
            >
                <span className="bg-muted flex size-11 shrink-0 items-center justify-center rounded-xl">
                    <UsersIcon className="text-muted-foreground size-5" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="truncate text-base font-medium">
                        {name}
                    </span>
                    <span className="text-muted-foreground flex min-w-0 items-center gap-2 text-xs">
                        <span className="shrink-0">
                            {t('friendgroups.friends_count', {
                                count: entry.friends.length
                            })}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="shrink-0">
                            {memberCount > 0
                                ? t('friendgroups.members_total', {
                                      count: memberCount
                                  })
                                : t('friendgroups.members_unknown')}
                        </span>
                    </span>
                </span>
            </Link>
            <button
                type="button"
                aria-expanded={expanded}
                aria-label={
                    expanded
                        ? t('friendgroups.collapse_members')
                        : t('friendgroups.toggle_members')
                }
                onClick={() => onToggle(entry.id)}
                className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)]"
            >
                <ChevronDownIcon
                    className={cn(
                        'size-5 transition-transform',
                        expanded && 'rotate-180'
                    )}
                />
            </button>
        </div>
    );
}

/** 群组里的一位好友（点进资料页）。 */
export function FriendGroupMemberRow({
    member
}: {
    member: FriendGroupMember;
}) {
    const { t } = useTranslation('mobile');
    return (
        <Link
            to={`/friend/${encodeURIComponent(member.userId)}`}
            aria-label={`${t('friendgroups.open_user')} · ${member.displayName}`}
            className="mobile-pressable flex h-full w-full items-center gap-3 pr-3 pl-16"
        >
            <MobileAvatar
                imageUrl=""
                name={member.displayName}
                className="size-11"
            />
            <span className="min-w-0 truncate text-sm">
                {member.displayName}
            </span>
        </Link>
    );
}

/** 成员分页行（展开后每页 50 人）。 */
export function FriendGroupMemberPager({
    page,
    total,
    onChange
}: {
    page: number;
    total: number;
    onChange: (page: number) => void;
}) {
    const { t } = useTranslation('mobile');
    return (
        <div className="flex h-full w-full items-center justify-end gap-2 pr-3 pl-16">
            <span className="text-muted-foreground text-xs tabular-nums">
                {t('friendgroups.member_page', { page, total })}
            </span>
            <button
                type="button"
                aria-label={t('friendgroups.prev_page')}
                disabled={page <= 1}
                onClick={() => onChange(page - 1)}
                className="text-muted-foreground flex size-11 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-40"
            >
                <ChevronLeftIcon className="size-5" />
            </button>
            <button
                type="button"
                aria-label={t('friendgroups.next_page')}
                disabled={page >= total}
                onClick={() => onChange(page + 1)}
                className="text-muted-foreground flex size-11 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-40"
            >
                <ChevronRightIcon className="size-5" />
            </button>
        </div>
    );
}
