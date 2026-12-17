// 播放器里的浮层（弹幕设置、下载菜单）。
//
// 和 `ui/shadcn/popover` 用的是同一套 Base UI 部件，区别只有两点：
// - 弹层渲染到播放器根节点里（而不是 body），所以层级永远压在播放器之上，
//   也不受外层弹窗的焦点 / aria 处理影响；
// - 弹层高度受播放器高度约束，小播放器里超出部分自己滚动。

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';

import { cn } from '@/lib/utils';

export function PlayerPopover(props: PopoverPrimitive.Root.Props) {
    return <PopoverPrimitive.Root {...props} />;
}

export function PlayerPopoverTrigger(props: PopoverPrimitive.Trigger.Props) {
    return <PopoverPrimitive.Trigger {...props} />;
}

export function PlayerPopoverContent({
    className,
    align = 'end',
    side = 'top',
    sideOffset = 8,
    container,
    ...props
}: PopoverPrimitive.Popup.Props &
    Pick<PopoverPrimitive.Positioner.Props, 'align' | 'side' | 'sideOffset'> & {
        /** 弹层挂到哪个元素里（播放器根节点下的专用容器） */
        container: HTMLElement;
    }) {
    return (
        <PopoverPrimitive.Portal container={container}>
            <PopoverPrimitive.Positioner
                align={align}
                side={side}
                sideOffset={sideOffset}
                className="z-30 outline-none"
            >
                <PopoverPrimitive.Popup
                    data-slot="player-popover-content"
                    className={cn(
                        'bg-popover text-popover-foreground ring-foreground/10 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95 z-30 flex w-72 origin-(--transform-origin) flex-col rounded-lg text-sm shadow-md ring-1 outline-hidden duration-100',
                        className
                    )}
                    {...props}
                />
            </PopoverPrimitive.Positioner>
        </PopoverPrimitive.Portal>
    );
}
