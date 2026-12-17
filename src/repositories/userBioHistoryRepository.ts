import { commands, type UserBioHistoryRow } from '@/platform/tauri/bindings';

/** 后端把 limit 夹在 1..=200；资料页只看最近的变更，默认取 50 条。 */
const DEFAULT_BIO_HISTORY_LIMIT = 50;

/**
 * 某个玩家已记录的简介变更条数（后端按玩家统计，不受列表 limit 影响）。
 * 后端返回值理论上是非负整数；异常值（NaN / 负数）按 0 处理，行上不至于显示乱码。
 */
async function countUserBioHistory(userId: string): Promise<number> {
    const count = await commands.appUserBioHistoryCount(userId.trim());
    return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/**
 * 某个玩家的简介变更历史，后端按时间倒序返回（第一条是该玩家的基线记录）。
 * 不做缓存：资料页打开时读一次即可。
 */
async function listUserBioHistory(
    userId: string,
    limit = DEFAULT_BIO_HISTORY_LIMIT
): Promise<UserBioHistoryRow[]> {
    return commands.appUserBioHistoryList(userId.trim(), limit);
}

const userBioHistoryRepository = Object.freeze({
    countUserBioHistory,
    listUserBioHistory
});

export default userBioHistoryRepository;
