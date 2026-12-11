import { cn } from '@/lib/utils';
import { Input } from '@/ui/shadcn/input';

import type { ItemSlotsEntry, ItemSlotsGroup } from './itemSlotsModel';
import { RadialSlot } from './RadialSlot';
import { SlotDropZone } from './SlotDropZone';

const RING_SIZE = 240;
const OUTER_RADIUS = 118;
const INNER_RADIUS = 50;
const SLOT_SIZE = 40;
const BACK_ANGLE = -90;

const center = RING_SIZE / 2;
const slotRadius = (OUTER_RADIUS + INNER_RADIUS) / 2;

function polar(radius: number, angle: number): [number, number] {
    const radians = (angle * Math.PI) / 180;
    return [
        center + radius * Math.cos(radians),
        center + radius * Math.sin(radians)
    ];
}

/**
 * 一个自定义分组：名称输入 + 环形栏位 + 组中心落点（计数）。
 *
 * 几何与旧版 `SlotRadialGroup.vue` 完全一致：环 240px、外径 118、内径 50、栏位 40px，
 * 第 0 段是留空的「背面」段（空组时退化成整环），其余每段放一个栏位。
 */
export function SlotRadialGroup({
    group,
    groupIndex,
    maxSlots,
    getEntry,
    unknownLabel,
    overLimitLabel,
    disabled,
    onRename
}: {
    group: ItemSlotsGroup;
    groupIndex: number;
    maxSlots: number;
    getEntry: (id: string) => ItemSlotsEntry | null;
    unknownLabel: string;
    overLimitLabel: string;
    disabled: boolean;
    onRename: (name: string) => void;
}) {
    const segmentCount = group.ids.length + 1;
    const step = 360 / segmentCount;

    function segmentPath(segment: number): string {
        if (segmentCount === 1) {
            return [
                `M ${center - OUTER_RADIUS} ${center}`,
                `a ${OUTER_RADIUS} ${OUTER_RADIUS} 0 1 0 ${OUTER_RADIUS * 2} 0`,
                `a ${OUTER_RADIUS} ${OUTER_RADIUS} 0 1 0 ${-OUTER_RADIUS * 2} 0`,
                `M ${center - INNER_RADIUS} ${center}`,
                `a ${INNER_RADIUS} ${INNER_RADIUS} 0 1 1 ${INNER_RADIUS * 2} 0`,
                `a ${INNER_RADIUS} ${INNER_RADIUS} 0 1 1 ${-INNER_RADIUS * 2} 0`
            ].join(' ');
        }
        const middle = BACK_ANGLE + segment * step;
        const start = middle - step / 2;
        const end = middle + step / 2;
        const largeArc = step > 180 ? 1 : 0;
        const [x1, y1] = polar(OUTER_RADIUS, start);
        const [x2, y2] = polar(OUTER_RADIUS, end);
        const [x3, y3] = polar(INNER_RADIUS, end);
        const [x4, y4] = polar(INNER_RADIUS, start);
        return [
            `M ${x1} ${y1}`,
            `A ${OUTER_RADIUS} ${OUTER_RADIUS} 0 ${largeArc} 1 ${x2} ${y2}`,
            `L ${x3} ${y3}`,
            `A ${INNER_RADIUS} ${INNER_RADIUS} 0 ${largeArc} 0 ${x4} ${y4}`,
            'Z'
        ].join(' ');
    }

    function segmentCenter(segment: number): [number, number] {
        return polar(slotRadius, BACK_ANGLE + segment * step);
    }

    const slots = group.ids.map((id, index) => {
        const [x, y] = segmentCenter(index + 1);
        return { id, index, x, y, path: segmentPath(index + 1) };
    });

    const isOverLimit = group.ids.length > maxSlots;

    return (
        <div className="flex flex-col items-center gap-2">
            <Input
                value={group.name}
                disabled={disabled}
                className="h-8 w-40 text-center text-sm"
                onChange={(event) => onRename(event.target.value)}
            />
            <div
                className="relative"
                style={{ width: `${RING_SIZE}px`, height: `${RING_SIZE}px` }}
            >
                <svg
                    className="pointer-events-none absolute inset-0 size-full"
                    viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
                >
                    <path
                        d={segmentPath(0)}
                        className="fill-muted/50 stroke-background stroke-2"
                        fillRule="evenodd"
                    />
                </svg>

                {slots.map((slot) => (
                    <RadialSlot
                        key={slot.id}
                        groupIndex={groupIndex}
                        index={slot.index}
                        itemId={slot.id}
                        entry={getEntry(slot.id)}
                        unknownLabel={unknownLabel}
                        path={slot.path}
                        x={slot.x}
                        y={slot.y}
                        ringSize={RING_SIZE}
                        slotSize={SLOT_SIZE}
                        disabled={disabled}
                    />
                ))}

                <SlotDropZone
                    id={`center:${groupIndex}`}
                    data={{ target: { group: groupIndex } }}
                    className="absolute flex flex-col items-center justify-center gap-0.5 rounded-full"
                    style={{
                        left: `${center - INNER_RADIUS + 4}px`,
                        top: `${center - INNER_RADIUS + 4}px`,
                        width: `${(INNER_RADIUS - 4) * 2}px`,
                        height: `${(INNER_RADIUS - 4) * 2}px`
                    }}
                >
                    <span
                        className={cn(
                            'text-sm',
                            isOverLimit
                                ? 'text-destructive'
                                : 'text-muted-foreground'
                        )}
                    >
                        {group.ids.length}/{maxSlots}
                    </span>
                </SlotDropZone>
            </div>
            {isOverLimit ? (
                <span className="text-destructive text-xs">
                    {overLimitLabel}
                </span>
            ) : null}
        </div>
    );
}
