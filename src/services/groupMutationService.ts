import {
    commands,
    type GroupCalendarEventMutation,
    type GroupGalleryMutation,
    type GroupProfileUpdate,
    type GroupRoleMutation
} from '@/platform/tauri/bindings';
import { unwrapVrchatResponse } from '@/repositories/vrchatRequest';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';

/**
 * 群组管理类写命令（服务层）。
 *
 * 这一组命令原先散落在群组弹窗的 hook / 组件里直接调 `commands.*`，
 * 只有按钮级禁用、没有服务层兜底 —— 聚合态下漏网入口仍会以内部会话账号执行。
 * 这里统一补上与仓储层一致的拦截与动作身份：
 * - 聚合态（多账号 UI 可见且未聚焦）→ 抛「聚焦账号后可用」；
 * - 聚焦 / 单账号 → 放行，聚焦非活跃账号时带 `actingUserId` 以该账号执行。
 *
 * 返回值与原调用处一致（`unwrapVrchatResponse` 的结果），调用方无需改判断逻辑。
 */

function groupPath(groupId: string) {
    return `groups/${encodeURIComponent(groupId)}`;
}

function galleryPath(groupId: string) {
    return `${groupPath(groupId)}/galleries`;
}

function calendarPath(groupId: string) {
    return `calendar/${encodeURIComponent(groupId)}`;
}

/** 群组资料更新（改名称 / 简介 / 加入方式等）。 */
export async function updateGroupProfile({
    groupId,
    params
}: {
    groupId: string;
    params: GroupProfileUpdate;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupUpdate({
            groupId,
            params,
            ...actingUserIdFields(resolveActingUserId())
        }),
        groupPath(groupId)
    );
}

/** 删除群组。 */
export async function deleteGroup({ groupId }: { groupId: string }) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupDelete({
            groupId,
            ...actingUserIdFields(resolveActingUserId())
        }),
        groupPath(groupId)
    );
}

/** 新建群组角色。 */
export async function createGroupRole({
    groupId,
    params
}: {
    groupId: string;
    params: GroupRoleMutation;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupRoleCreate({
            groupId,
            params,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${groupPath(groupId)}/roles`
    );
}

/** 更新群组角色（含拖拽排序的 `order`）。 */
export async function updateGroupRole({
    groupId,
    roleId,
    params
}: {
    groupId: string;
    roleId: string;
    params: GroupRoleMutation;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupRoleUpdate({
            groupId,
            roleId,
            params,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${groupPath(groupId)}/roles/${encodeURIComponent(roleId)}`
    );
}

/** 删除群组角色。 */
export async function deleteGroupRole({
    groupId,
    roleId
}: {
    groupId: string;
    roleId: string;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupRoleDelete({
            groupId,
            roleId,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${groupPath(groupId)}/roles/${encodeURIComponent(roleId)}`
    );
}

/** 新建群组相册。 */
export async function createGroupGallery({
    groupId,
    params
}: {
    groupId: string;
    params: GroupGalleryMutation;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupGalleryCreate({
            groupId,
            params,
            ...actingUserIdFields(resolveActingUserId())
        }),
        galleryPath(groupId)
    );
}

/** 编辑群组相册。 */
export async function editGroupGallery({
    groupId,
    galleryId,
    params
}: {
    groupId: string;
    galleryId: string;
    params: GroupGalleryMutation;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupGalleryEdit({
            groupId,
            galleryId,
            params,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${galleryPath(groupId)}/${encodeURIComponent(galleryId)}`
    );
}

/** 删除群组相册。 */
export async function deleteGroupGallery({
    groupId,
    galleryId
}: {
    groupId: string;
    galleryId: string;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupGalleryDelete({
            groupId,
            galleryId,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${galleryPath(groupId)}/${encodeURIComponent(galleryId)}`
    );
}

/** 往群组相册里加图片（可能被管理员审核）。 */
export async function addGroupGalleryImage({
    groupId,
    galleryId,
    fileId
}: {
    groupId: string;
    galleryId: string;
    fileId: string;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse<{ approved?: boolean }>(
        await commands.appVrchatGroupGalleryImageAdd({
            groupId,
            galleryId,
            fileId,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${galleryPath(groupId)}/${encodeURIComponent(galleryId)}/images`
    );
}

/** 从群组相册里删图片。 */
export async function deleteGroupGalleryImage({
    groupId,
    galleryId,
    imageId
}: {
    groupId: string;
    galleryId: string;
    imageId: string;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatGroupGalleryImageDelete({
            groupId,
            galleryId,
            imageId,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${galleryPath(groupId)}/${encodeURIComponent(galleryId)}/images/${encodeURIComponent(imageId)}`
    );
}

/** 新建群组活动。 */
export async function createGroupEvent({
    groupId,
    event
}: {
    groupId: string;
    event: GroupCalendarEventMutation;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatToolsGroupEventCreate({
            groupId,
            event,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${calendarPath(groupId)}/event`
    );
}

/** 更新群组活动。 */
export async function updateGroupEvent({
    groupId,
    eventId,
    event
}: {
    groupId: string;
    eventId: string;
    event: GroupCalendarEventMutation;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatToolsGroupEventUpdate({
            groupId,
            eventId,
            event,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${calendarPath(groupId)}/${encodeURIComponent(eventId)}/event`
    );
}

/** 删除群组活动。 */
export async function deleteGroupEvent({
    groupId,
    eventId
}: {
    groupId: string;
    eventId: string;
}) {
    throwIfAccountBoundActionLocked();
    return unwrapVrchatResponse(
        await commands.appVrchatToolsGroupEventDelete({
            groupId,
            eventId,
            ...actingUserIdFields(resolveActingUserId())
        }),
        `${calendarPath(groupId)}/${encodeURIComponent(eventId)}`
    );
}
