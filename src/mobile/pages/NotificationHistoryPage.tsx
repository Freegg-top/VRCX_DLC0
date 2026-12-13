import { RefreshCwIcon, ServerOffIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useRuntimeStore } from '@/state/runtimeStore';
import { Spinner } from '@/ui/shadcn/spinner';

import { buildNotificationHistoryActions } from '../components/notifications/notificationHistoryModel';
import {
    getNotificationHistoryRowHeight,
    NotificationRow,
    type NotificationListRow
} from '../components/notifications/NotificationRow';
import type {
    MobileNotificationActionKey,
    MobileNotificationRow
} from '../components/notifications/notificationRowModel';
import {
    MOBILE_NOTIFICATION_HISTORY_ROW_OWNER_MISSING,
    useNotificationHistory
} from '../components/notifications/useNotificationHistory';
import { VirtualRowList } from '../components/VirtualRowList';
import { describeMobileCommandError } from '../runtime/mobileHost';

/**
 * 通知历史页（推入页）。
 *
 * 通知页只管「当前」窗口；这里是完整存档：已过期 / 已隐藏 / 更早的记录都在，
 * 按时间倒序，游标翻页 + 虚拟滚动。
 *
 * 只读为主：行上只有「标为已读」「隐藏并过期」，接受邀请 / 接受好友请求 /
 * 回应 boop 这类会改远端关系的写操作不在这里做。
 */
export function NotificationHistoryPage() {
    const { t } = useTranslation('mobile');
    const { state, loadFirstPage, loadOlder, runAction } =
        useNotificationHistory();
    const currentUserId = useRuntimeStore(
        (state_) => state_.auth.currentUserId ?? ''
    );
    const [actionError, setActionError] = useState<string | null>(null);

    useEffect(() => {
        void loadFirstPage();
    }, [loadFirstPage]);

    const listRows = useMemo<NotificationListRow[]>(() => {
        const next: NotificationListRow[] = state.rows.map((row) => ({
            kind: 'row',
            key: row.id,
            row
        }));
        if (state.rows.length) {
            next.push({ kind: 'footer', key: 'footer' });
        }
        return next;
    }, [state.rows]);

    const getRowHeight = useCallback(
        (item: NotificationListRow) =>
            getNotificationHistoryRowHeight(item, currentUserId),
        [currentUserId]
    );

    const handleAction = useCallback(
        (row: MobileNotificationRow, key: MobileNotificationActionKey) => {
            // 行上只会出现「标为已读 / 隐藏并过期」；其余动作键即使传进来也不执行。
            if (key !== 'mark-read' && key !== 'hide') {
                return;
            }
            setActionError(null);
            void runAction(row, key).catch((failure: unknown) => {
                // 聚合态拿不到行 owner：动作被拒绝，给专门文案。
                if (
                    failure instanceof Error &&
                    failure.message ===
                        MOBILE_NOTIFICATION_HISTORY_ROW_OWNER_MISSING
                ) {
                    setActionError(t('accounts.row_action.owner_missing'));
                    return;
                }
                setActionError(
                    t('notifications.action_failed', {
                        message: describeMobileCommandError(failure)
                    })
                );
            });
        },
        [runAction, t]
    );

    const canLoadOlder = state.hasMore && Boolean(state.cursor);

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="border-border flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
                <span className="text-muted-foreground min-w-0 flex-1 truncate text-sm">
                    {state.rows.length
                        ? t('notifications.history_count', {
                              count: state.rows.length
                          })
                        : ''}
                </span>
                <button
                    type="button"
                    aria-label={t('notifications.history_refresh')}
                    disabled={state.refreshing}
                    onClick={() => void loadFirstPage()}
                    className="text-muted-foreground flex size-11 shrink-0 items-center justify-center rounded-full active:bg-[var(--state-pressed-surface)] disabled:opacity-60"
                >
                    {state.refreshing ? (
                        <Spinner className="size-5" />
                    ) : (
                        <RefreshCwIcon className="size-5" />
                    )}
                </button>
            </div>

            <p className="text-muted-foreground border-border shrink-0 border-b px-3 py-2 text-xs leading-relaxed">
                {t('notifications.history_hint')}
            </p>

            {actionError ? (
                <p
                    role="alert"
                    className="text-destructive border-border shrink-0 border-b px-3 py-1.5 text-xs"
                >
                    {actionError}
                </p>
            ) : null}

            {state.status === 'error' && state.error ? (
                <p
                    role="alert"
                    className="text-destructive border-border shrink-0 border-b px-3 py-1.5 text-xs"
                >
                    {t('notifications.error_detail', {
                        message: state.error
                    })}
                </p>
            ) : null}

            {state.status === 'loading' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3">
                    <Spinner className="size-6" />
                    <p className="text-sm">{t('notifications.loading')}</p>
                </div>
            ) : state.status === 'host-unavailable' ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
                    <ServerOffIcon className="size-7" />
                    <p className="text-foreground text-base font-medium">
                        {t('notifications.host_unavailable')}
                    </p>
                    <p className="max-w-sm text-sm leading-relaxed">
                        {t('notifications.host_unavailable_hint')}
                    </p>
                </div>
            ) : state.status === 'error' && !state.rows.length ? (
                <div className="text-muted-foreground flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
                    <p className="text-sm">
                        {state.error
                            ? t('notifications.error_detail', {
                                  message: state.error
                              })
                            : t('notifications.error')}
                    </p>
                    <button
                        type="button"
                        onClick={() => void loadFirstPage()}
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
                    ariaLabel={t('notifications.history_title')}
                    renderRow={(item) =>
                        item.kind === 'row' ? (
                            <NotificationRow
                                row={item.row}
                                currentUserId={currentUserId}
                                pending={state.pendingIds.includes(item.row.id)}
                                actions={buildNotificationHistoryActions(
                                    item.row,
                                    currentUserId
                                )}
                                onAction={handleAction}
                            />
                        ) : (
                            <div className="flex h-full items-center justify-center px-4">
                                {state.loadingMore ? (
                                    <span className="text-muted-foreground flex items-center gap-2 text-sm">
                                        <Spinner className="size-4" />
                                        {t('notifications.loading_more')}
                                    </span>
                                ) : canLoadOlder ? (
                                    <button
                                        type="button"
                                        onClick={() => void loadOlder()}
                                        className="border-border min-h-11 rounded-full border px-5 text-sm active:bg-[var(--state-pressed-surface)]"
                                    >
                                        {t('notifications.history_load_more')}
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
                        <div className="text-muted-foreground flex flex-1 items-center justify-center px-6 text-center">
                            <p className="text-sm">
                                {t('notifications.history_empty')}
                            </p>
                        </div>
                    }
                />
            )}
        </div>
    );
}
