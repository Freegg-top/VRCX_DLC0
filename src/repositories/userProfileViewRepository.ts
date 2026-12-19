import {
    commands,
    type UserProfileViewRecord
} from '@/platform/tauri/bindings';

/**
 * 记一次「打开了这个玩家的资料页」：后端把浏览次数 + 1 并更新最近查看时间，
 * 返回记录后的结果（空 id 后端返回 null）。
 *
 * 不做缓存：资料页打开时记一次即可。抛错由调用方按「不可用」处理（那一行不显示）。
 */
async function recordProfileView(
    userId: string
): Promise<UserProfileViewRecord | null> {
    return commands.appUserProfileViewRecord(userId.trim());
}

/** 只读查询某个玩家已记录的浏览记录（不计数）。 */
async function getProfileView(
    userId: string
): Promise<UserProfileViewRecord | null> {
    return commands.appUserProfileViewGet(userId.trim());
}

const userProfileViewRepository = Object.freeze({
    recordProfileView,
    getProfileView
});

export default userProfileViewRepository;
