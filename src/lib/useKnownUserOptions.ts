import { useMemo } from 'react';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import {
    normalizeEndpoint,
    normalizeUserId,
    type UserFact
} from '@/domain/users/userFacts';
import { toSearchKey } from '@/services/confusables';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import {
    useUserFactsStore,
    type UserFactsStoreState
} from '@/state/userFactsStore';

export type KnownUserOption = Partial<UserFact> & {
    id: string;
    endpoint: string;
    name?: string;
};

const KNOWN_USER_OPTION_LIMIT = 500;
const NO_USER_FACTS: UserFactsStoreState['usersByKey'] = {};
const NO_KNOWN_USER_OPTIONS: KnownUserOption[] = [];

export function knownUserName(
    user: Partial<KnownUserOption> | null | undefined
) {
    return user?.displayName || user?.username || user?.name || '';
}

/** 名字来源的最小形状（名册行 / 用户事实 / 选项都能传进来）。 */
type KnownUserNameSource = {
    displayName?: string;
    username?: string;
    name?: string;
};

/**
 * 名字 / 用户 id 的匹配。`nameQuery` = `toSearchKey(normalizedQuery)`：
 * 花体字 / 全角 / 组合符号与普通字符按同一个搜索键比对（上游 `confusables` 能力），
 * 两个名单（全局 / 按账号 scope）共用这一套口径。
 */
function matchesKnownUserQuery(
    user: KnownUserNameSource | null | undefined,
    userId: string,
    normalizedQuery: string,
    nameQuery: string
) {
    if (!normalizedQuery) {
        return true;
    }
    const name = user?.displayName || user?.username || user?.name || '';
    return (
        toSearchKey(name).includes(nameQuery) ||
        userId.toLowerCase().includes(normalizedQuery)
    );
}

/**
 * 全局「已知用户」名单（无账号维度）。
 *
 * 数据源是 `userFactsStore` —— 它只有活跃会话账号见过的用户（好友 / 同实例玩家 /
 * 资料卡），所以多账号下它天然是「活跃账号视角」。账号维度敏感的名单（实例历史
 * 的目标选择器）用 `useScopedKnownUserOptions`，不要用这个。
 */
export function useKnownUserOptions({
    enabled,
    endpoint,
    excludeUserId = '',
    query = ''
}: {
    enabled: boolean;
    endpoint: string;
    excludeUserId?: string | null;
    query?: string;
}): KnownUserOption[] {
    const usersByKey = useUserFactsStore((state) =>
        enabled ? state.usersByKey : NO_USER_FACTS
    );
    return useMemo(() => {
        const excludedUserId = normalizeUserId(excludeUserId);
        const normalizedEndpoint = normalizeEndpoint(endpoint);
        const normalizedQuery = query.trim().toLowerCase();
        const nameQuery = toSearchKey(normalizedQuery);
        const usersById = new Map<string, KnownUserOption>();
        for (const user of Object.values(usersByKey)) {
            const userId = normalizeUserId(user?.id);
            if (
                userId &&
                userId !== excludedUserId &&
                !usersById.has(userId) &&
                normalizeEndpoint(user?.endpoint || normalizedEndpoint) ===
                    normalizedEndpoint &&
                matchesKnownUserQuery(user, userId, normalizedQuery, nameQuery)
            ) {
                usersById.set(userId, user);
            }
        }
        return Array.from(usersById.values())
            .sort((left, right) =>
                (knownUserName(left) || left.id).localeCompare(
                    knownUserName(right) || right.id
                )
            )
            .slice(0, KNOWN_USER_OPTION_LIMIT);
    }, [endpoint, excludeUserId, query, usersByKey]);
}

/**
 * 按当前 owner scope 派生的目标名单（实例历史 / 好友的活动记录的目标选择器）。
 *
 * 与 `useKnownUserOptions` 的差别就是账号维度：
 * - 聚合态 = 各账号好友合并去重（同一好友多账号共有只出一行）；
 * - 聚焦态 = 聚焦账号自己的名册；
 * - 单账号 / 总开关关 = 活跃账号名册（与今天一致）。
 *
 * 名单与列表页同源（合并名册选择器），所以「页面上能选的目标」与「聚合后实际
 * 有数据的账号」永远对得上 —— 全局 `userFactsStore` 只有活跃账号的好友，
 * 多账号下会漏掉其它账号独有的好友。
 *
 * `enabled` 为 false 时返回空数组（选择器关闭时不参与排序 / 过滤计算）。
 */
export function useScopedKnownUserOptions({
    enabled,
    endpoint,
    excludeUserIds = [],
    query = ''
}: {
    enabled: boolean;
    endpoint: string;
    excludeUserIds?: readonly string[];
    query?: string;
}): KnownUserOption[] {
    const activeUserId = useFriendRosterStore((state) => state.currentUserId);
    const friendsById = useFriendRosterStore((state) => state.friendsById);
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId,
        friendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    const excludedKey = excludeUserIds.join('\u0000');

    return useMemo(() => {
        if (!enabled) {
            return NO_KNOWN_USER_OPTIONS;
        }
        const normalizedEndpoint = normalizeEndpoint(endpoint);
        const normalizedQuery = query.trim().toLowerCase();
        const nameQuery = toSearchKey(normalizedQuery);
        const excluded = new Set(
            excludedKey
                .split('\u0000')
                .map((userId) => normalizeUserId(userId))
                .filter(Boolean)
        );
        const optionsById = new Map<string, KnownUserOption>();
        // 遍历名册本身而不是 orderedFriendIds：名册水合期间 friendsById 可能先于
        // 桶顺序到位，漏掉这些行会让「刚上线的好友」在选择器里消失。
        for (const row of Object.values(roster.friendsById)) {
            const userId = normalizeUserId(row?.id);
            if (
                !userId ||
                excluded.has(userId) ||
                optionsById.has(userId) ||
                !matchesKnownUserQuery(row, userId, normalizedQuery, nameQuery)
            ) {
                continue;
            }
            optionsById.set(userId, {
                id: userId,
                endpoint: normalizedEndpoint,
                displayName: row.displayName || '',
                username: row.username || '',
                iconUrl: row.iconUrl ?? undefined,
                $presence: row.$presence
            });
        }
        return Array.from(optionsById.values())
            .sort((left, right) =>
                (knownUserName(left) || left.id).localeCompare(
                    knownUserName(right) || right.id
                )
            )
            .slice(0, KNOWN_USER_OPTION_LIMIT);
    }, [enabled, endpoint, excludedKey, query, roster.friendsById]);
}
