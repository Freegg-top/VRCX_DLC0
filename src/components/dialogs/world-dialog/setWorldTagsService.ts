import { commands } from '@/platform/tauri/bindings';
import type { WorldTagsUpdateInput } from '@/platform/tauri/bindings';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { resolveActingUserId } from '@/services/actingIdentityService';

/**
 * 设置世界标签命令封装。
 *
 * 契约（后端已就绪）：`appVrchatWorldTagsSet(input, actingUserId)` →
 * `{ tags, disabledPropAbilities, response: { status, data } }`。
 * 标签合成按旧版规则在后端完成（未知标签原样保留、顺序稳定），
 * 前端只负责把表单值传过去并展示返回结果。
 *
 * 动作身份走命令尾参 `resolveActingUserId() ?? null`（null = 主会话）。
 * 写操作是账号维度：聚合态由 `throwIfAccountBoundActionLocked()` 兜底拦截。
 */
export async function saveWorldTags(input: WorldTagsUpdateInput): Promise<{
    tags: string[];
    disabledPropAbilities: string[];
}> {
    throwIfAccountBoundActionLocked();
    const worldId = String(input.worldId ?? '').trim();
    if (!worldId) {
        throw new Error('World tags require a world id.');
    }
    const output = await commands.appVrchatWorldTagsSet(
        { ...input, worldId },
        resolveActingUserId() ?? null
    );
    // 非 2xx：按后端原文抛错（调用方用 actionErrorTitle 透出）。
    unwrapVrchatResponse(output.response, `worlds/${worldId}`);
    return {
        tags: output.tags,
        disabledPropAbilities: output.disabledPropAbilities
    };
}
