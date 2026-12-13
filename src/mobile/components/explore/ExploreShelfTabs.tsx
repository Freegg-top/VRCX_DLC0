import { CalendarClockIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';

import type { MobileExploreShelfEntry } from '../../state/mobileExploreInstancesStore';

/**
 * 探索实例的货架页签条（桌面 `components/ExploreShelfTabs` 的移动端版本）。
 *
 * 逐条保留：实例货架在前、活动货架（带日历图标）在后；选中态 `aria-pressed`；
 * 切换后把选中页签滚进视口。
 *
 * 桌面专属、带走的部分：两侧箭头按钮 + 边缘渐隐遮罩 + 竖向滚轮转横向滚动 ——
 * 这三样都是鼠标 / 键盘 affordance；手机上页签条本身横向可滑（触摸原生滚动）。
 */
export function ExploreShelfTabs({
    instanceShelves,
    eventShelves,
    activeShelfId,
    onSelect
}: {
    instanceShelves: readonly MobileExploreShelfEntry[];
    eventShelves: readonly MobileExploreShelfEntry[];
    activeShelfId: string;
    onSelect(shelfId: string): void;
}) {
    const { t } = useTranslation('mobile');
    const scrollerRef = useRef<HTMLDivElement | null>(null);
    const hasShelves = instanceShelves.length > 0 || eventShelves.length > 0;

    // 选中页签滚进视口（桌面 `scrollActiveShelfIntoView`）。
    useEffect(() => {
        const active = scrollerRef.current?.querySelector(
            '[aria-pressed="true"]'
        );
        if (!active || typeof active.scrollIntoView !== 'function') {
            return;
        }
        active.scrollIntoView({
            block: 'nearest',
            inline: 'nearest',
            behavior: 'smooth'
        });
    }, [activeShelfId]);

    if (!hasShelves) {
        // 桌面 `v-if="shelves.length"`：一个货架都没有时退回显示页面标题。
        return (
            <span className="text-foreground min-w-0 flex-1 truncate text-sm font-medium">
                {t('explore.title')}
            </span>
        );
    }

    return (
        <div
            ref={scrollerRef}
            role="group"
            aria-label={t('explore.shelf_label')}
            className="flex min-w-0 flex-1 [scrollbar-width:none] gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
        >
            {instanceShelves.map((entry) => (
                <ShelfPill
                    key={entry.shelf.id}
                    label={t(entry.shelf.titleKey)}
                    active={entry.shelf.id === activeShelfId}
                    onClick={() => onSelect(entry.shelf.id)}
                />
            ))}
            {eventShelves.map((entry) => (
                <ShelfPill
                    key={entry.shelf.id}
                    label={t(entry.shelf.titleKey)}
                    active={entry.shelf.id === activeShelfId}
                    withCalendarIcon
                    onClick={() => onSelect(entry.shelf.id)}
                />
            ))}
        </div>
    );
}

function ShelfPill({
    label,
    active,
    withCalendarIcon = false,
    onClick
}: {
    label: string;
    active: boolean;
    withCalendarIcon?: boolean;
    onClick(): void;
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={onClick}
            className={cn(
                'flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm transition-colors',
                active
                    ? 'border-primary bg-primary text-primary-foreground font-medium'
                    : 'border-border text-foreground active:bg-[var(--state-pressed-surface)]'
            )}
        >
            {withCalendarIcon ? (
                <CalendarClockIcon className="size-4 shrink-0" />
            ) : null}
            {label}
        </button>
    );
}
