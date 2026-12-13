import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import {
    FEED_FILTER_TYPES,
    type FeedFilterOption,
    type FeedFilterType
} from '@/repositories/feedRepository';
import { ToggleGroup, ToggleGroupItem } from '@/ui/shadcn/toggle-group';

/** 「全部」开关项的伪值：真实开关项由 FEED_FILTER_OPTIONS 派生，不参与筛选值。 */
export const FEED_FILTER_ALL_VALUE = 'all';

type FeedTypeFilterGroupProps = {
    activeFilters: FeedFilterType[];
    className?: string;
    feedFilterOptions: readonly FeedFilterOption[];
    onChange(filters: FeedFilterType[]): void;
};

/**
 * 被选中的开关项覆盖的全部原始类型，按 FEED_FILTER_TYPES 的顺序归一。
 *
 * 开关项的类型可能不止一个（`Mutual` 覆盖四个），所以不能按开关项顺序直接拼接：
 * 用原始类型表归一，避免同一批类型因点击顺序不同而在摘要 / 持久化里产生不同排列。
 */
function collectOptionTypes(
    options: readonly FeedFilterOption[],
    picked: ReadonlySet<string>
): FeedFilterType[] {
    const covered = new Set(
        options
            .filter((option) => picked.has(option.key))
            .flatMap((option) => option.types)
    );
    return FEED_FILTER_TYPES.filter((type) => covered.has(type));
}

/**
 * VRCX 的「全部 ↔ 具体类型」互斥规则（对齐 `handleFeedFilterChange`），按开关项算：
 *
 * - 选中「全部」→ 清空具体类型（等价于不筛选）；
 * - 从「全部」点某个开关项 → 只看被点的开关项覆盖的类型；
 * - 选满所有开关项 / 一个都不选 → 归一为「全部」。
 *
 * 开关项被点选 / 取消时，它覆盖的全部原始类型一起加入 / 移除；筛选里残留的
 * 单类型（持久化偏好等）会被并入所在开关项，不会留下开关项表达不了的隐藏筛选。
 *
 * 返回值按 FEED_FILTER_TYPES 的顺序归一，避免同一批类型因点击顺序不同
 * 而在摘要 / 持久化里产生不同排列。
 */
export function resolveNextFeedFilterTypes({
    activeFilters,
    feedFilterOptions,
    nextValues
}: {
    activeFilters: readonly FeedFilterType[];
    feedFilterOptions: readonly FeedFilterOption[];
    nextValues: readonly string[];
}): FeedFilterType[] {
    const wasAll = activeFilters.length === 0;
    const hasAll = nextValues.includes(FEED_FILTER_ALL_VALUE);
    const picked = new Set(
        nextValues.filter((value) => value !== FEED_FILTER_ALL_VALUE)
    );
    if (hasAll && !wasAll) {
        return [];
    }
    const pickedOptions = feedFilterOptions.filter((option) =>
        picked.has(option.key)
    );
    const types = collectOptionTypes(feedFilterOptions, picked);
    if (wasAll && types.length) {
        return types;
    }
    return pickedOptions.length === feedFilterOptions.length ? [] : types;
}

/**
 * 横向可滚动的类型多选开关组（VRCX 式顶栏）。
 *
 * 所有开关项一次可见、可多选、带「全部」；两端渐隐遮罩提示还有被裁掉的内容，
 * 滚轮可横向滚动，选中项自动滚入视口。开关项列表由调用方从 FEED_FILTER_OPTIONS
 * 派生，这里不硬编码任何类型名。
 */
export function FeedTypeFilterGroup({
    activeFilters,
    className,
    feedFilterOptions,
    onChange
}: FeedTypeFilterGroupProps) {
    const { t } = useTranslation();
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const [scrollEdges, setScrollEdges] = useState({
        left: false,
        right: false
    });
    // 开关项覆盖的类型里只要有一个在筛选里就算选中：行右键 / 持久化偏好留下的
    // 单类型筛选也能在顶栏看到对应开关项亮着。筛选非空却没有开关项能表达时
    // 保持空选（不谎报「全部」）。
    const selection = useMemo(() => {
        if (!activeFilters.length) {
            return [FEED_FILTER_ALL_VALUE];
        }
        const active = new Set(activeFilters);
        return feedFilterOptions
            .filter((option) => option.types.some((type) => active.has(type)))
            .map((option) => option.key);
    }, [activeFilters, feedFilterOptions]);

    const updateScrollEdges = useCallback(() => {
        const element = scrollRef.current;
        if (!element) {
            return;
        }
        const maxScrollLeft = element.scrollWidth - element.clientWidth;
        const left = element.scrollLeft > 1;
        const right = maxScrollLeft - element.scrollLeft > 1;
        setScrollEdges((current) =>
            current.left === left && current.right === right
                ? current
                : { left, right }
        );
    }, []);

    // 遮罩跟随内容宽度（类型增减 / 标签语言变化）与容器宽度变化。
    useEffect(() => {
        const element = scrollRef.current;
        if (!element) {
            return;
        }
        updateScrollEdges();
        const observer =
            typeof ResizeObserver === 'function'
                ? new ResizeObserver(updateScrollEdges)
                : null;
        observer?.observe(element);
        if (typeof window !== 'undefined') {
            window.addEventListener('resize', updateScrollEdges);
        }
        return () => {
            observer?.disconnect();
            if (typeof window !== 'undefined') {
                window.removeEventListener('resize', updateScrollEdges);
            }
        };
    }, [feedFilterOptions, selection, updateScrollEdges]);

    // 竖向滚轮 → 横向滚动（仅在真的溢出时接管，否则不吞页面的纵向滚动）。
    useEffect(() => {
        const element = scrollRef.current;
        if (!element) {
            return;
        }
        const handleWheel = (event: WheelEvent) => {
            if (
                event.deltaY === 0 ||
                element.scrollWidth <= element.clientWidth
            ) {
                return;
            }
            event.preventDefault();
            element.scrollLeft += event.deltaY;
        };
        element.addEventListener('wheel', handleWheel, { passive: false });
        return () => element.removeEventListener('wheel', handleWheel);
    }, []);

    const handleValueChange = useCallback(
        (nextValues: string[]) => {
            onChange(
                resolveNextFeedFilterTypes({
                    activeFilters,
                    feedFilterOptions,
                    nextValues
                })
            );
            // 刚被操作的那一项滚入视口（inline: nearest 不打断横向位置）。
            // 多选组只给出「变更后的整组值」，所以用前后差集定位被点的项，
            // 取消选中时也能滚回它，而不是最后一项。
            const toggled = [...selection, ...nextValues].find(
                (value) =>
                    selection.includes(value) !== nextValues.includes(value)
            );
            const target = toggled ?? FEED_FILTER_ALL_VALUE;
            scrollRef.current
                ?.querySelector<HTMLElement>(`[data-feed-filter="${target}"]`)
                ?.scrollIntoView?.({
                    block: 'nearest',
                    inline: 'nearest',
                    behavior: 'smooth'
                });
        },
        [activeFilters, feedFilterOptions, onChange, selection]
    );

    return (
        <div className={cn('relative min-w-0 flex-1', className)}>
            <div
                ref={scrollRef}
                data-feed-type-filter-scroll=""
                className="min-w-0 [scrollbar-width:none] overflow-x-auto [&::-webkit-scrollbar]:hidden"
                onScroll={updateScrollEdges}
            >
                <ToggleGroup
                    multiple
                    variant="outline"
                    aria-label={t('view.feed.columns.types')}
                    value={selection}
                    onValueChange={handleValueChange}
                    className="w-max min-w-full justify-start"
                >
                    <ToggleGroupItem
                        value={FEED_FILTER_ALL_VALUE}
                        data-feed-filter={FEED_FILTER_ALL_VALUE}
                    >
                        {t('view.feed.toolbar.all_types')}
                    </ToggleGroupItem>
                    {feedFilterOptions.map((option) => (
                        <ToggleGroupItem
                            key={option.key}
                            value={option.key}
                            data-feed-filter={option.key}
                        >
                            {t(`view.feed.filters.${option.key}`)}
                        </ToggleGroupItem>
                    ))}
                </ToggleGroup>
            </div>
            {scrollEdges.left ? (
                <div
                    aria-hidden="true"
                    className="from-background pointer-events-none absolute inset-y-0 left-0 z-10 w-5 bg-linear-to-r to-transparent"
                />
            ) : null}
            {scrollEdges.right ? (
                <div
                    aria-hidden="true"
                    className="from-background pointer-events-none absolute inset-y-0 right-0 z-10 w-5 bg-linear-to-l to-transparent"
                />
            ) : null}
        </div>
    );
}
