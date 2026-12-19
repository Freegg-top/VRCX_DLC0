// 放映厅页面的配色与几个共用的类名。
//
// 放映厅是「暗场」：不管应用是什么主题，这一页都按示意图用深色底 + 粉色强调。
// 变量挂在页面根元素的内联 style 上（见 `CinemaPage`），类名里用 Tailwind 的
// `(--变量名)` 写法消费，不额外开 CSS 文件。

import type { CSSProperties } from 'react';

export const CINEMA_THEME_VARS = {
    '--cinema-bg': '#0a0a0a',
    '--cinema-top': '#0d0d0d',
    '--cinema-bar': '#0e0e0e',
    '--cinema-chat': '#111111',
    '--cinema-line': 'rgba(255, 255, 255, 0.08)',
    '--cinema-line-soft': 'rgba(255, 255, 255, 0.05)',
    '--cinema-fill': 'rgba(255, 255, 255, 0.05)',
    '--cinema-fill-hover': 'rgba(255, 255, 255, 0.09)',
    '--cinema-text': '#ededed',
    '--cinema-text-2': '#9b9b9b',
    '--cinema-text-3': '#6b6b6b',
    '--cinema-pink': '#fb7299',
    '--cinema-green': '#22c55e',
    '--cinema-amber': '#f59e0b',
    '--cinema-blue': '#4f8cff'
} as CSSProperties;

/** 描边小按钮（26px 高）：邀请好友、清单里的「清空」等。 */
export const CINEMA_OUTLINE_BUTTON_CLASS =
    'inline-flex h-[26px] shrink-0 items-center gap-1.5 rounded-[6px] border border-white/14 bg-transparent px-2.5 text-xs whitespace-nowrap text-[#dcdcdc] transition-colors outline-none hover:bg-white/6 focus-visible:ring-2 focus-visible:ring-white/40 disabled:pointer-events-none disabled:opacity-40';

/** 方形小图标按钮（26px）：聊天开关、更多。 */
export const CINEMA_ICON_BUTTON_CLASS =
    'inline-flex size-[26px] shrink-0 items-center justify-center rounded-[6px] text-[#a6a6a6] transition-colors outline-none hover:bg-white/6 hover:text-white focus-visible:ring-2 focus-visible:ring-white/40 aria-expanded:bg-[rgba(79,140,255,0.14)] aria-expanded:text-[#8fb4ff]';

/** 状态圆点：绿 = 已同步，琥珀 = 没跟上。 */
export const CINEMA_DOT_CLASS = 'size-1.5 shrink-0 rounded-full';

/** 参加者头像的底色（没有头像时显示名字的第一个字）。 */
export const CINEMA_AVATAR_TONES = [
    'bg-gradient-to-br from-[#4f8cff] to-[#7b5cff]',
    'bg-gradient-to-br from-[#f59e0b] to-[#ef4444]',
    'bg-gradient-to-br from-[#84cc16] to-[#22c55e]',
    'bg-gradient-to-br from-[#6366f1] to-[#1e3a8a]',
    'bg-gradient-to-br from-[#ec4899] to-[#7c3aed]'
] as const;

/** 按 user_id 挑一个稳定的头像底色。 */
export function cinemaAvatarTone(userId: string): string {
    let hash = 0;
    for (let index = 0; index < userId.length; index++) {
        hash = (hash * 31 + userId.charCodeAt(index)) % 9973;
    }
    return CINEMA_AVATAR_TONES[hash % CINEMA_AVATAR_TONES.length];
}
