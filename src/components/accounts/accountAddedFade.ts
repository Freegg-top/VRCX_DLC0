/**
 * 新增账号头像的一次性淡入（设计稿 §7：120ms 淡入，无位移、无发光）。
 *
 * 淡入由「账号刚被添加」这一状态驱动，播放完由控制器清掉标记，
 * 因此同一个账号不会在后续重渲染里反复闪动。
 */
export const ACCOUNT_ADDED_FADE_MS = 120;

export const ACCOUNT_ADDED_FADE_CLASS_NAME =
    'animate-in fade-in-0 duration-[120ms] motion-reduce:animate-none';
