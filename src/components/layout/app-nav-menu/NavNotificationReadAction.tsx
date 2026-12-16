import { CheckCheckIcon } from 'lucide-react';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { cn } from '@/lib/utils';
import {
    selectHasUnreadToMark,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';
import { SidebarMenuAction } from '@/ui/shadcn/sidebar';
import { Spinner } from '@/ui/shadcn/spinner';

/** 转圈至少可见这么久：早早返回（没行可标）时也要让用户看见「点到了」。 */
const MIN_SPINNER_MS = 600;

/**
 * 通知导航项上**不需要右键**的可见「全部已读」。
 *
 * 过去只有右键菜单里有这个动作（且要求 `hasNotifications`），用户看到聚合卡的
 * 未读数字时根本找不到入口。这里常驻一个图标按钮：
 * - 可见性用 `selectHasUnreadToMark`（含后端未读口径，但不含已读的可忽略行）：
 *   没有真未读时整颗按钮不渲染，避免导航栏常驻一个点不动的图标；
 * - 默认压暗，悬停所在行或按钮本身时提亮（不抢导航项的注意力）；
 * - 从点击到结束全程转圈并禁用（store 的 progress 在收集行 / 提前返回时是 null，
 *   只看它会出现「点了没反应」的空白期）。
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
    const hasUnread = useVrcNotificationStore(selectHasUnreadToMark);
    const [isPending, setIsPending] = useState(false);
    const isMountedRef = useRef(true);
    const spinnerTimerRef = useRef<number | null>(null);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            if (spinnerTimerRef.current !== null) {
                window.clearTimeout(spinnerTimerRef.current);
                spinnerTimerRef.current = null;
            }
        };
    }, []);

    const isBusy = isMarkingAllRead || isPending;
    if (!hasUnread && !isBusy) {
        return null;
    }

    const label = isBusy
        ? t('side_panel.notification_center.marking_all_read')
        : t('nav_menu.mark_all_read');
    const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
        // 动作按钮叠在导航按钮上：既不跳转也不冒泡到条目。
        event.preventDefault();
        event.stopPropagation();
        if (isBusy) {
            return;
        }
        setIsPending(true);
        const startedAt = Date.now();
        const finish = () => {
            if (!isMountedRef.current) {
                return;
            }
            const remaining = MIN_SPINNER_MS - (Date.now() - startedAt);
            if (remaining <= 0) {
                setIsPending(false);
                return;
            }
            spinnerTimerRef.current = window.setTimeout(() => {
                spinnerTimerRef.current = null;
                if (isMountedRef.current) {
                    setIsPending(false);
                }
            }, remaining);
        };
        void (async () => {
            try {
                await onMarkAllRead();
            } catch {
                // 失败提示由 markAllNotificationsSeenWithFeedback 自己弹，这里只管收转圈。
            }
            finish();
        })();
    };
    const icon = isBusy ? (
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
                disabled={isBusy}
                className={cn(
                    // 默认压暗；悬停整行（group/menu-sub-item）或按钮本身时提亮。
                    'text-sidebar-foreground/60 group-hover/menu-sub-item:text-sidebar-accent-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring absolute top-1 flex size-5 items-center justify-center rounded-md outline-none focus-visible:ring-2 disabled:opacity-60',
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
            disabled={isBusy}
            // 只换掉默认色：基类里的 peer-hover/menu-button: / hover: 提亮变体
            // 特异性更高，不会被这里的压暗色盖掉。
            className={cn('text-sidebar-foreground/60', shifted && 'right-8')}
            onClick={handleClick}
        >
            {icon}
        </SidebarMenuAction>
    );
}
