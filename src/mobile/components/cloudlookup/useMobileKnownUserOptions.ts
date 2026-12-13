import { useMemo } from 'react';

import {
    normalizeEndpoint,
    normalizeUserId,
    type UserFact
} from '@/domain/users/userFacts';
import {
    useUserFactsStore,
    type UserFactsStoreState
} from '@/state/userFactsStore';

/**
 * 目标输入用的「已知用户」名单（手机端）。
 *
 * 桌面用 `lib/useKnownUserOptions` —— 那个模块同时 import 了桌面组件树
 * （`@/components/accounts/useMergedFriendRoster`），移动入口不能引；这里只取
 * 桌面**非账号维度**那一支的口径（`useUserFactsStore` = 活跃会话账号见过的用户）：
 * 按 endpoint 过滤、按 id 去重、按名字排序、上限 500。
 *
 * 与桌面一致：这是「活跃账号视角」的名单，不做多账号合并。
 */

export type MobileKnownUserOption = Partial<UserFact> & {
    id: string;
    endpoint: string;
    name?: string;
};

const KNOWN_USER_OPTION_LIMIT = 500;
const NO_USER_FACTS: UserFactsStoreState['usersByKey'] = {};

function knownUserName(user: Partial<MobileKnownUserOption>): string {
    return user?.displayName || user?.username || user?.name || '';
}

export function useMobileKnownUserOptions({
    enabled,
    endpoint
}: {
    enabled: boolean;
    endpoint: string;
}): MobileKnownUserOption[] {
    const usersByKey = useUserFactsStore((state) =>
        enabled ? state.usersByKey : NO_USER_FACTS
    );
    return useMemo(() => {
        const normalizedEndpoint = normalizeEndpoint(endpoint);
        const usersById = new Map<string, MobileKnownUserOption>();
        for (const user of Object.values(usersByKey)) {
            const userId = normalizeUserId(user?.id);
            if (
                userId &&
                !usersById.has(userId) &&
                normalizeEndpoint(user?.endpoint || normalizedEndpoint) ===
                    normalizedEndpoint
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
    }, [endpoint, usersByKey]);
}
