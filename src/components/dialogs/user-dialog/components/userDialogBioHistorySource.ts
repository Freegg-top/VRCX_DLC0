import type { UserBioHistoryRow } from '@/platform/tauri/bindings';
import selfProfileRepository from '@/repositories/selfProfileRepository';
import userBioHistoryRepository from '@/repositories/userBioHistoryRepository';

/**
 * 简介变更记录（自己的分表与按玩家分的表结构相同）。
 *
 * 两种来源的行字段完全一致，这里统一成一个类型，界面层不用关心读的是哪张表。
 */
export type UserDialogBioHistoryRow = UserBioHistoryRow;

/** 详情页一次取多少条；后端把 limit 夹在 1..=200。 */
export const BIO_HISTORY_LIST_LIMIT = 200;

/**
 * 读某个玩家的简介变更历史（后端按时间倒序返回，第一条是该玩家的基线记录）。
 *
 * 看自己资料时继续读自己的分表（与简介下方的历史卡片同一个来源），看别人时
 * 走按玩家分的表。
 */
export function loadBioHistoryRows(
    userId: string,
    isCurrentUser: boolean,
    limit = BIO_HISTORY_LIST_LIMIT
): Promise<UserDialogBioHistoryRow[]> {
    const normalizedUserId = userId.trim();
    return isCurrentUser
        ? selfProfileRepository.getSelfProfileBioHistory(
              normalizedUserId,
              limit
          )
        : userBioHistoryRepository.listUserBioHistory(normalizedUserId, limit);
}

/**
 * 读某个玩家已记录的简介变更条数。
 *
 * 按玩家分的表有专门的计数命令；自己的分表没有，只能取最大条数的列表用长度顶上
 * （自己的简介变更很稀疏，200 条的上限实际上够不到）。
 */
export async function loadBioHistoryCount(
    userId: string,
    isCurrentUser: boolean
): Promise<number> {
    if (!isCurrentUser) {
        return userBioHistoryRepository.countUserBioHistory(userId.trim());
    }
    const rows = await loadBioHistoryRows(userId, true);
    return rows.length;
}
