import type { SidebarFriendRecord } from '@/components/friends/friendStatusModel';
import type { AccountRecord } from '@/shared/accounts/identity';
import { normalizeString as normalizeId } from '@/shared/utils/string';

/** 分组头拆分文案的分隔符（设计稿：「bgsxbz 12 · 虚夢 5」）。 */
const BREAKDOWN_SEPARATOR = ' · ';

function accountLabel(account: AccountRecord | undefined, userId: string) {
    return account?.displayName || account?.username || userId;
}

/**
 * 合流态分组头的各账号拆分文案。
 *
 * 共友会同时计入多个账号，所以各账号之和大于分组总数 —— 这正是「这一组里
 * 各账号各占多少」的含义。只列出有成员的账号（按账号显示顺序）；
 * 没有任何行时返回空串（不显示 tooltip）。
 */
export function buildOwnerBreakdownText({
    rows,
    ownersByFriendId,
    accountsById,
    accountOrder
}: {
    rows: readonly SidebarFriendRecord[];
    ownersByFriendId: Record<string, readonly string[]> | null;
    accountsById: Record<string, AccountRecord>;
    accountOrder: readonly string[];
}): string {
    if (!ownersByFriendId || !rows.length) {
        return '';
    }
    const counts = new Map<string, number>();
    for (const row of rows) {
        const owners = ownersByFriendId[normalizeId(row?.id)];
        if (!owners) {
            continue;
        }
        for (const ownerUserId of owners) {
            counts.set(ownerUserId, (counts.get(ownerUserId) ?? 0) + 1);
        }
    }
    if (!counts.size) {
        return '';
    }
    const ordered = [
        ...accountOrder.filter((userId) => counts.has(userId)),
        ...Array.from(counts.keys()).filter(
            (userId) => !accountOrder.includes(userId)
        )
    ];
    return ordered
        .map(
            (ownerUserId) =>
                `${accountLabel(accountsById[ownerUserId], ownerUserId)} ${counts.get(ownerUserId) ?? 0}`
        )
        .join(BREAKDOWN_SEPARATOR);
}
