import { commands } from '@/platform/tauri/bindings';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import { resolveActingUserId } from '@/services/actingIdentityService';

import type { InstanceAnnouncementParams } from './instanceAnnouncementModel';

/**
 * 房间公告命令封装。
 *
 * 契约（后端已就绪）：`appVrchatInstanceAnnounce({ location, params }, actingUserId)`，
 * 动作身份走**命令尾参**（`resolveActingUserId() ?? null`：null = 主会话）。
 * `params.message` 为空后端会报错；`params.title` 缺省后端用 `Instance Announcement`。
 */
export async function sendInstanceAnnouncement({
    location,
    params
}: {
    location: string;
    params: InstanceAnnouncementParams;
}) {
    // 聚合态只读：发公告要以某个账号在房间内的身份发出。
    throwIfAccountBoundActionLocked();
    const normalizedLocation = location.trim();
    if (!normalizedLocation) {
        throw new Error('Instance announcement requires a location.');
    }
    return unwrapVrchatResponse<unknown>(
        await commands.appVrchatInstanceAnnounce(
            { location: normalizedLocation, params },
            resolveActingUserId() ?? null
        ),
        `instances/${normalizedLocation}/announce`
    );
}
