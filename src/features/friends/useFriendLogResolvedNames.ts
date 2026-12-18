import {
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState
} from 'react';
import { shallow } from 'zustand/shallow';

import { useMergedFriendRoster } from '@/components/accounts/useMergedFriendRoster';
import { commands } from '@/platform/tauri/bindings';
import { getKnownUserFact } from '@/services/userFactAccessService';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    normalizeUserId,
    resolveDisplayNameCandidate,
    type FriendLogRow,
    UNKNOWN_FRIEND_LOG_DISPLAY_NAME
} from './friendLogRows';

const LOOKUP_LIMIT = 100;

type ResolveDisplayName = (row: FriendLogRow) => string;

/**
 * 浅比较下引用稳定的值：新值与上一份浅相等时沿用旧引用，否则立刻换成新引用。
 * 「上一份被接受的值」放在 state 里、提交后同步一次（不能在渲染期间读写 ref）。
 */
function useShallowStableValue<T>(value: T): T {
    const [accepted, setAccepted] = useState(value);
    const stable = shallow(accepted, value) ? accepted : value;
    useLayoutEffect(() => {
        if (stable !== accepted) {
            setAccepted(stable);
        }
    }, [accepted, stable]);
    return stable;
}

export function useFriendLogResolvedNames(
    currentUserId: string | null,
    rows: FriendLogRow[]
): ResolveDisplayName {
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);
    const retainedUserIds = useMemo(() => {
        const userIds = new Set<string>();
        for (const row of rows) {
            const userId = normalizeUserId(row.userId);
            if (
                userId &&
                !resolveDisplayNameCandidate(row.displayName, userId)
            ) {
                userIds.add(userId);
            }
        }
        return userIds;
    }, [rows]);
    // 名册按当前 scope 派生：聚合 = 各账号好友合并去重，聚焦 = 聚焦账号名册，
    // 单账号 / 总开关关 = 活跃账号名册（与今天一致）。
    const activeRosterUserId = useFriendRosterStore(
        (state) => state.currentUserId
    );
    const activeFriendsById = useFriendRosterStore(
        (state) => state.friendsById
    );
    const onlineIds = useFriendRosterStore((state) => state.onlineIds);
    const activeIds = useFriendRosterStore((state) => state.activeIds);
    const offlineIds = useFriendRosterStore((state) => state.offlineIds);
    const orderedFriendIds = useFriendRosterStore(
        (state) => state.orderedFriendIds
    );
    const roster = useMergedFriendRoster({
        activeUserId: activeRosterUserId,
        friendsById: activeFriendsById,
        onlineIds,
        activeIds,
        offlineIds,
        orderedFriendIds
    });
    // 名字表必须**引用稳定**：合并名册每次重算都会换 friendsById 引用（哪怕改的是
    // 无关好友的状态），直接 useMemo 会让 resolveSyncName / 行数组整体重算。这里按
    // 浅比较复用上一份引用 —— 改版前用的是 useShallow 选择器，语义一致。
    const computedRosterNames = useMemo(() => {
        const names: Record<string, string> = {};
        for (const userId of retainedUserIds) {
            names[userId] = resolveDisplayNameCandidate(
                roster.friendsById[userId]?.displayName,
                userId
            );
        }
        return names;
    }, [retainedUserIds, roster.friendsById]);
    // 浅比较下引用稳定的值：新值与上一份浅相等时沿用旧引用，否则立刻换成新引用。
    // 用 state 保存「上一份被接受的值」并在提交后同步（不能在渲染期间读写 ref）。
    const rosterNamesById = useShallowStableValue(computedRosterNames);
    const [namesById, setNamesById] = useState<Record<string, string>>({});
    const [attemptedUserIds, setAttemptedUserIds] = useState(
        () => new Set<string>()
    );
    const retainedUserIdsRef = useRef(retainedUserIds);
    useLayoutEffect(() => {
        retainedUserIdsRef.current = retainedUserIds;
    });

    useEffect(() => {
        setAttemptedUserIds((current) => {
            const retained = [...current].filter((userId) =>
                retainedUserIds.has(userId)
            );
            return retained.length === current.size
                ? current
                : new Set(retained);
        });
        setNamesById((current) => {
            const retained = Object.entries(current).filter(([userId]) =>
                retainedUserIds.has(userId)
            );
            return retained.length === Object.keys(current).length
                ? current
                : Object.fromEntries(retained);
        });
    }, [retainedUserIds]);

    const resolveSyncName = useCallback(
        (userId: string, rowDisplayName: string) => {
            const own = resolveDisplayNameCandidate(rowDisplayName, userId);
            if (own) {
                return own;
            }
            const rosterName = rosterNamesById[userId];
            if (rosterName) {
                return rosterName;
            }
            const fact = getKnownUserFact(endpoint, userId);
            return resolveDisplayNameCandidate(fact?.displayName, userId);
        },
        [rosterNamesById, endpoint]
    );

    useEffect(() => {
        setAttemptedUserIds((current) =>
            current.size ? new Set<string>() : current
        );
        setNamesById((current) => (Object.keys(current).length ? {} : current));
    }, [currentUserId, endpoint]);

    const missingKey = useMemo(() => {
        if (!normalizeUserId(currentUserId)) {
            return '';
        }
        const missing: string[] = [];
        const seen = new Set<string>();
        for (const row of rows) {
            const userId = normalizeUserId(row?.userId);
            if (!userId || seen.has(userId) || attemptedUserIds.has(userId)) {
                continue;
            }
            if (resolveSyncName(userId, row.displayName) || namesById[userId]) {
                continue;
            }
            seen.add(userId);
            missing.push(userId);
            if (missing.length >= LOOKUP_LIMIT) {
                break;
            }
        }
        return missing.join('\n');
    }, [currentUserId, rows, namesById, resolveSyncName, attemptedUserIds]);

    useEffect(() => {
        if (!missingKey) {
            return undefined;
        }
        const missing = missingKey.split('\n');

        const requestId = crypto.randomUUID();
        let active = true;
        let settled = false;
        void commands
            .appFriendLogNamesResolve({
                requestId,
                userIds: missing
            })
            .then((rows) => {
                if (!active) {
                    return;
                }
                settled = true;
                setAttemptedUserIds(
                    (current) =>
                        new Set([
                            ...current,
                            ...missing.filter((userId) =>
                                retainedUserIdsRef.current.has(userId)
                            )
                        ])
                );
                const resolved: Record<string, string> = {};
                for (const row of rows) {
                    if (retainedUserIdsRef.current.has(row.userId)) {
                        resolved[row.userId] = row.displayName;
                    }
                }
                if (Object.keys(resolved).length > 0) {
                    setNamesById((current) => ({ ...current, ...resolved }));
                }
            })
            .catch((error) => {
                console.debug(
                    '[friends] resolve friend log names failed:',
                    error
                );
            })
            .finally(() => {
                settled = true;
            });
        return () => {
            active = false;
            if (!settled) {
                void commands.appFriendLogNamesCancel(requestId);
            }
        };
    }, [missingKey, currentUserId, endpoint]);

    return useCallback(
        (row: FriendLogRow) => {
            const userId = normalizeUserId(row?.userId);
            const sync = resolveSyncName(userId, row.displayName);
            if (sync) {
                return sync;
            }
            if (userId && namesById[userId]) {
                return namesById[userId];
            }
            return UNKNOWN_FRIEND_LOG_DISPLAY_NAME;
        },
        [resolveSyncName, namesById]
    );
}
