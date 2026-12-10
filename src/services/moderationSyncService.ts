import { commands } from '@/platform/tauri/bindings';
import type {
    ModerationSyncMutationInput as ModerationSyncUpdateInput,
    ModerationSyncMutationOutput as ModerationSyncUpdateResult,
    ModerationSyncRefreshOutput as ModerationSyncRefreshResult
} from '@/platform/tauri/bindings';

interface ModerationSyncRefreshInput {
    userId: string;
    endpoint?: string;
}

interface ModerationSyncChange {
    ownerUserId: string;
}

type ModerationSyncChangeListener = (change: ModerationSyncChange) => void;

const moderationSyncChangeListeners = new Set<ModerationSyncChangeListener>();

function publishModerationSyncChange(change: ModerationSyncChange): void {
    for (const listener of moderationSyncChangeListeners) {
        try {
            listener(change);
        } catch (error) {
            console.warn('Moderation sync change listener failed:', error);
        }
    }
}

export function subscribeModerationSyncChanges(
    listener: ModerationSyncChangeListener
): () => void {
    moderationSyncChangeListeners.add(listener);
    return () => {
        moderationSyncChangeListeners.delete(listener);
    };
}

export async function refreshModerationSync(
    input: ModerationSyncRefreshInput
): Promise<ModerationSyncRefreshResult> {
    const result = await commands.appModerationSyncRefresh(input);
    publishModerationSyncChange({ ownerUserId: result.userId });
    return result;
}

/**
 * 屏蔽 / 禁言等 moderation 变更（`appModerationSyncUpdate`）。
 *
 * `actingUserId` 由调用方显式传入（用户对话框的屏蔽 / 禁言 / 取消在聚焦非活跃
 * 账号时带身份）；这里不做统一解析 —— moderation 页的删除行读的是活跃账号的
 * 快照（`refreshModerationSync` 没有动作身份），必须留在主会话，
 * 否则会出现「看的是 A 的行、删的是 B 的屏蔽」。
 */
export async function updateModerationSync(
    input: ModerationSyncUpdateInput
): Promise<ModerationSyncUpdateResult> {
    const result = await commands.appModerationSyncUpdate(input);
    publishModerationSyncChange({
        ownerUserId: result.ownerUserId
    });
    return result;
}
