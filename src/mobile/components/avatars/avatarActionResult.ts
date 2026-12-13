import type { MobileAvatarRecord } from './avatarRecord';

/**
 * 模型页动作的返回形状（两个控制器 + 共用组件都按这一份）。
 *
 * - `host-unavailable`：浏览器预览 / 没有 Tauri 宿主；
 * - `locked`：聚合态 / 没有确定的取数账号 —— 绝不发命令，也不回退到当前会话账号；
 * - `invalid-id`：行没有可用的模型 id；
 * - `stale`：命令飞行期间换了账号 / 视角，结果作废（界面不提示，桌面同口径）；
 * - `failed`：命令本身失败，`detail` 是后端原始文案（界面只放在「查看详情」里）。
 */
export type MobileAvatarActionFailureReason =
    | 'host-unavailable'
    | 'locked'
    | 'invalid-id'
    | 'stale'
    | 'failed';

export type MobileAvatarActionResult =
    | { ok: true }
    | { ok: false; reason: MobileAvatarActionFailureReason; detail: string };

/** 本地备注读取结果。 */
export type MobileAvatarMemoResult =
    | { ok: true; memo: string; editedAt: string }
    | { ok: false; reason: MobileAvatarActionFailureReason; detail: string };

/** 模型详情读取结果（`record` 为空 = 后端没有这条记录）。 */
export type MobileAvatarDetailResult =
    | { ok: true; record: MobileAvatarRecord | null }
    | { ok: false; reason: MobileAvatarActionFailureReason; detail: string };
