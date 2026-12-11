import { useDraggable } from '@dnd-kit/core';

import { cn } from '@/lib/utils';

import { ItemSlotsImage } from './ItemSlotsImage';
import type { ItemSlotsEntry } from './itemSlotsModel';

/**
 * 候选区里的一个可拖条目。
 * 旧版 `SlotPaletteItem.vue`：方形带边框，拖拽时用克隆预览（`Feedback` clone）。
 */
export function SlotPaletteItem({
    item,
    disabled
}: {
    item: ItemSlotsEntry;
    disabled: boolean;
}) {
    const { attributes, listeners, setNodeRef } = useDraggable({
        id: `palette:${item.id}`,
        data: { source: { type: 'palette', itemId: item.id } },
        disabled
    });

    return (
        <div
            ref={setNodeRef}
            className={cn(
                'flex aspect-square items-center justify-center rounded-md border p-1 select-none',
                disabled
                    ? 'opacity-60'
                    : 'hover:bg-accent cursor-grab active:cursor-grabbing'
            )}
            title={item.name}
            {...listeners}
            {...attributes}
        >
            <ItemSlotsImage entry={item} className="pointer-events-none" />
        </div>
    );
}
