import type { LoadStatus } from '@/domain/shared/types';
import type { RemoteModerationRow } from '@/platform/tauri/bindings';

export type ModerationLoadStatus = LoadStatus;

/**
 * 表格行 = 远端 `playerModerations` 行（block / unblock / mute / unmute /
 * interactOn / interactOff / muteChat / unmuteChat 八种类型全保留）。
 *
 * 远端刷新失败时才回落到本地分表快照（`buildModerationRows`），字段结构一致。
 */
export type ModerationRow = RemoteModerationRow;

export type ModerationUserTarget = {
    userId?: string;
    title?: string;
};

export type DeleteModerationOptions = {
    skipConfirm?: boolean;
};
