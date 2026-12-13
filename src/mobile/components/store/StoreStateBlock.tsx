import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Spinner } from '@/ui/shadcn/spinner';

/**
 * 商城页的整块状态（加载中 / 空态 / 失败态 / 未连接宿主）。
 *
 * 口径照移动端其它页面：居中一列 + 一句主文案 + 可选说明 + 可选操作按钮。
 */
export function StoreStateBlock({
    icon: Icon,
    title,
    description,
    busy = false,
    action
}: {
    icon?: LucideIcon;
    title: string;
    description?: string;
    busy?: boolean;
    action?: ReactNode;
}) {
    return (
        <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            {busy ? (
                <Spinner className="size-6" />
            ) : Icon ? (
                <Icon className="size-7" />
            ) : null}
            <p className="text-foreground text-base font-medium">{title}</p>
            {description ? (
                <p className="max-w-sm text-sm leading-relaxed">
                    {description}
                </p>
            ) : null}
            {action}
        </div>
    );
}
