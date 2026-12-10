/**
 * 侧栏账号区聚焦头像特效（任务 2）。
 *
 * 聚焦态的全部视觉指示都落在账号区头像上（视角条已删除）：
 * - 选中底：`--state-selected-surface`，画在头像外圈 4px 的光晕上；
 * - 2px accent 色环：`--primary`（本仓库的 accent 色，见 `--vrcx-0-resize-accent-active`）；
 * - 呼吸：scale 1.0 → 1.06 循环 2s；reducedMotionAndBlur 时静止，只保留色环 + 选中底。
 *
 * 色环用绝对定位的独立 span 画在头像自带槽位色环之外（按钮外扩 4px），
 * 不改动 AccountAvatar 自身的环，也不影响布局。
 */
export const ACCOUNT_FOCUS_BREATHE_CLASS_NAME =
    'animate-[account-focus-breathe_2s_ease-in-out_infinite] motion-reduce:animate-none';

/** 选中底 + 色环的承载元素标记（测试与调试用）。 */
export const ACCOUNT_FOCUS_RING_ATTRIBUTE = 'data-account-focus-ring';
