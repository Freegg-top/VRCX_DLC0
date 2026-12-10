import { commands, type GroupBanImportStatus } from '@/platform/tauri/bindings';
import { throwIfAccountBoundActionLocked } from '@/services/accountBoundActionGuard';
import {
    actingUserIdFields,
    resolveActingUserId
} from '@/services/actingIdentityService';

type GroupBanImportStatusListener = (status: GroupBanImportStatus) => void;

const listeners = new Set<GroupBanImportStatusListener>();

export function handleGroupBanImportStatusEvent(
    status: GroupBanImportStatus
): void {
    for (const listener of listeners) {
        listener(status);
    }
}

export function subscribeGroupBanImportStatus(
    listener: GroupBanImportStatusListener
): () => void {
    listeners.add(listener);
    return () => {
        listeners.delete(listener);
    };
}

export function isGroupBanImportActive(status: GroupBanImportStatus): boolean {
    return status.status === 'running' || status.status === 'cancelling';
}

export async function startGroupBanImport(
    groupId: string,
    userIds: string[]
): Promise<GroupBanImportStatus> {
    // 聚合态只读：批量封禁要用某个账号的管理权限。
    throwIfAccountBoundActionLocked();
    return commands.appGroupBanImportStart({
        groupId,
        userIds,
        ...actingUserIdFields(resolveActingUserId())
    });
}

export function getGroupBanImportStatus(): Promise<GroupBanImportStatus> {
    return commands.appGroupBanImportStatus();
}

export function cancelGroupBanImport(): Promise<GroupBanImportStatus> {
    return commands.appGroupBanImportCancel();
}
