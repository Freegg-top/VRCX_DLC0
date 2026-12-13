import userProfileRepository from '@/repositories/userProfileRepository';

import { commands } from '../bindings';
import { useMobileFriendDetailStore } from '../state/mobileFriendDetailStore';

/**
 * 好友资料页的补充数据加载（只读）。
 *
 * - 远端档案：与桌面资料卡同一个仓库（`userProfileRepository.getUserProfile`，
 *   `dialog: true` + `isFriend: true`），命令 `app__vrchat_user_get` 在移动命令面里；
 * - 本地简介：与桌面好友列表同一张表（`app__friend_profile_bio_list`，按账号整表读一次）。
 *
 * 两路都做了去重：同一用户并发只发一次请求，TTL 内不重复请求。
 */

const PROFILE_TTL_MS = 60 * 1000;
const BIO_TTL_MS = 5 * 60 * 1000;

const profileInFlight = new Map<string, Promise<void>>();
let bioInFlight: Promise<void> | null = null;

function loadProfile(
    userId: string,
    force: boolean,
    isFriend: boolean
): Promise<void> {
    const store = useMobileFriendDetailStore.getState();
    const entry = store.entriesById[userId];
    const fresh =
        entry &&
        entry.profileFetchedAt > 0 &&
        Date.now() - entry.profileFetchedAt < PROFILE_TTL_MS;
    if (!force && fresh) {
        return Promise.resolve();
    }
    const existing = profileInFlight.get(userId);
    if (existing) {
        return existing;
    }

    store.setProfileLoading(userId);
    const task = (async () => {
        try {
            const profile = await userProfileRepository.getUserProfile({
                userId,
                force,
                dialog: true,
                // 名册里没有的人按「非好友」取：后端据此选 LiveNonFriend 查询类型
                // （`dialog: true` 时以资料卡为准，`isFriend` 只影响缓存 / 名册补写口径）。
                isFriend
            });
            useMobileFriendDetailStore
                .getState()
                .setProfile(
                    userId,
                    profile as unknown as Record<string, unknown>
                );
        } catch (error) {
            console.debug(
                '[mobile-friends] load friend profile failed:',
                error
            );
            useMobileFriendDetailStore.getState().setProfileError(userId);
        } finally {
            profileInFlight.delete(userId);
        }
    })();
    profileInFlight.set(userId, task);
    return task;
}

function loadBios(ownerUserId: string, force: boolean): Promise<void> {
    if (!ownerUserId) {
        return Promise.resolve();
    }
    const store = useMobileFriendDetailStore.getState();
    const fresh =
        store.bioOwnerUserId === ownerUserId &&
        store.bioFetchedAt > 0 &&
        Date.now() - store.bioFetchedAt < BIO_TTL_MS;
    if (!force && fresh) {
        return Promise.resolve();
    }
    if (bioInFlight) {
        return bioInFlight;
    }

    bioInFlight = (async () => {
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
            console.debug('[mobile-friends] load friend bios failed:', error);
        } finally {
            bioInFlight = null;
        }
    })();
    return bioInFlight;
}

/**
 * 进入资料页时调用（幂等）；`force` 用于用户主动刷新。
 * `isFriend` 传名册里有没有这个人（搜索结果里的非好友走同一套拉取）。
 */
export function loadMobileFriendDetail(
    userId: string,
    ownerUserId: string,
    {
        force = false,
        isFriend = true
    }: { force?: boolean; isFriend?: boolean } = {}
): void {
    if (!userId) {
        return;
    }
    void loadProfile(userId, force, isFriend);
    void loadBios(ownerUserId, force);
}
