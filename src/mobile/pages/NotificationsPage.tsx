import {
    CheckCheckIcon,
    HistoryIcon,
    RefreshCwIcon,
    ServerOffIcon
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { useShallow } from 'zustand/react/shallow';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { MobileAccountMark } from '../components/accounts/MobileAccountMark';
import { useMobileAccountScope } from '../components/accounts/useMobileAccountScope';
import {
    getNotificationRowHeight,
    NotificationRow,
    type NotificationListRow
} from '../components/notifications/NotificationRow';
import {
    normalizeNotificationText,
    type MobileNotificationActionKey,
    type MobileNotificationRow
} from '../components/notifications/notificationRowModel';
import { VirtualRowList } from '../components/VirtualRowList';
import { describeMobileCommandError } from '../runtime/mobileHost';
import {
    loadMobileNotifications,
    loadOlderMobileNotifications,
    markAllMobileNotificationsRead,
    MOBILE_NOTIFICATION_ROW_OWNER_MISSING,
    refreshMobileNotifications,
    runMobileNotificationAction
} from '../runtime/notificationsController';
import { useMobileNotificationsStore } from '../state/mobileNotificationsStore';

/**
 * 通知页。
 *
 * 顶栏：后端口径的未读数（聚合态 = 各账号合计）+「全部已读」+「查看历史」+ 刷新；
 * 列表：虚拟滚动（行高按「有没有动作按钮」取固定值）+ 尾行「加载更早」；
 * 动作：接受邀请 / 拒绝 / 回应 boop / 隐藏并过期 / 标为已读，按**行 owner** 执行，
 * 聚合态拿不到 owner 即拒绝；失败时在顶栏下方给一行错误。
 */
export function NotificationsPage() {
    const { t } = useTranslation('mobile');
    const {
        status,
        error,
        rows,
        cursor,
        hasMore,
        loadingMore,
        refreshing,
        markingAll,
        pendingIds,
        unreadCount
    } = useMobileNotificationsStore(
        useShallow((state) => ({
            status: state.status,
            error: state.error,
            rows: state.rows,
            cursor: state.cursor,
            hasMore: state.hasMore,
            loadingMore: state.loadingMore,
            refreshing: state.refreshing,
            markingAll: state.markingAll,
            pendingIds: state.pendingIds,
            unreadCount: state.unreadCount
        }))
    );
    const currentUserId = useRuntimeStore(
        (state) => state.auth.currentUserId ?? ''
    );
    const [actionError, setActionError] = useState<string | null>(null);
    const navigate = useNavigate();
    const {
        mode: scopeMode,
        identitiesById,
        accounts
    } = useMobileAccountScope();
    // 行上的账号标识只在合流态显示（聚焦态只有一种归属，没有意义）。
    const showOwnerMarks = scopeMode === 'aggregate';
    const accountNamesById = useMemo(() => {
        const names: Record<string, string> = {};
        for (const account of accounts) {
            names[account.userId] = account.displayName;
        }
        return names;
    }, [accounts]);

    useEffect(() => {
        void loadMobileNotifications();
    }, []);

    const listRows = useMemo<NotificationListRow[]>(() => {
        const next: NotificationListRow[] = rows.map((row) => ({
            kind: 'row',
            key: row.id,
            row
        }));
        if (rows.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [rows]);

    const getRowHeight = useCallback(
        (item: NotificationListRow) =>
            getNotificationRowHeight(item, currentUserId),
        [currentUserId]
    );

    const handleAction = useCallback(
        (row: MobileNotificationRow, key: MobileNotificationActionKey) => {
            setActionError(null);
            void runMobileNotificationAction(row, key).catch(
                (actionFailure: unknown) => {
                    // 聚合态拿不到行 owner：动作被拒绝，给专门文案。
                    if (
                        actionFailure instanceof Error &&
                        actionFailure.message ===
                            MOBILE_NOTIFICATION_ROW_OWNER_MISSING
                    ) {
                        setActionError(t('accounts.row_action.owner_missing'));
                        return;
                    }
                    setActionError(
                        t('notifications.action_failed', {
                            message: describeMobileCommandError(actionFailure)
                        })
                    );
                }
            );
        },
        [t]
    );

    const handleMarkAll = useCallback(() => {
        setActionError(null);
        void markAllMobileNotificationsRead().catch((markFailure: unknown) => {
            setActionError(
                t('notifications.action_failed', {
                    message: describeMobileCommandError(markFailure)
                })
            );
        });
    }, [t]);

    const canLoadOlder = hasMore && Boolean(cursor);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
                <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
                    {unreadCount === null
                        ? ''
                        : t('notifications.unread_count', {
                              count: unreadCount
                          })}
                </span>
                <button
                    type="button"
                    disabled={markingAll || !unreadCount}
                    onClick={handleMarkAll}
                    className="border-border flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm active:bg-[var(--state-pressed-surface)] disabled:opacity-50"
                >
                    {markingAll ? (
                        <Spinner className="size-4" />
                    ) : (
                        <CheckCheckIcon className="size-4" />
                    )}
                    <span>
                        {markingAll
                            ? t('notifications.marking_all_read')
                            : t('notifications.mark_all_read')}
                    </span>
                </button>
                <button
                    type="button"
                    title={t('notifications.history_entry_desc')}
                    onClick={() => navigate('/notifications/history')}
                    className="border-border flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-sm active:bg-[var(--state-pressed-surface)]"
                >
                    <HistoryIcon className="size-4" />
                    <span>{t('notifications.history_entry')}</span>
                </button>
                <button
                    type="button"
                    aria-label={t('notifications.refresh')}
                    disabled={refreshing}
                    onClick={() => void refreshMobileNotifications()}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                >
                    {refreshing ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            {actionError ? (
                <p
                    role="alert"
                    className="text-destructive border-border shrink-0 border-b px-3 py-1.5 text-xs"
                >
                    {actionError}
                </p>
            ) : null}

            {status === 'loading' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('notifications.loading')}</p>
                </div>
            ) : status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('notifications.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('notifications.host_unavailable_hint')}
                    </p>
                </div>
            ) : status === 'error' && !rows.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <p className="text-sm">
                        {error
                            ? t('notifications.error_detail', {
                                  message: error
                              })
                            : t('notifications.error')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void loadMobileNotifications()}
                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                    >
                        {t('common.retry')}
                    </button>
                </div>
            ) : (
                <VirtualRowList
                    rows={listRows}
                    getRowHeight={getRowHeight}
                    getRowKey={(item) => item.key}
                    ariaLabel={t('notifications.title')}
                    renderRow={(item) =>
                        item.kind === 'row' ? (
                            <div className="relative h-full w-full">
                                <NotificationRow
                                    row={item.row}
                                    currentUserId={currentUserId}
                                    pending={pendingIds.includes(item.row.id)}
                                    onAction={handleAction}
                                />
                                {showOwnerMarks &&
                                normalizeNotificationText(
                                    item.row.ownerUserId
                                ) &&
                                identitiesById[
                                    normalizeNotificationText(
                                        item.row.ownerUserId
                                    )
                                ] ? (
                                    // 行归属账号角标：压在头像左上角，不占版式。
                                    <span className="bg-background pointer-events-none absolute top-[13px] left-[23px] flex rounded-full p-px">
                                        <MobileAccountMark
                                            identity={
                                                identitiesById[
                                                    normalizeNotificationText(
                                                        item.row.ownerUserId
                                                    )
                                                ]
                                            }
                                            size={14}
                                            label={
                                                accountNamesById[
                                                    normalizeNotificationText(
                                                        item.row.ownerUserId
                                                    )
                                                ] ?? undefined
                                            }
                                        />
                                    </span>
                                ) : null}
                            </div>
                        ) : (
                            <div className="flex h-full items-center justify-center px-4">
                                {loadingMore ? (
                                    <span className="text-muted-foreground flex items-center gap-2 text-sm">
                                        <Spinner className="size-4" />
                                        {t('notifications.loading_more')}
                                    </span>
                                ) : canLoadOlder ? (
                                    <button
                                        type="button"
                                        onClick={() =>
                                            void loadOlderMobileNotifications()
                                        }
                                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                    >
                                        {t('notifications.load_more')}
                                    </button>
                                ) : (
                                    <span className="text-muted-foreground text-xs">
                                        {t('notifications.all_loaded')}
                                    </span>
                                )}
                            </div>
                        )
                    }
                    emptyState={
                        <div className="text-muted-foreground flex flex-1 items-center justify-center px-6">
                            <p className="text-sm">
                                {t('notifications.empty')}
                            </p>
                        </div>
                    }
                />
            )}
        </div>
    );
}
