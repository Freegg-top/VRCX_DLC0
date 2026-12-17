/**
 * 把一次成功的解析写进「解析历史」。
 *
 * 写历史只是留个记录，失败（数据库忙、程序未就绪）也不该影响用户看解析结果，
 * 所以这里吞掉错误。
 */

import {
    upsertHistory,
    type ParseHistoryUpsert
} from './mediaTransferRepository';

export function recordParseHistory(row: ParseHistoryUpsert): void {
    void upsertHistory(row).catch(() => {
        // 静默失败：历史页刷新时自然看不到这一条。
    });
}
