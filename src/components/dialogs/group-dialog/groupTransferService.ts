import type { GroupMemberRow } from '@/domain/entities/group';
import { commands } from '@/platform/tauri/bindings';
import { responseRows } from '@/repositories/group-profile/shared';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';

import { GROUP_TRANSFER_SEARCH_PAGE_SIZE } from './groupTransferModel';

/**
 * 群组转让命令封装。
 *
 * 契约（后端已就绪）：
 * - `appVrchatGroupTransferCheck` / `appVrchatGroupTransfer` /
 *   `appVrchatGroupTransferCancel` 的动作身份走**命令尾参** `actingUserId`
 *   （`resolveActingUserId() ?? null`：null = 主会话）。
 * - 成员搜索 `appVrchatGroupMembersSearch` 的动作身份在 input 里，
 *   既有仓储封装 `groupProfileRepository.getGroupMembersSearch` 不带身份，
 *   转让链路必须全程以同一账号执行，所以这里直接调命令（只读复用 bindings）。
 *
 * 写操作（发起 / 取消）与可行性检查都要落到某个账号的群主身份上：
 * 聚合态一律在服务层再拦一道（UI 入口已禁用 + 提示）。
 */

function groupPath(groupId: string) {
    return `groups/${encodeURIComponent(groupId)}`;
}

function transferPath(groupId: string) {
    return `${groupPath(groupId)}/transfer`;
}

function requireGroupId(groupId: string) {
    const normalized = groupId.trim();
    if (!normalized) {
        throw new Error('Group transfer requires a group id.');
    }
    return normalized;
}

function requireTransferTargetId(transferTargetId: string) {
    const normalized = transferTargetId.trim();
    if (!normalized) {
        throw new Error('Group transfer requires a transfer target id.');
    }
    return normalized;
}

/** 成员搜索（只读；n=100 / offset=0，与旧版一致）。 */
export async function searchGroupTransferCandidates({
    groupId,
    query
}: {
    groupId: string;
    query: string;
}): Promise<GroupMemberRow[]> {
    const normalizedGroupId = requireGroupId(groupId);
    const response = unwrapVrchatResponse<unknown>(
        await commands.appVrchatGroupMembersSearch({
            groupId: normalizedGroupId,
            n: GROUP_TRANSFER_SEARCH_PAGE_SIZE,
            offset: 0,
            query: query.trim(),
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${groupPath(normalizedGroupId)}/members/search`
    );
    return responseRows<GroupMemberRow>(response.json, 'results');
}

/** 转让可行性检查（原始 JSON，交给 parseGroupTransferRequirements）。 */
export async function checkGroupTransfer({
    groupId,
    transferTargetId
}: {
    groupId: string;
    transferTargetId: string;
}): Promise<unknown> {
    // 聚合态只读：可行性检查要以某个账号的群主身份查。
    throwIfAccountBoundActionLocked();
    const normalizedGroupId = requireGroupId(groupId);
    const normalizedTargetId = requireTransferTargetId(transferTargetId);
    const response = unwrapVrchatResponse<unknown>(
        await commands.appVrchatGroupTransferCheck(
            {
                groupId: normalizedGroupId,
                transferTargetId: normalizedTargetId
            },
            resolveActingUserId() ?? null
        ),
        transferPath(normalizedGroupId)
    );
    return response.json;
}

/** 发起转让（写，不可逆 —— 调用方必须先二次确认）。 */
export async function requestGroupTransfer({
    groupId,
    transferTargetId
}: {
    groupId: string;
    transferTargetId: string;
}) {
    // 聚合态只读：转让要交出某个账号的群主身份。
    throwIfAccountBoundActionLocked();
    const normalizedGroupId = requireGroupId(groupId);
    const normalizedTargetId = requireTransferTargetId(transferTargetId);
    return unwrapVrchatResponse<unknown>(
        await commands.appVrchatGroupTransfer(
            {
                groupId: normalizedGroupId,
                transferTargetId: normalizedTargetId
            },
            resolveActingUserId() ?? null
        ),
        transferPath(normalizedGroupId)
    );
}

/** 取消进行中的转让（写）。 */
export async function cancelGroupTransfer({ groupId }: { groupId: string }) {
    // 聚合态只读：取消转让要撤回某个账号发出的请求。
    throwIfAccountBoundActionLocked();
    const normalizedGroupId = requireGroupId(groupId);
    return unwrapVrchatResponse<unknown>(
        await commands.appVrchatGroupTransferCancel(
            { groupId: normalizedGroupId },
            resolveActingUserId() ?? null
        ),
        transferPath(normalizedGroupId)
    );
}
