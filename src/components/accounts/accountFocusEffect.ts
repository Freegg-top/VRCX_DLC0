/**
 * 侧栏账号区聚焦头像特效。
 *
 * 聚焦态的全部视觉指示都落在账号区头像上（视角条已删除）：
 * - 选中底：18% 的聚焦色，画在头像外圈 2px 的光晕上（`.account-focus-ring`）；
 * - 2px 聚焦色环：主题主色（社区主题 / 主题色），缺省用语义在线绿 —— 不用
 *   `--primary`（默认主题下是近黑 / 近白中性色，聚焦态几乎看不出来）；
 * - 呼吸：scale 1.0 → 1.08 循环 2.4s，叠加色环明暗脉冲（1 → 0.55）；
 *   `reducedMotionAndBlur` 偏好或系统 prefers-reduced-motion 时静止，
 *   只保留色环 + 选中底。
 *
 * 色环用绝对定位的独立 span 画在头像自带槽位色环之外（按钮外扩 4px），
 * 不改动 AccountAvatar 自身的环，也不影响布局。
 *
 * 几何预算（1rem = 16px）：头像 28px + 槽位色环 3px = 视觉 34px；
 * 聚焦环视觉 36px，呼吸峰值 36 × 1.08 = 38.88px。
 * 账号簇间距 12px（相邻头像峰值净空 40 − 19.44 − 17 ≈ 3.56px ≥ 2px），
 * rail 宽 40px（峰值 38.88px 不被裁切）。
 */

/** 聚焦头像按钮的呼吸（scale 1.0 → 1.08 / 2.4s）。 */
export const ACCOUNT_FOCUS_BREATHE_CLASS_NAME =
    'animate-[account-focus-breathe_2.4s_ease-in-out_infinite] motion-reduce:animate-none';

/** 聚焦色环的明暗脉冲（与呼吸同周期，峰值时降到 55% 不透明度）。 */
export const ACCOUNT_FOCUS_RING_PULSE_CLASS_NAME =
    'animate-[account-focus-ring-pulse_2.4s_ease-in-out_infinite] motion-reduce:animate-none';

/** 选中底 + 色环的承载元素标记（测试与调试用）。 */
export const ACCOUNT_FOCUS_RING_ATTRIBUTE = 'data-account-focus-ring';

/** 选中底 + 色环的样式类（颜色定义在 globals.css 的 `.account-focus-ring`）。 */
export const ACCOUNT_FOCUS_RING_CLASS_NAME = 'account-focus-ring';
