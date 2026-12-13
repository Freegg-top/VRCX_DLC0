import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

import { formatRelativeTime } from '@/lib/dateTime';
import { useMinuteNowMs } from '@/lib/useMinuteNowMs';
import { cn } from '@/lib/utils';
import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAvatar } from '../MobileAvatar';
import { buildNotificationHistoryActions } from './notificationHistoryModel';
import {
    buildMobileNotificationActions,
    isMobileNotificationExpired,
    isMobileNotificationUnread,
    normalizeNotificationText,
    notificationBodyText,
    notificationContextText,
    notificationImageUrl,
    notificationSenderName,
    notificationTypeLabelKey,
    type MobileNotificationAction,
    type MobileNotificationActionKey,
    type MobileNotificationRow
} from './notificationRowModel';

/** 无动作行的高度（px）：圆点 + 头像 + 三行文字。 */
export const NOTIFICATION_ROW_HEIGHT = 80;
/** 动作按钮行额外占用的高度（px）：44px 按钮 + 间距。 */
export const NOTIFICATION_ROW_ACTIONS_HEIGHT = 48;

export type NotificationListRow =
    | { kind: 'row'; key: string; row: MobileNotificationRow }
    | { kind: 'footer'; key: string };

/** 「加载更早」尾行高度（px）。 */
export const NOTIFICATION_FOOTER_HEIGHT = 72;

/** 行高：带动作按钮的行多一段（虚拟滚动按行取固定高度）。 */
export function getNotificationRowHeight(
    item: NotificationListRow,
    currentUserId: string
): number {
    if (item.kind === 'footer') {
        return NOTIFICATION_FOOTER_HEIGHT;
    }
    return buildMobileNotificationActions(item.row, currentUserId).length
        ? NOTIFICATION_ROW_HEIGHT + NOTIFICATION_ROW_ACTIONS_HEIGHT
        : NOTIFICATION_ROW_HEIGHT;
}

/** 历史页行高：动作集合比通知页窄（只有标为已读 / 隐藏并过期）。 */
export function getNotificationHistoryRowHeight(
    item: NotificationListRow,
    currentUserId: string
): number {
    if (item.kind === 'footer') {
        return NOTIFICATION_FOOTER_HEIGHT;
    }
    return buildNotificationHistoryActions(item.row, currentUserId).length
        ? NOTIFICATION_ROW_HEIGHT + NOTIFICATION_ROW_ACTIONS_HEIGHT
        : NOTIFICATION_ROW_HEIGHT;
}

/**
 * 通知行卡片。
 *
 * 桌面是带头像 / 链接 / 悬停菜单的表格行；手机端固定为「圆点 + 头像 + 三行文字
 * + 一排动作按钮」，动作按钮每个 44px 高，同一行最多三个。
 */
export function NotificationRow({
    row,
    currentUserId,
    pending,
    onAction,
    actions: actionsOverride
}: {
    row: MobileNotificationRow;
    currentUserId: string;
    pending: boolean;
    onAction: (
        row: MobileNotificationRow,
        key: MobileNotificationActionKey
    ) => void;
    /** 动作集合覆盖（历史页只给「标为已读 / 隐藏并过期」）；缺省按通知页口径。 */
    actions?: MobileNotificationAction[];
}) {
    const { t } = useTranslation('mobile');
    const nowMs = useMinuteNowMs();
    const endpoint = useRuntimeStore((state) => state.auth.currentUserEndpoint);

    const senderUserId = normalizeNotificationText(row.senderUserId);
    const senderName =
        notificationSenderName(row) || t('notifications.unknown_sender');
    const typeLabel = t(notificationTypeLabelKey(row.type));
    const body = notificationBodyText(row);
    const context = notificationContextText(row);
    const imageUrl = notificationImageUrl(row, endpoint || null);
    const unread = isMobileNotificationUnread(row);
    const expired = isMobileNotificationExpired(row);
    const createdAt = normalizeNotificationText(
        row.createdAt || row.created_at
    );
    const timeLabel = createdAt
        ? formatRelativeTime(Date.parse(createdAt), {
              nowMs,
              style: 'short',
              minUnit: 'minute'
          })
        : '-';
    const actions =
        actionsOverride ?? buildMobileNotificationActions(row, currentUserId);
    const profileUserId = senderUserId.startsWith('usr_') ? senderUserId : '';

    const avatar = (
        <MobileAvatar
            imageUrl={imageUrl}
            name={senderName}
            className="size-11 [&_img]:size-full"
        />
    );

    return (
        <div className="flex h-full w-full flex-col justify-center gap-1 px-3 py-2">
            <div className="flex min-w-0 items-start gap-2">
                <span className="mt-1.5 flex w-2 shrink-0 justify-center">
                    {unread ? (
                        <span className="bg-primary size-2 rounded-full">
                            <span className="sr-only">
                                {t('notifications.unread')}
                            </span>
                        </span>
                    ) : null}
                </span>
                {profileUserId ? (
                    // 链接自身是 flex 容器 + 固定 44×44：头像 span 才会被块化，
                    // `size-11` 才生效（否则内联 span 没有尺寸，渲染成 ~22px，
                    // 「查看资料」的热区就低于 44px 下限，行账号角标也会压在小头像上）。
                    <Link
                        to={`/friend/${encodeURIComponent(profileUserId)}`}
                        aria-label={t('notifications.actions.open_profile')}
                        className="mobile-pressable flex size-11 shrink-0 items-center justify-center rounded-full"
                    >
                        {avatar}
                    </Link>
                ) : (
                    avatar
                )}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-1.5 text-xs">
                        <span
                            className={cn(
                                'min-w-0 truncate',
                                unread
                                    ? 'text-foreground font-medium'
                                    : 'text-muted-foreground'
                            )}
                        >
                            {senderName}
                        </span>
                        <span
                            aria-hidden="true"
                            className="text-muted-foreground"
                        >
                            ·
                        </span>
                        <time
                            className="text-muted-foreground shrink-0 tabular-nums"
                            dateTime={createdAt}
                        >
                            {timeLabel}
                        </time>
                        {expired ? (
                            <span className="text-muted-foreground shrink-0">
                                · {t('notifications.expired')}
                            </span>
                        ) : null}
                    </span>
                    <span className="truncate text-sm">
                        <span className="text-muted-foreground">
                            {typeLabel}
                        </span>
                        {body ? <span>{` · ${body}`}</span> : null}
                    </span>
                    {context ? (
                        <span className="text-muted-foreground truncate text-xs">
                            {context}
                        </span>
                    ) : null}
                </span>
            </div>

            {actions.length ? (
                <div className="flex items-center gap-2 pl-4">
                    {actions.map((action) => (
                        <button
                            key={action.key}
                            type="button"
                            disabled={pending}
                            onClick={() => onAction(row, action.key)}
                            className={cn(
                                'flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-sm disabled:opacity-60',
                                action.primary
                                    ? 'bg-primary text-primary-foreground'
                                    : 'border-border border active:bg-[var(--state-pressed-surface)]'
                            )}
                        >
                            {pending ? (
                                <Spinner className="size-4" />
                            ) : (
                                <span className="truncate">
                                    {t(action.labelKey)}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
            ) : null}
        </div>
    );
}
