import {
    commands,
    type InstanceHistoryEntryOutput,
    type InstanceHistoryQueryInput
} from '@/platform/tauri/bindings';
import { callWithOptionalOwnerScope } from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/**
 * 实例历史行查询（带数据范围）。
 *
 * 与仓储层 `gameLogRepository.getPreviousInstancesByUserId` 的差别只有一处：
 * 命令调用被 `callWithOptionalOwnerScope` 包了一层 —— 聚焦时把 `[focusedUserId]`
 * 作为末位 `ownerUserIds` 追加，聚合态被页面门挡住不会走到这里，
 * 单账号 / 总开关关时范围为 `null`（与不传参等价，零回归）。
 *
 * 归一化与仓储层保持一致（裁剪空白、limit 归零），避免两条路径行为漂移。
 */

export async function queryInstanceHistoryRows({
    userId,
    dateFrom = '',
    dateTo = '',
    limit = 0
}: InstanceHistoryQueryInput): Promise<InstanceHistoryEntryOutput[]> {
    const normalizedUserId = userId.trim();
    if (!normalizedUserId) {
        return [];
    }

    const requestedLimit = Number.isFinite(limit) ? Math.floor(limit) : 0;

    return callWithOptionalOwnerScope(
        commands.appInstanceHistoryQuery,
        getOwnerDataScope(),
        {
            userId: normalizedUserId,
            dateFrom: dateFrom.trim(),
            dateTo: dateTo.trim(),
            limit: requestedLimit > 0 ? requestedLimit : 0
        }
    );
}
