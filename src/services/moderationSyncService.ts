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

/**
 * 拉取某个账号的远端屏蔽 / 静音快照并写入该账号的本地分表。
 *
 * `actingUserId` 是命令的**末尾位置参数**（后端新增的可选动作身份）：
 * - `null` / 缺省 = 活跃会话（零回归）；
 * - 聚焦非活跃账号时传该账号 id —— 远端请求走它的隔离客户端，
 *   快照也写到它自己的 owner 分表（否则聚焦看的仍是活跃账号的名单）。
 *
 * `input` 本身**不能**带 actingUserId（Rust 侧 `deny_unknown_fields`）。
 */
export async function refreshModerationSync(
    input: ModerationSyncRefreshInput,
    actingUserId: string | null = null
): Promise<ModerationSyncRefreshResult> {
    // bindings 重生成前，当前包装只接收 `input`，多传的实参会被忽略（运行期无影响）。
    const result = await commands.appModerationSyncRefresh(input, actingUserId);
    publishModerationSyncChange({ ownerUserId: result.userId });
    return result;
}

/**
 * 屏蔽 / 禁言等 moderation 变更（`appModerationSyncUpdate`）。
 *
 * `actingUserId` 由调用方显式传入（用户对话框的屏蔽 / 禁言 / 取消与玩家管理页的
 * 删除行在聚焦非活跃账号时都带身份）；这里不做统一解析 —— 动作永远以「行所属
 * 账号」执行，解析不出归属的调用方直接不调用（绝不回落活跃账号）。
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
