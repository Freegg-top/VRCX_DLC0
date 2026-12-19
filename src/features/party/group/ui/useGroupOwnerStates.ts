// 「这个群是不是我当群主」：按需查群资料里的 `ownerId`。
//
// 频道起始页与频道页都要判断「没有频道时谁能创建」：
//   - 查到 `ownerId` → 和当前登录账号比；
//   - 查不到（请求失败）→ 退回「总览里的权限是否包含管理权限」，再不行就当作未知，
//     界面照样给「创建频道」入口，由控制器用 VRChat 复核（不是群主会返回 `creator_not_owner`）。
// 只对「还没有频道」的群查，群多时也不会一次打一堆请求（并发 3 个）。

import { useEffect, useRef, useState } from 'react';

import { hasAnyGroupModerationPermission } from '@/components/dialogs/group-dialog/groupDialogUtils';
import groupProfileRepository from '@/repositories/groupProfileRepository';

export type GroupOwnerState = 'owner' | 'not_owner' | 'unknown';

/** 查到的群资料里界面要用的两样：名字与图标（创建频道时随请求上报）。 */
export type GroupOwnerProfile = {
    name: string;
    iconUrl: string | null;
};

export type GroupOwnerLookup = {
    states: Record<string, GroupOwnerState>;
    profiles: Record<string, GroupOwnerProfile>;
};

const CONCURRENCY = 3;

async function runPool<T>(
    items: readonly string[],
    worker: (item: string) => Promise<T>
): Promise<T[]> {
    const results: T[] = [];
    let cursor = 0;
    const runners = Array.from(
        { length: Math.min(CONCURRENCY, items.length) },
        async () => {
            while (cursor < items.length) {
                const index = cursor;
                cursor += 1;
                results.push(await worker(items[index]));
            }
        }
    );
    await Promise.all(runners);
    return results;
}

/**
 * 批量查群主状态。`groupIds` 要用 `useMemo` 稳住引用（effect 依赖它）。
 *
 * @param groupIds 需要判断的群（只传「还没有频道」的那些）。
 * @param currentUserId 当前登录的 VRChat 账号。
 * @param permissionsOf 总览里这个群的权限（查资料失败时用它兜底）。
 */
export function useGroupOwnerStates(
    groupIds: readonly string[],
    currentUserId: string | null,
    permissionsOf: (groupId: string) => readonly string[]
): GroupOwnerLookup {
    const [states, setStates] = useState<Record<string, GroupOwnerState>>({});
    const [profiles, setProfiles] = useState<Record<string, GroupOwnerProfile>>(
        {}
    );
    const requestedRef = useRef<Set<string>>(new Set());
    const permissionsRef = useRef(permissionsOf);

    useEffect(() => {
        permissionsRef.current = permissionsOf;
    });

    // 换账号后结论要重算（同一个群对另一个账号来说不是群主）。
    useEffect(() => {
        requestedRef.current = new Set();
        setStates({});
        setProfiles({});
    }, [currentUserId]);

    useEffect(() => {
        const pending = groupIds.filter(
            (groupId) => groupId && !requestedRef.current.has(groupId)
        );
        if (!pending.length) {
            return undefined;
        }
        for (const groupId of pending) {
            requestedRef.current.add(groupId);
        }
        let active = true;
        void runPool(pending, async (groupId) => {
            try {
                const profile = await groupProfileRepository.getGroupProfile({
                    groupId,
                    includeRoles: false
                });
                const ownerId = String(profile?.ownerId || '').trim();
                return {
                    groupId,
                    state: (!ownerId
                        ? 'unknown'
                        : ownerId === currentUserId
                          ? 'owner'
                          : 'not_owner') as GroupOwnerState,
                    profile: {
                        name: String(profile?.name || ''),
                        iconUrl: profile?.iconUrl
                            ? String(profile.iconUrl)
                            : null
                    }
                };
            } catch {
                const permissions = permissionsRef.current(groupId);
                return {
                    groupId,
                    state: (hasAnyGroupModerationPermission(permissions)
                        ? 'owner'
                        : 'unknown') as GroupOwnerState,
                    profile: null
                };
            }
        }).then((rows) => {
            if (!active) {
                return;
            }
            setStates((current) => {
                const next = { ...current };
                for (const row of rows) {
                    next[row.groupId] = row.state;
                }
                return next;
            });
            setProfiles((current) => {
                const next = { ...current };
                for (const row of rows) {
                    if (row.profile) {
                        next[row.groupId] = row.profile;
                    }
                }
                return next;
            });
        });
        return () => {
            active = false;
        };
    }, [groupIds, currentUserId]);

    return { states, profiles };
}
