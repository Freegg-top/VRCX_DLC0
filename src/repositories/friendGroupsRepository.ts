/**
 * 「群组中的好友」数据层。
 *
 * 旧版（VRCX_DLC）用按账号前缀分表的 SQLite 表 `{prefix}_friend_group_snapshot`
 * （user_id, group_ids, updated_at；group_ids 存 `[{id, name}]` 的 JSON），
 * 由 groupChangeCoordinator 的后台轮询写入，前端只读快照重建列表。
 *
 * 本版命令链与 friend-network 同款：persistence → outbound-adapters::LocalDataStore
 * → runtime-host-desktop → src-tauri command；owner 由后端从活跃会话推导，
 * 前端不传 owner。命令失败时由调用方降级（读失败 → 空态，存失败 →
 * 仅本次会话），不崩页面。
 *
 * 多账号（第二波）：读快照命令带可选 `ownerUserIds`（聚焦单账号 / 聚合全部），
 * 单账号 / 总开关关时不传参数；写快照仍是单账号写，保持不传。
 */
import { commands } from '@/platform/tauri/bindings';
import { callWithOwnerScope } from '@/shared/accounts/ownerDataScope';
import { isRecord } from '@/shared/utils/record';
import { getOwnerDataScope } from '@/state/ownerDataScope';

/** 快照里的一个群组：id 必填，name 允许为空（读侧用 id 兜底显示）。 */
export type FriendGroupRef = {
    id: string;
    name: string;
};

/** 某位好友的群组快照（一位好友一行）。 */
export type FriendGroupSnapshotRow = {
    userId: string;
    groups: FriendGroupRef[];
    /** 后端写入的 ISO-8601 时间戳。 */
    updatedAt: string;
};

export type FriendGroupSnapshotSaveInput = {
    userId: string;
    groups: readonly FriendGroupRef[];
};

function text(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

/**
 * 兼容两种落库形态：旧版的 `[{id, name}]` 对象数组，以及只有 id 的
 * `["grp_x", ...]` 字符串数组（主会话若按最简签名实现也能读）。
 */
function normalizeGroupRef(value: unknown): FriendGroupRef | null {
    if (typeof value === 'string') {
        const id = value.trim();
        return id ? { id, name: '' } : null;
    }
    if (!isRecord(value)) {
        return null;
    }
    const id = (text(value.id) || text(value.groupId)).trim();
    if (!id) {
        return null;
    }
    return { id, name: text(value.name).trim() };
}

function normalizeGroups(value: unknown): FriendGroupRef[] {
    if (!Array.isArray(value)) {
        return [];
    }
    const seen = new Set<string>();
    const groups: FriendGroupRef[] = [];
    for (const entry of value) {
        const ref = normalizeGroupRef(entry);
        if (!ref || seen.has(ref.id)) {
            continue;
        }
        seen.add(ref.id);
        groups.push(ref);
    }
    return groups;
}

function normalizeRow(value: unknown): FriendGroupSnapshotRow | null {
    if (!isRecord(value)) {
        return null;
    }
    const userId = text(value.userId).trim();
    if (!userId) {
        return null;
    }
    return {
        userId,
        groups: normalizeGroups(value.groups ?? value.groupIds),
        updatedAt: text(value.updatedAt)
    };
}

/** 读取当前账号全部好友的群组快照（owner 由后端推导）。 */
async function getSnapshots(): Promise<FriendGroupSnapshotRow[]> {
    const rows: unknown = await callWithOwnerScope(
        commands.appFriendGroupsSnapshotGet,
        getOwnerDataScope()
    );
    if (!Array.isArray(rows)) {
        return [];
    }
    return rows
        .map(normalizeRow)
        .filter((row): row is FriendGroupSnapshotRow => row !== null);
}

/** 覆盖写入一位好友的群组快照；`updatedAt` 由后端写入。 */
async function saveSnapshot(
    input: FriendGroupSnapshotSaveInput
): Promise<void> {
    const userId = input.userId.trim();
    if (!userId) {
        return;
    }
    // 快照写归属账号：聚焦时写该账号，聚合/单账号缺省（活跃会话）。
    const scope = getOwnerDataScope();
    await commands.appFriendGroupsSnapshotSave(
        {
            userId,
            groups: normalizeGroups(input.groups)
        },
        scope && scope.length === 1 ? scope[0] : null
    );
}

const friendGroupsRepository = Object.freeze({
    getSnapshots,
    saveSnapshot
});

export default friendGroupsRepository;
