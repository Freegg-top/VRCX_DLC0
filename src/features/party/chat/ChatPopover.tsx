// 跟着触发元素走的浮层：名片、置顶列表、邀请好友都用它。
//
// 自己算位置（fixed + portal），不会被消息列表的滚动容器裁掉；
// 点外面或按 Esc 关闭。

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { cn } from '@/lib/utils';

type ChatPopoverProps = {
    open: boolean;
    anchor: HTMLElement | null;
    onClose: () => void;
    side?: 'top' | 'bottom';
    align?: 'start' | 'end';
    className?: string;
    children: ReactNode;
};

const VIEWPORT_MARGIN = 8;
const ANCHOR_GAP = 6;

export function ChatPopover({
    open,
    anchor,
    onClose,
    side = 'bottom',
    align = 'start',
    className,
    children
}: ChatPopoverProps) {
    const popupRef = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState<{
        top: number;
        left: number;
    } | null>(null);

    useLayoutEffect(() => {
        if (!open || !anchor) {
            return undefined;
        }
        const update = () => {
            const anchorRect = anchor.getBoundingClientRect();
            const popupRect = popupRef.current?.getBoundingClientRect();
            const width = popupRect?.width ?? 0;
            const height = popupRect?.height ?? 0;
            const viewportWidth = window.innerWidth || 0;
            const viewportHeight = window.innerHeight || 0;

            let top =
                side === 'top'
                    ? anchorRect.top - height - ANCHOR_GAP
                    : anchorRect.bottom + ANCHOR_GAP;
            if (
                viewportHeight &&
                top + height > viewportHeight - VIEWPORT_MARGIN
            ) {
                top = anchorRect.top - height - ANCHOR_GAP;
            }
            if (top < VIEWPORT_MARGIN) {
                top = VIEWPORT_MARGIN;
            }

            let left =
                align === 'end' ? anchorRect.right - width : anchorRect.left;
            if (viewportWidth) {
                left = Math.min(
                    Math.max(VIEWPORT_MARGIN, left),
                    Math.max(
                        VIEWPORT_MARGIN,
                        viewportWidth - width - VIEWPORT_MARGIN
                    )
                );
            }
            setPosition({ top, left });
        };
        update();
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', update, true);
        };
    }, [open, anchor, side, align]);

    useEffect(() => {
        if (!open) {
            return undefined;
        }
        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node | null;
            if (!target) {
                return;
            }
            if (
                popupRef.current?.contains(target) ||
                anchor?.contains(target)
            ) {
                return;
            }
            onClose();
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('pointerdown', handlePointerDown, true);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener(
                'pointerdown',
                handlePointerDown,
                true
            );
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [open, anchor, onClose]);

    if (!open || !anchor) {
        return null;
    }

    return createPortal(
        <div
            ref={popupRef}
            data-slot="chat-popover"
            style={{
                position: 'fixed',
                top: position?.top ?? 0,
                left: position?.left ?? 0,
                visibility: position ? 'visible' : 'hidden'
            }}
            className={cn('z-50', className)}
        >
            {children}
        </div>,
        document.body
    );
}
