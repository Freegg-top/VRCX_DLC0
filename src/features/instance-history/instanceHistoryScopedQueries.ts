import {
    commands,
    type InstanceHistoryEntryOutput,
    type InstanceHistoryQueryInput
} from '@/platform/tauri/bindings';
import {
    callWithOptionalOwnerScope,
    type ScopedCommand
} from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/**
 * 实例历史行查询（带数据范围）。
 *
 * 与仓储层 `gameLogRepository.getPreviousInstancesByUserId` 的差别只有一处：
 * 命令调用被 `callWithOptionalOwnerScope` 包了一层 —— 聚焦时把 `[focusedUserId]`
 * 作为末位 `ownerUserIds` 追加，聚合态被页面门挡住不会走到这里，
 * 单账号 / 总开关关时范围为 `null`（与不传参等价，零回归）。
 *
 * bindings 还没重生成：当前生成的包装函数会忽略这个多余实参（行为与今天一致），
 * 后端补齐末位可选参数并重生成 bindings 后自动生效。
 *
 * 归一化与仓储层保持一致（裁剪空白、limit 归零），避免两条路径行为漂移。
 */

// bindings 当前的签名还没有末位 `ownerUserIds`，直接传给 callWithOptionalOwnerScope
// 推不出参数元组（Args 会被推成 []）。这里做一次受控断言：重生成后签名一致，断言依然成立。
const instanceHistoryQueryCommand =
    commands.appInstanceHistoryQuery as ScopedCommand<
        [InstanceHistoryQueryInput],
        InstanceHistoryEntryOutput[]
    >;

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
        instanceHistoryQueryCommand,
        getOwnerDataScope(),
        {
            userId: normalizedUserId,
            dateFrom: dateFrom.trim(),
            dateTo: dateTo.trim(),
            limit: requestedLimit > 0 ? requestedLimit : 0
        }
    );
}
