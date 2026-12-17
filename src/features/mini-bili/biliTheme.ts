// B站页面范围内的 BewlyCat 风格变量与几个共用的类名。
//
// 不引入 BewlyCat 的源码：这里的每个变量都映射到应用自己的主题 token，
// 所以换了应用主题色 / 明暗模式，B站页面跟着走。
//
// 变量挂在页面根元素的内联 style 上（见 `MiniBiliView`），类名里用
// Tailwind 的 `(--变量名)` 写法消费，不额外开 CSS 文件。

import type { CSSProperties } from 'react';

export const BILI_THEME_VARS = {
    // 主题色：应用的主题色（BewlyCat 里对应 --bew-theme-color 及其 10/20/80 派生）
    '--bili-accent': 'var(--primary)',
    '--bili-accent-10': 'color-mix(in oklab, var(--primary) 10%, transparent)',
    '--bili-accent-20': 'color-mix(in oklab, var(--primary) 20%, transparent)',
    '--bili-accent-80': 'color-mix(in oklab, var(--primary) 80%, transparent)',
    // 内容面：比页面底色略亮的一层，悬浮时再亮一点
    '--bili-surface': 'var(--card)',
    '--bili-surface-hover':
        'color-mix(in oklab, var(--card) 90%, var(--foreground))',
    '--bili-surface-raised': 'var(--muted)',
    '--bili-fill': 'var(--state-hover-surface)',
    '--bili-border': 'var(--border)',
    '--bili-text': 'var(--foreground)',
    '--bili-text-2': 'var(--muted-foreground)',
    // 圆角：卡片 / 媒体 12，弹层 16，交互控件一律胶囊
    '--bili-radius-card': '12px',
    '--bili-radius-media': '12px',
    '--bili-radius-popover': '16px',
    '--bili-radius-control': '9999px',
    // 阴影都很轻：卡片、吸顶栏、弹层
    '--bili-shadow-card':
        '0 4px 6px -1px rgb(0 0 0 / 0.08), 0 2px 4px -2px rgb(0 0 0 / 0.04)',
    '--bili-shadow-sticky':
        '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.06)',
    '--bili-shadow-popover':
        '0 20px 25px -5px rgb(0 0 0 / 0.12), 0 8px 10px -6px rgb(0 0 0 / 0.08)',
    // 分段控件选中项：很轻的内高光 + 主题色投影
    '--bili-shadow-segment':
        'inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 2px 6px var(--bili-accent-10)'
} as CSSProperties;

/** 卡片：12px 圆角 + 轻阴影 + 悬浮略微提亮。 */
export const BILI_CARD_CLASS =
    'rounded-(--bili-radius-card) border border-(--bili-border) bg-(--bili-surface) shadow-(--bili-shadow-card)';

/** 媒体封面：和卡片同圆角，悬浮时略微提亮（需要父级带 `group`）。 */
export const BILI_MEDIA_CLASS =
    'bg-muted overflow-hidden rounded-(--bili-radius-media) shadow-(--bili-shadow-card) transition-[filter] duration-200 group-hover:brightness-105';

/** 分段控件的底座：一组胶囊按钮。 */
export const BILI_SEGMENT_LIST_CLASS =
    'flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-(--bili-radius-control) bg-(--bili-surface-raised) p-1';

/**
 * 分段控件的选项：选中项用「主题色 20% 底色 + 主题色文字」，
 * 悬停项用一层很淡的填充色。选中与未选中字重相同（都靠颜色和底色区分），
 * 避免宽度跳动。
 */
export const BILI_SEGMENT_ITEM_CLASS =
    'flex h-7 shrink-0 items-center justify-center gap-1.5 rounded-(--bili-radius-control) px-3 text-[13px] leading-[18px] font-medium whitespace-nowrap text-(--bili-text-2) transition-[color,background-color,box-shadow] outline-none hover:bg-(--bili-fill) hover:text-(--bili-text) focus-visible:ring-2 focus-visible:ring-ring data-active:bg-(--bili-accent-20) data-active:text-(--bili-accent) data-active:shadow-(--bili-shadow-segment) data-disabled:pointer-events-none data-disabled:opacity-50';
