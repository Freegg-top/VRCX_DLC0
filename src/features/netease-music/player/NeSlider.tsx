// 播放条里的滑杆：进度条与音量滑条共用。
//
// 4px 的轨道（--ne-border）、走过的部分网易云红、悬浮 / 拖动 / 键盘聚焦时出现
// 10px 圆形滑块。进度条只在松手时提交（拖动中不反复请求），音量滑条实时生效。

import {
    useCallback,
    useRef,
    useState,
    type KeyboardEvent as ReactKeyboardEvent,
    type PointerEvent as ReactPointerEvent
} from 'react';

import { cn } from '@/lib/utils';

type NeSliderProps = {
    value: number;
    max: number;
    /** 键盘每次加减多少。 */
    step?: number;
    disabled?: boolean;
    label: string;
    valueText?: string;
    /** 拖动过程中实时回调。 */
    onInput?: (value: number) => void;
    /** 松手 / 键盘时提交。 */
    onCommit: (value: number) => void;
    className?: string;
    testId?: string;
};

function clamp(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
        return min;
    }
    return Math.min(max, Math.max(min, value));
}

export function NeSlider({
    value,
    max,
    step = 1,
    disabled = false,
    label,
    valueText,
    onInput,
    onCommit,
    className,
    testId
}: NeSliderProps) {
    const trackRef = useRef<HTMLDivElement>(null);
    const [dragValue, setDragValue] = useState<number | null>(null);
    const dragging = dragValue !== null;
    const inactive = disabled || !(max > 0);
    const shown = clamp(dragValue ?? value, 0, Math.max(0, max));
    const ratio = max > 0 ? shown / max : 0;

    const valueAt = useCallback(
        (clientX: number) => {
            const track = trackRef.current;
            if (!track || !(max > 0)) {
                return 0;
            }
            const rect = track.getBoundingClientRect();
            if (!(rect.width > 0)) {
                return 0;
            }
            return clamp(
                Math.round(((clientX - rect.left) / rect.width) * max),
                0,
                max
            );
        },
        [max]
    );

    const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (inactive) {
            return;
        }
        if (event.pointerType === 'mouse' && event.button !== 0) {
            return;
        }
        const next = valueAt(event.clientX);
        setDragValue(next);
        onInput?.(next);
        try {
            event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
            // 环境不支持指针捕获：拖出元素范围后收不到 move，松手仍在元素内时照常提交
        }
        event.preventDefault();
    };

    const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (!dragging) {
            return;
        }
        const next = valueAt(event.clientX);
        setDragValue(next);
        onInput?.(next);
    };

    const handlePointerUp = () => {
        if (!dragging) {
            return;
        }
        const committed = dragValue ?? value;
        setDragValue(null);
        onCommit(committed);
    };

    const handlePointerCancel = () => {
        if (dragging) {
            setDragValue(null);
        }
    };

    const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (inactive) {
            return;
        }
        const current = dragValue ?? value;
        let next: number | null = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
            next = current + step;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
            next = current - step;
        } else if (event.key === 'Home') {
            next = 0;
        } else if (event.key === 'End') {
            next = max;
        }
        if (next === null) {
            return;
        }
        event.preventDefault();
        onCommit(clamp(Math.round(next), 0, max));
    };

    return (
        <div
            ref={trackRef}
            role="slider"
            tabIndex={inactive ? -1 : 0}
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={Math.max(0, Math.round(max))}
            aria-valuenow={Math.round(shown)}
            aria-valuetext={valueText}
            aria-disabled={inactive || undefined}
            data-testid={testId}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onKeyDown={handleKeyDown}
            className={cn(
                'group relative flex h-5 w-full cursor-pointer touch-none items-center outline-none select-none',
                inactive && 'pointer-events-none opacity-50',
                className
            )}
        >
            <div className="h-1 w-full overflow-hidden rounded-full bg-(--ne-border)">
                <div
                    className="h-full rounded-full bg-(--ne-accent)"
                    style={{ width: `${ratio * 100}%` }}
                />
            </div>
            <span
                className={cn(
                    'pointer-events-none absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-(--ne-accent) shadow-sm transition-opacity',
                    dragging
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
                )}
                style={{ left: `${ratio * 100}%` }}
            />
        </div>
    );
}
