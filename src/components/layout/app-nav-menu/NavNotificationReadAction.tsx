import { CheckCheckIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import {
    selectCanMarkAllSeen,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';
import { SidebarMenuAction } from '@/ui/shadcn/sidebar';
import { Spinner } from '@/ui/shadcn/spinner';

/**
 * 通知导航项上**不需要右键**的可见「全部已读」。
 *
 * 过去只有右键菜单里有这个动作（且要求 `hasNotifications`），用户看到聚合卡的
 * 未读数字时根本找不到入口。这里常驻一个图标按钮：
 * - 可用性用 `selectCanMarkAllSeen`（含后端未读口径），不会「卡片有数字但按钮灰着」；
 * - 没有可标的行时整颗按钮不渲染，避免导航栏常驻一个点不动的图标；
 * - 标记进行中显示转圈并禁用（与右键菜单项同一条 in-flight 语义）。
 */
export function NavNotificationReadAction({
    compact = false,
    shifted = false,
    onMarkAllRead
}: {
    /** 文件夹子项（SidebarMenuSubItem）用紧凑样式。 */
    compact?: boolean;
    /** 右侧已有快捷键角标时往左让一格。 */
    shifted?: boolean;
    onMarkAllRead: () => void | Promise<void>;
}) {
    const { t } = useTranslation();
    const isMarkingAllRead = useVrcNotificationStore(
        (state) => state.markAllSeenProgress !== null
    );
    const canMarkAllSeen = useVrcNotificationStore(selectCanMarkAllSeen);
    if (!canMarkAllSeen && !isMarkingAllRead) {
        return null;
    }

    const label = isMarkingAllRead
        ? t('side_panel.notification_center.marking_all_read')
        : t('nav_menu.mark_all_read');
    const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
        // 动作按钮叠在导航按钮上：既不跳转也不冒泡到条目。
        event.preventDefault();
        event.stopPropagation();
        if (isMarkingAllRead) {
            return;
        }
        onMarkAllRead();
    };
    const icon = isMarkingAllRead ? (
        <Spinner className="size-3.5" />
    ) : (
        <CheckCheckIcon className="size-3.5" />
    );

    if (compact) {
        return (
            <button
                type="button"
                data-nav-notification-mark-all-read=""
                aria-label={label}
                title={label}
                disabled={isMarkingAllRead}
                className={cn(
                    'text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring absolute top-1 flex size-5 items-center justify-center rounded-md outline-none focus-visible:ring-2 disabled:opacity-60',
                    shifted ? 'right-8' : 'right-1'
                )}
                onClick={handleClick}
            >
                {icon}
            </button>
        );
    }

    return (
        <SidebarMenuAction
            type="button"
            data-nav-notification-mark-all-read=""
            aria-label={label}
            title={label}
            disabled={isMarkingAllRead}
            className={cn(shifted && 'right-8')}
            onClick={handleClick}
        >
            {icon}
        </SidebarMenuAction>
    );
}
