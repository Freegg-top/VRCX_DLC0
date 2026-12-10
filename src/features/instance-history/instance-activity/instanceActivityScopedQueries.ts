import {
    commands,
    type InstanceActivityRowOutput
} from '@/platform/tauri/bindings';
import type { InstanceActivityRow } from '@/repositories/instanceActivityRepository';
import {
    callWithOptionalOwnerScope,
    type ScopedCommand
} from '@/shared/accounts/ownerDataScope';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/**
 * 按日活动数据查询（带数据范围）。
 *
 * `appInstanceActivityDatesGet` / `appInstanceActivityRowsGet` 在仓储层
 * （instanceActivityRepository）里是无范围的调用；这里用
 * `callWithOptionalOwnerScope` 包一层：聚焦时把 `[focusedUserId]` 作为末位
 * `ownerUserIds` 追加，聚合态被页面门挡住不会走到这里，单账号 / 总开关关时
 * 范围为 `null`（与不传参等价，零回归）。
 *
 * bindings 还没重生成：当前生成的包装函数会忽略这个多余实参（行为与今天一致），
 * 后端补齐末位可选参数并重生成 bindings 后自动生效。
 *
 * 行归一化与仓储层保持一致（camelCase → snake_case），避免两条路径行为漂移。
 */
function normalizeInstanceActivityRow(
    row: InstanceActivityRowOutput
): InstanceActivityRow {
    return {
        id: row.id,
        created_at: row.createdAt,
        type: row.type,
        display_name: row.displayName,
        location: row.location,
        user_id: row.userId,
        time: row.time
    };
}

// bindings 当前的签名还没有末位 `ownerUserIds`，直接传给 callWithOptionalOwnerScope
// 推不出参数元组（Args 会被推成 []）。这里做一次受控断言：重生成后签名一致，断言依然成立。
const instanceActivityDatesCommand =
    commands.appInstanceActivityDatesGet as ScopedCommand<[string], string[]>;

const instanceActivityRowsCommand =
    commands.appInstanceActivityRowsGet as ScopedCommand<
        [string, string],
        InstanceActivityRowOutput[]
    >;

export async function queryInstanceActivityDates(
    userId: string
): Promise<string[]> {
    const normalizedUserId = userId.trim();
    if (!normalizedUserId) {
        return [];
    }

    const rows = await callWithOptionalOwnerScope(
        instanceActivityDatesCommand,
        getOwnerDataScope(),
        normalizedUserId
    );
    return rows.filter(Boolean);
}

export async function queryInstanceActivityRows(
    startDate: string,
    endDate: string
): Promise<InstanceActivityRow[]> {
    const rows = await callWithOptionalOwnerScope(
        instanceActivityRowsCommand,
        getOwnerDataScope(),
        startDate,
        endDate
    );

    return rows.map((row) => normalizeInstanceActivityRow(row));
}
