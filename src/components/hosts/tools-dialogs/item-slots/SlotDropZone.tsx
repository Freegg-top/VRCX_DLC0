import { useDroppable } from '@dnd-kit/core';
import type { CSSProperties, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * 组中心的落点区（计数 + 追加落点）。
 * 旧版 `SlotDropZone.vue`：只有 `id` / `data`，命中时挂 `data-drop-target`。
 */
export function SlotDropZone({
    id,
    data,
    className,
    style,
    children
}: {
    id: string;
    data: Record<string, unknown>;
    className?: string;
    style?: CSSProperties;
    children: ReactNode;
}) {
    const { setNodeRef, isOver } = useDroppable({ id, data });

    return (
        <div
            ref={setNodeRef}
            data-drop-target={isOver || undefined}
            className={cn(className, isOver && 'bg-primary/20')}
            style={style}
        >
            {children}
        </div>
    );
}
