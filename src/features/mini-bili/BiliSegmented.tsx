// BewlyCat 风格的分段控件：胶囊选项 + 「主题色 20% 底色」的选中态。
//
// 两套外壳共用同一组类名：
// - `BiliTabs*`：走 Base UI 的 Tabs，带页签语义、方向键切换与面板；
// - `BiliChip`：纯按钮（`aria-pressed`），给动态筛选这类没有面板的场合用。

import type { ComponentProps } from 'react';

import { cn } from '@/lib/utils';
import { TabsPrimitive } from '@/ui/shadcn/tabs';

import { BILI_SEGMENT_ITEM_CLASS, BILI_SEGMENT_LIST_CLASS } from './biliTheme';

export function BiliTabs({ className, ...props }: TabsPrimitive.Root.Props) {
    return (
        <TabsPrimitive.Root
            className={cn('flex min-w-0 flex-col gap-3', className)}
            data-slot="bili-tabs"
            {...props}
        />
    );
}

export function BiliTabsList({
    className,
    ...props
}: TabsPrimitive.List.Props) {
    return (
        <TabsPrimitive.List
            className={cn(BILI_SEGMENT_LIST_CLASS, className)}
            data-slot="bili-tabs-list"
            {...props}
        />
    );
}

export function BiliTabsTab({ className, ...props }: TabsPrimitive.Tab.Props) {
    return (
        <TabsPrimitive.Tab
            className={cn(BILI_SEGMENT_ITEM_CLASS, className)}
            data-slot="bili-tabs-tab"
            {...props}
        />
    );
}

export function BiliTabsPanel({
    className,
    ...props
}: TabsPrimitive.Panel.Props) {
    return (
        <TabsPrimitive.Panel
            className={cn('min-w-0 outline-none', className)}
            data-slot="bili-tabs-panel"
            {...props}
        />
    );
}

/** 没有面板的分段控件选项（筛选、排序之类）。 */
export function BiliChip({
    active,
    className,
    ...props
}: ComponentProps<'button'> & { active: boolean }) {
    return (
        <button
            type="button"
            aria-pressed={active}
            // 只在选中时挂属性：Tailwind 的 data-* 变体按「属性是否存在」匹配
            data-active={active ? '' : undefined}
            className={cn(BILI_SEGMENT_ITEM_CLASS, className)}
            {...props}
        />
    );
}

/** 分段控件里的未读数角标。 */
export function BiliSegmentBadge({ count }: { count: number }) {
    if (!(count > 0)) {
        return null;
    }
    return (
        <span className="bg-primary text-primary-foreground inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[11px] leading-4 font-medium tabular-nums">
            {count > 99 ? '99+' : count}
        </span>
    );
}
