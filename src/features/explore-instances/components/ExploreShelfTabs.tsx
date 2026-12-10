/**
 * 探索实例的货架页签条（旧版 ExploreInstances.vue 顶部工具条的移植）。
 *
 * 逐条保留的旧版机制：
 * - 实例货架在可横向滚动的页签条里，溢出时两侧出箭头按钮 + 边缘渐隐遮罩；
 * - 竖向滚轮转成横向滚动（|deltaX| > |deltaY| 时不拦截）；
 * - 切换货架后把选中页签滚进视口；
 * - 活动货架作为带日历图标的独立药丸排在页签条之后；
 * - 选中态 `aria-pressed` + `default` / `outline` 两种按钮样式。
 */

import {
    CalendarClockIcon,
    ChevronLeftIcon,
    ChevronRightIcon
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import { Button } from '@/ui/shadcn/button';

import type { ExploreShelfEntry } from '../useExploreInstances';

export function ExploreShelfTabs({
    instanceShelves,
    eventShelves,
    activeShelfId,
    onSelect
}: {
    instanceShelves: ExploreShelfEntry[];
    eventShelves: ExploreShelfEntry[];
    activeShelfId: string;
    onSelect(shelfId: string): void;
}) {
    const { t } = useTranslation();
    const scrollerRef = useRef<HTMLDivElement | null>(null);
    const [canScrollLeft, setCanScrollLeft] = useState(false);
    const [canScrollRight, setCanScrollRight] = useState(false);
    const hasShelfOverflow = canScrollLeft || canScrollRight;
    // 旧版 `v-if="shelves.length"`：一个货架都没有时退回显示页面标题。
    const hasShelves = instanceShelves.length > 0 || eventShelves.length > 0;

    const shelfFadeStyle = useMemo(() => {
        if (!hasShelfOverflow) {
            return undefined;
        }
        const left = canScrollLeft ? 'transparent, black 2rem' : 'black';
        const right = canScrollRight
            ? 'black calc(100% - 2rem), transparent'
            : 'black';
        return { maskImage: `linear-gradient(to right, ${left}, ${right})` };
    }, [canScrollLeft, canScrollRight, hasShelfOverflow]);

    function updateShelfFades() {
        const el = scrollerRef.current;
        if (!el) {
            return;
        }
        setCanScrollLeft(el.scrollLeft > 0);
        setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    }

    function scrollShelves(direction: number) {
        const el = scrollerRef.current;
        if (!el || typeof el.scrollBy !== 'function') {
            return;
        }
        el.scrollBy({
            left: direction * el.clientWidth * 0.8,
            behavior: 'smooth'
        });
    }

    function scrollActiveShelfIntoView() {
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
    }

    // 竖向滚轮 → 横向滚动。React 的 onWheel 是被动监听，preventDefault 无效，
    // 所以挂一个原生非被动监听。
    useEffect(() => {
        const el = scrollerRef.current;
        if (!el) {
            return undefined;
        }
        const onWheel = (event: WheelEvent) => {
            if (
                el.scrollWidth <= el.clientWidth ||
                Math.abs(event.deltaX) > Math.abs(event.deltaY)
            ) {
                return;
            }
            event.preventDefault();
            el.scrollLeft += event.deltaY;
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            el.removeEventListener('wheel', onWheel);
        };
    }, []);

    useEffect(() => {
        const el = scrollerRef.current;
        if (!el || typeof ResizeObserver !== 'function') {
            return undefined;
        }
        const observer = new ResizeObserver(() => updateShelfFades());
        observer.observe(el);
        return () => {
            observer.disconnect();
        };
    }, []);

    // 货架数量 / 选中项变化后重新量一次溢出（旧版 onUpdated + watch(shelves.length)）。
    useEffect(() => {
        updateShelfFades();
        scrollActiveShelfIntoView();
    }, [instanceShelves.length, activeShelfId]);

    return (
        <div className="flex min-w-0 flex-1 items-center gap-2">
            {hasShelves ? (
                <div className="flex min-w-0 flex-1 items-center gap-1">
                    {hasShelfOverflow ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground disabled:text-muted-foreground/30 shrink-0 rounded-full"
                            aria-label={t('view.explore_instances.scroll_left')}
                            disabled={!canScrollLeft}
                            onClick={() => scrollShelves(-1)}
                        >
                            <ChevronLeftIcon />
                        </Button>
                    ) : null}
                    <div
                        ref={scrollerRef}
                        role="group"
                        className="flex min-w-0 flex-1 [scrollbar-width:none] gap-1.5 overflow-x-auto [&::-webkit-scrollbar]:hidden"
                        style={shelfFadeStyle}
                        onScroll={updateShelfFades}
                    >
                        {instanceShelves.map((entry) => {
                            const active = entry.shelf.id === activeShelfId;
                            return (
                                <Button
                                    key={entry.shelf.id}
                                    type="button"
                                    size="sm"
                                    variant={active ? 'default' : 'outline'}
                                    aria-pressed={active}
                                    className={cn(
                                        'h-7 shrink-0 rounded-full px-3',
                                        active && 'border border-transparent'
                                    )}
                                    onClick={() => onSelect(entry.shelf.id)}
                                >
                                    {t(entry.shelf.titleKey)}
                                </Button>
                            );
                        })}
                    </div>
                    {hasShelfOverflow ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground disabled:text-muted-foreground/30 shrink-0 rounded-full"
                            aria-label={t(
                                'view.explore_instances.scroll_right'
                            )}
                            disabled={!canScrollRight}
                            onClick={() => scrollShelves(1)}
                        >
                            <ChevronRightIcon />
                        </Button>
                    ) : null}
                </div>
            ) : (
                <span className="text-foreground ml-2 flex-1 text-sm font-medium">
                    {t('nav_tooltip.explore_instances')}
                </span>
            )}
            {eventShelves.map((entry) => {
                const active = entry.shelf.id === activeShelfId;
                return (
                    <Button
                        key={entry.shelf.id}
                        type="button"
                        size="sm"
                        variant={active ? 'default' : 'outline'}
                        aria-pressed={active}
                        className={cn(
                            'h-7 shrink-0 rounded-full px-3',
                            active && 'border border-transparent'
                        )}
                        onClick={() => onSelect(entry.shelf.id)}
                    >
                        <CalendarClockIcon data-icon="inline-start" />
                        {t(entry.shelf.titleKey)}
                    </Button>
                );
            })}
        </div>
    );
}
