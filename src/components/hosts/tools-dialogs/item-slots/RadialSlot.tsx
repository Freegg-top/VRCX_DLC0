import { useDraggable, useDroppable } from '@dnd-kit/core';
import { useCallback, useState } from 'react';

import { cn } from '@/lib/utils';

import { ItemSlotsImage } from './ItemSlotsImage';
import type { ItemSlotsEntry } from './itemSlotsModel';

/**
 * 环形分组里的一个栏位。
 *
 * 旧版 `RadialSlot.vue`：扇形 path 是拖拽手柄（同时是该栏位的落点），条目图本身
 * `pointer-events-none` 只负责显示；命中落点 / 悬停 / 拖拽中各有填充色。
 */
export function RadialSlot({
    groupIndex,
    index,
    itemId,
    entry,
    unknownLabel,
    path,
    x,
    y,
    ringSize,
    slotSize,
    disabled
}: {
    groupIndex: number;
    index: number;
    itemId: string;
    entry: ItemSlotsEntry | null;
    unknownLabel: string;
    path: string;
    x: number;
    y: number;
    ringSize: number;
    slotSize: number;
    disabled: boolean;
}) {
    const [isHovered, setIsHovered] = useState(false);
    const {
        attributes,
        listeners,
        setNodeRef: setDraggableNodeRef,
        isDragging
    } = useDraggable({
        id: `slot-item:${groupIndex}:${itemId}`,
        data: { source: { type: 'slot', group: groupIndex, index } },
        disabled
    });
    const { setNodeRef: setDroppableNodeRef, isOver } = useDroppable({
        id: `slot:${groupIndex}:${index}`,
        data: { target: { group: groupIndex, index } }
    });
    const setNodeRef = useCallback(
        (node: HTMLElement | null) => {
            setDraggableNodeRef(node);
            setDroppableNodeRef(node);
        },
        [setDraggableNodeRef, setDroppableNodeRef]
    );

    const fillClass =
        isOver && !isDragging
            ? 'fill-primary/30'
            : !disabled && isHovered
              ? 'fill-primary/15'
              : 'fill-muted';

    return (
        <>
            <svg
                className="pointer-events-none absolute inset-0 size-full"
                viewBox={`0 0 ${ringSize} ${ringSize}`}
            >
                <path
                    d={path}
                    className={cn(
                        'stroke-background pointer-events-auto stroke-2 transition-colors',
                        fillClass,
                        disabled ? '' : 'cursor-grab active:cursor-grabbing'
                    )}
                    onPointerEnter={() => setIsHovered(true)}
                    onPointerLeave={() => setIsHovered(false)}
                    {...listeners}
                    {...attributes}
                >
                    <title>{entry?.name ?? unknownLabel}</title>
                </path>
            </svg>
            <div
                ref={setNodeRef}
                className={cn(
                    'pointer-events-none absolute select-none',
                    disabled && 'opacity-60',
                    isDragging && 'opacity-50'
                )}
                style={{
                    left: `${x - slotSize / 2}px`,
                    top: `${y - slotSize / 2}px`,
                    width: `${slotSize}px`,
                    height: `${slotSize}px`
                }}
            >
                <ItemSlotsImage entry={entry} />
            </div>
        </>
    );
}
