// 频道界面的设计变量与几段共用的类名（尺寸、颜色取自设计稿 a1 / a2 / b2）。
//
// 中性色不写死十六进制：用 `color-mix` 从应用主题的 `--foreground` / `--background`
// 推出来 —— 暗色主题下正好落在设计稿的 #141414（面板）/ #9b9b9b（次要文字）/
// #7a7a7a（弱文字）这一档，换主题、切换明暗模式都跟着走。
// 强调色是频道自己的品牌色（蓝紫渐变、网易云红、B 站粉、同步绿 / 琥珀），固定不变。
//
// 变量挂在各个根元素的内联 style 上（页面根、浮层内容），类名里用 Tailwind 的
// `(--变量名)` 写法消费，不额外开 CSS 文件。

import type { CSSProperties } from 'react';

export const CHANNEL_THEME_VARS = {
    // 面板：比页面底色亮一档（设计稿 #141414）；浮层 / 卡片再亮一档（#171717）。
    '--ch-panel':
        'color-mix(in oklch, var(--foreground) 5%, var(--background))',
    '--ch-panel-2':
        'color-mix(in oklch, var(--foreground) 8%, var(--background))',
    // 描边：常规 8%、弱 6%、中 10%、强 13%（设计稿里的 rgba(255,255,255,.08 / .06 / .1 / .13)）。
    '--ch-line': 'color-mix(in oklch, var(--foreground) 8%, transparent)',
    '--ch-line-soft': 'color-mix(in oklch, var(--foreground) 6%, transparent)',
    '--ch-line-mid': 'color-mix(in oklch, var(--foreground) 10%, transparent)',
    '--ch-line-strong':
        'color-mix(in oklch, var(--foreground) 13%, transparent)',
    '--ch-line-hover':
        'color-mix(in oklch, var(--foreground) 20%, transparent)',
    // 填充：弱 4.5%、强 8%；悬浮 7%。
    '--ch-fill': 'color-mix(in oklch, var(--foreground) 4.5%, transparent)',
    '--ch-fill-strong':
        'color-mix(in oklch, var(--foreground) 8%, transparent)',
    '--ch-hover': 'color-mix(in oklch, var(--foreground) 7%, transparent)',
    // 文字：#fff / #b4b4b4 / #9b9b9b / #7a7a7a / #6b6b6b / #5f5f5f。
    '--ch-text': 'var(--foreground)',
    '--ch-text-1':
        'color-mix(in oklch, var(--foreground) 74%, var(--background))',
    '--ch-text-2': 'var(--content-secondary)',
    '--ch-text-3': 'var(--content-tertiary)',
    '--ch-text-4':
        'color-mix(in oklch, var(--foreground) 46%, var(--background))',
    '--ch-text-5': 'var(--content-disabled)',
    '--ch-blue': '#4f8cff',
    '--ch-violet': '#7b5cff',
    '--ch-red': '#ec4141',
    '--ch-pink': '#fb7299',
    '--ch-green': '#22c55e',
    '--ch-amber': '#f59e0b',
    '--ch-danger': '#f87171'
} as CSSProperties;

/** 频道图标（圆角方形渐变 + Hash）。 */
export const CHANNEL_ICON_GRADIENT_CLASS =
    'bg-[linear-gradient(135deg,#4f8cff,#7b5cff)]';

/** 描边小按钮（设计稿 `.btn-mini` / `.btn-outline`）：高 22px、圆角 6px、细边框。 */
export const CHANNEL_MINI_BUTTON_CLASS =
    'inline-flex h-[22px] shrink-0 items-center justify-center gap-1 rounded-[6px] border border-(--ch-line-strong) bg-transparent px-2.5 text-[12px] text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text) disabled:pointer-events-none disabled:opacity-50';

/** 设置行里的文字按钮（设计稿 `.set-item`）。 */
export const CHANNEL_SETTING_ROW_CLASS =
    'flex h-8 w-full items-center gap-2 rounded-[8px] px-2 text-left text-[13px] text-(--ch-text-1) transition-colors hover:bg-(--ch-hover) hover:text-(--ch-text)';

/** 浮层的阴影（设计稿 `.menu`）：两层投影。 */
export const CHANNEL_OVERLAY_SHADOW_CLASS =
    'shadow-[0_16px_38px_rgba(0,0,0,0.65),0_2px_8px_rgba(0,0,0,0.45)]';
