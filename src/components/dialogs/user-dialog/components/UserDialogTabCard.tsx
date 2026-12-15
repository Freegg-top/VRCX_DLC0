import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

import { useHasUserDialogProfileBackground } from './UserDialogInfoCard';

/**
 * 资料页除「信息」外各页签共用的信息框。
 *
 * - 骨架照老版：一张卡片撑满页签内容区，工具条钉在卡片顶部，列表在卡片内部滚动；
 *   滚动条落在卡片内边距里，不会把表面顶出去，也不会把圆角切掉。
 * - 外观与信息页的卡片一致（`rounded-xl` + 细边框 + 12px 内边距；有资料页背景时
 *   `bg-card/80`，没有背景时与信息页卡片一样 `bg-card/40`）。
 * - `scroll={false}` 时卡片本体不滚动，交给内容自己滚（活动记录 / 原始 JSON /
 *   房间历史这类自带滚动区的内容）。
 */
export function UserDialogTabCard({
    toolbar,
    children,
    className,
    bodyClassName,
    scroll = true
}: {
    toolbar?: ReactNode;
    children?: ReactNode;
    className?: string;
    bodyClassName?: string;
    scroll?: boolean;
}) {
    const hasProfileBackground = useHasUserDialogProfileBackground();
    return (
        <div
            data-slot="user-dialog-tab-card"
            className={cn(
                'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border',
                hasProfileBackground ? 'bg-card/80' : 'bg-card/40',
                className
            )}
        >
            {toolbar ? (
                <div className="flex min-w-0 shrink-0 flex-col gap-2 px-3 pt-3 pb-2">
                    {toolbar}
                </div>
            ) : null}
            <div
                data-user-dialog-tab-scroll=""
                className={cn(
                    'flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-3 pb-3',
                    toolbar ? 'pt-2' : 'pt-3',
                    scroll ? 'overflow-auto' : 'overflow-hidden',
                    bodyClassName
                )}
            >
                {children}
            </div>
        </div>
    );
}
