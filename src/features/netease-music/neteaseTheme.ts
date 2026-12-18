// 网易云页面范围内的设计变量与几个共用的类名。
//
// 版式参照网易云客户端（左侧栏 + 顶栏 + 内容区 + 底部播放条），强调色固定为网易云红；
// 底色、文字色都映射到应用自己的主题 token，所以换了应用主题 / 明暗模式，页面跟着走。
//
// 变量挂在页面根元素的内联 style 上（见 `NeteaseShell`），类名里用 Tailwind 的
// `(--变量名)` 写法消费，不额外开 CSS 文件。

import type { CSSProperties } from 'react';

export const NETEASE_ACCENT = '#ec4141';

export const NETEASE_THEME_VARS = {
    // 网易云红：选中项、播放按钮、进度条、正在播放的歌名
    '--ne-accent': NETEASE_ACCENT,
    '--ne-accent-strong': '#c62f2f',
    '--ne-accent-soft': 'color-mix(in oklab, #ec4141 12%, transparent)',
    '--ne-accent-text': NETEASE_ACCENT,
    // VIP、试听等标签用的金色
    '--ne-vip': '#c79a45',
    // 侧栏比内容区略深一层；内容区就是页面底色
    '--ne-sidebar':
        'color-mix(in oklab, var(--foreground) 5%, var(--background))',
    '--ne-sidebar-hover':
        'color-mix(in oklab, var(--foreground) 10%, var(--background))',
    '--ne-content': 'var(--background)',
    '--ne-card': 'color-mix(in oklab, var(--foreground) 4%, transparent)',
    '--ne-card-hover': 'color-mix(in oklab, var(--foreground) 8%, transparent)',
    '--ne-border': 'color-mix(in oklab, var(--foreground) 10%, transparent)',
    '--ne-text': 'var(--foreground)',
    '--ne-text-2': 'var(--muted-foreground)',
    '--ne-text-3':
        'color-mix(in oklab, var(--muted-foreground) 70%, transparent)',
    // 圆角：卡片 12、封面 10、按钮 8、标签与搜索框用胶囊
    '--ne-radius-card': '12px',
    '--ne-radius-cover': '10px',
    '--ne-radius-control': '8px',
    '--ne-radius-pill': '9999px',
    '--ne-shadow-card':
        '0 4px 12px -2px rgb(0 0 0 / 0.10), 0 2px 4px -2px rgb(0 0 0 / 0.06)',
    '--ne-shadow-bar': '0 -6px 18px -8px rgb(0 0 0 / 0.18)',
    // 版式尺寸
    '--ne-sidebar-width': '204px',
    '--ne-topbar-height': '56px',
    '--ne-playerbar-height': '76px'
} as CSSProperties;

/** 内容区的卡片：圆角 + 轻阴影，悬浮时略微提亮（需要父级带 `group`）。 */
export const NE_CARD_CLASS =
    'rounded-(--ne-radius-card) bg-(--ne-card) shadow-(--ne-shadow-card) transition-colors group-hover:bg-(--ne-card-hover)';

/** 封面：圆角 10，带黑色底，防止透明图时露底。 */
export const NE_COVER_CLASS =
    'overflow-hidden rounded-(--ne-radius-cover) bg-black/80 shadow-(--ne-shadow-card)';

/** 普通按钮与输入框的圆角。 */
export const NE_CONTROL_CLASS =
    'rounded-(--ne-radius-control) border border-(--ne-border) bg-transparent';

/** 小标签（VIP、试听、音质）：细边框 + 小字。 */
export const NE_TAG_CLASS =
    'inline-flex h-4 shrink-0 items-center rounded-(--ne-radius-pill) border border-current px-1.5 text-[10px] leading-none font-medium';

/** 一行可点的导航项 / 列表项：悬浮给一层填充色。 */
export const NE_ROW_HOVER_CLASS = 'hover:bg-(--ne-sidebar-hover)';

/** 把秒数格式化成 `m:ss`，超过一小时是 `h:mm:ss`。 */
export function formatClock(seconds: number): string {
    const total = Number.isFinite(seconds)
        ? Math.max(0, Math.floor(seconds))
        : 0;
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = total % 60;
    const pad = (value: number) => String(value).padStart(2, '0');
    return hours > 0
        ? `${hours}:${pad(minutes)}:${pad(rest)}`
        : `${minutes}:${pad(rest)}`;
}

/** 把毫秒时长格式化成 `m:ss`。 */
export function formatDurationMs(durationMs: number): string {
    return formatClock(durationMs / 1000);
}

/** 歌手名用「 / 」连接。 */
export function joinArtistNames(names: readonly string[]): string {
    return names.filter((name) => name !== '').join(' / ');
}

/** 大数字的简写：1.2万、3.4亿。 */
export function formatPlayCount(count: number): string {
    const value = Number.isFinite(count) ? Math.max(0, count) : 0;
    if (value >= 100_000_000) {
        return `${trimZero((value / 100_000_000).toFixed(1))}亿`;
    }
    if (value >= 10_000) {
        return `${trimZero((value / 10_000).toFixed(1))}万`;
    }
    return String(Math.round(value));
}

function trimZero(value: string): string {
    return value.endsWith('.0') ? value.slice(0, -2) : value;
}
