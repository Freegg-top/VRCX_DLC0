import { useEffect } from 'react';

import userProfileRepository from '@/repositories/userProfileRepository';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';

import { commands } from '../../bindings';
import { loadMobileFriendDetail } from '../../runtime/mobileFriendDetailController';
import {
    useMobileFriendDetailStore,
    type MobileFriendDetailEntry
} from '../../state/mobileFriendDetailStore';

/**
 * 资料页的「远端档案 + 本地简介表」加载（按行归属账号取数）。
 *
 * 两条路径：
 *
 * - **主会话**（单账号 / 聚焦活跃账号 / 非好友，没有可用的行归属身份）：
 *   原样交给 `loadMobileFriendDetail` —— 与今天逐字节一致（去重 / TTL 都在控制器里）；
 * - **动作身份**（聚合态这一行的 owner / 聚焦副号）：
 *   `app__vrchat_user_get` 带上 `actingUserId`，用那个账号的隔离客户端取
 *   （后端保证只读：不写主会话的 user query cache / user facts）；
 *   本地简介表 `app__friend_profile_bio_list` 本来就按 owner 读，同样按 owner 取。
 *
 * 动作身份路径不写主会话缓存，所以同一页重复打开会真的再打一次 API：
 * 这里沿用控制器同一套策略（60 秒 TTL + 并发去重），不额外加本地缓存。
 */

const PROFILE_TTL_MS = 60 * 1000;
const BIO_TTL_MS = 5 * 60 * 1000;

const EMPTY_ENTRY: MobileFriendDetailEntry = {
    profileStatus: 'idle',
    profile: null,
    profileFetchedAt: 0,
    bio: null
};

/** 动作身份路径的并发去重：同一「用户 + 身份」只发一次请求。 */
const actingProfileInFlight = new Map<string, Promise<void>>();
let actingBioInFlight: Promise<void> | null = null;

async function loadActingProfile(
    userId: string,
    actingUserId: string,
    isFriend: boolean
): Promise<void> {
    const store = useMobileFriendDetailStore.getState();
    const entry = store.entriesById[userId];
    const fresh =
        entry &&
        entry.profileFetchedAt > 0 &&
        Date.now() - entry.profileFetchedAt < PROFILE_TTL_MS;
    if (fresh) {
        return;
    }
    const key = `${userId}::${actingUserId}`;
    const existing = actingProfileInFlight.get(key);
    if (existing) {
        return existing;
    }

    store.setProfileLoading(userId);
    const task = (async () => {
        try {
            const response = await commands.appVrchatUserGet({
                userId,
                force: false,
                dialog: true,
                isFriend,
                actingUserId
            });
            const json = unwrapVrchatResponse(response, `users/${userId}`, {
                fallbackMessage: 'VRChat user request failed'
            }).json;
            const profile = userProfileRepository.normalize(json);
            useMobileFriendDetailStore
                .getState()
                .setProfile(
                    userId,
                    profile as unknown as Record<string, unknown>
                );
        } catch (error) {
            console.debug(
                '[mobile-profile] acting profile load failed:',
                error
            );
            useMobileFriendDetailStore.getState().setProfileError(userId);
        } finally {
            actingProfileInFlight.delete(key);
        }
    })();
    actingProfileInFlight.set(key, task);
    return task;
}

async function loadOwnerBios(ownerUserId: string): Promise<void> {
    if (!ownerUserId) {
        return;
    }
    const store = useMobileFriendDetailStore.getState();
    const fresh =
        store.bioOwnerUserId === ownerUserId &&
        store.bioFetchedAt > 0 &&
        Date.now() - store.bioFetchedAt < BIO_TTL_MS;
    if (fresh) {
        return;
    }
    if (actingBioInFlight) {
        return actingBioInFlight;
    }

    actingBioInFlight = (async () => {
        try {
            const rows = await commands.appFriendProfileBioList(ownerUserId);
            const biosById: Record<
                string,
                { bio: string; bioLinks: string[] }
            > = {};
            for (const row of rows ?? []) {
                const userId = String(row?.userId ?? '').trim();
                if (!userId) {
                    continue;
                }
                biosById[userId] = {
                    bio: String(row.bio ?? ''),
                    bioLinks: Array.isArray(row.bioLinks)
                        ? row.bioLinks.map((link) => String(link))
                        : []
                };
            }
            useMobileFriendDetailStore
                .getState()
                .setBios(ownerUserId, biosById);
        } catch (error) {
            console.debug('[mobile-profile] owner bio list failed:', error);
        } finally {
            actingBioInFlight = null;
        }
    })();
    return actingBioInFlight;
}

export function useProfileRemoteDetail({
    userId,
    ownerUserId,
    actingUserId,
    isFriend,
    enabled = true
}: {
    userId: string;
    /** 本地简介表的 owner（行归属账号 / 聚焦账号 / 当前会话账号）。 */
    ownerUserId: string;
    /** 远端档案的动作身份；null = 主会话（零回归）。 */
    actingUserId: string | null;
    isFriend: boolean;
    /** false = 不取数（拿不到行归属账号时整页拒绝，一个命令都不发）。 */
    enabled?: boolean;
}): MobileFriendDetailEntry {
    const entry = useMobileFriendDetailStore((state) =>
        userId ? (state.entriesById[userId] ?? EMPTY_ENTRY) : EMPTY_ENTRY
    );

    useEffect(() => {
        if (!enabled || !userId) {
            return;
        }
        if (!actingUserId) {
            loadMobileFriendDetail(userId, ownerUserId, { isFriend });
            return;
        }
        void loadActingProfile(userId, actingUserId, isFriend);
        void loadOwnerBios(ownerUserId);
    }, [actingUserId, enabled, isFriend, ownerUserId, userId]);

    return entry;
}

/** 测试用：清掉动作身份路径的并发记忆。 */
export function resetProfileRemoteDetailInFlight(): void {
    actingProfileInFlight.clear();
    actingBioInFlight = null;
}
