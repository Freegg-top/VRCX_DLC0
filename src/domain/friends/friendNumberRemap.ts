/**
 * 好友序号「重编序号」（纯显示层）：
 *
 * 按 VRChat 官方好友号（friend_number，按加好友全局序）升序分配 1..N 的连续显示序号，
 * 官方号之间的空档会被填平（例如 1、4、9 → 1、2、3），但顺序完全跟随官方号的原始顺序，
 * 绝不按加好友时间或 friend log 日期重排
 * （原版实现曾用 friend log 日期参与排序导致顺序错乱，这里明确不引入任何日期输入）。
 * 无效、零、重复的官方号统一回退到按用户 ID 字典序做确定性平局处理。
 * 本函数只读输入，不写回任何好友数据。
 */

export type FriendNumberSourceRow = {
    id?: string | null;
    friendNumber?: number | string | null;
    $friendNumber?: number | string | null;
};

/** 解析单行的官方好友号：无效或小于等于 0 的值一律视为 0（参与平局回退排序）。 */
export function parseOfficialFriendNumber(
    friend: FriendNumberSourceRow | null | undefined
): number {
    if (!friend || typeof friend !== 'object') {
        return 0;
    }
    const raw = friend.$friendNumber ?? friend.friendNumber;
    const parsed = Number.parseInt(String(raw ?? 0), 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * 构建重编序号映射（用户 ID → 1..N）。
 *
 * 排序键：官方好友号升序；同为 0（无效/缺失）或号相同的行按用户 ID 字典序稳定排列。
 * 返回的 Map 不包含无 ID 的行；输入对象本身不会被修改。
 */
export function createRemappedFriendNumbers<T extends FriendNumberSourceRow>(
    friends: readonly T[]
): Map<string, number> {
    const rows: Array<{ id: string; friendNumber: number }> = [];
    for (const friend of friends) {
        const id = typeof friend?.id === 'string' ? friend.id.trim() : '';
        if (!id) {
            continue;
        }
        rows.push({
            id,
            friendNumber: parseOfficialFriendNumber(friend)
        });
    }

    // 仅按官方号排序，任何日期字段都不参与（顺序保真）。
    rows.sort((left, right) => {
        if (left.friendNumber !== right.friendNumber) {
            return left.friendNumber - right.friendNumber;
        }
        return left.id.localeCompare(right.id);
    });

    return new Map(rows.map((row, index) => [row.id, index + 1]));
}

/**
 * 读取某位好友在指定重编序号映射下的显示序号；
 * 未收录（不在好友列表或无 ID）时返回 0，由调用方决定是否回退显示官方号。
 */
export function getRemappedFriendNumber(
    remappedFriendNumbers: ReadonlyMap<string, number> | null | undefined,
    friendId: string | null | undefined
): number {
    const normalizedId = typeof friendId === 'string' ? friendId.trim() : '';
    if (!normalizedId || !remappedFriendNumbers) {
        return 0;
    }
    return remappedFriendNumbers.get(normalizedId) ?? 0;
}
