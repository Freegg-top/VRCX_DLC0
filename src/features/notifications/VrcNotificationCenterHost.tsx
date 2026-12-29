import { BellIcon, CheckCheckIcon, RefreshCcwIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';

import { InviteMessageDialog } from '@/components/dialogs/InviteMessageDialog';
import { invalidateGroupJoinRequestCount } from '@/components/hosts/tools-dialogs/group-moderation/useGroupJoinRequestCounts';
import { BoopReplyDialog } from '@/features/notifications/components/NotificationViewParts';
import { NotificationDrawerList } from '@/features/notifications/drawer/NotificationDrawerList';
import { mergeSessionReadBoops } from '@/features/notifications/drawer/sessionReadBoops';
import { NotificationActionPendingContext } from '@/features/notifications/notificationActionPending';
import type {
    NotificationDialogRequest,
    NotificationRow
} from '@/features/notifications/notificationPageTypes';
import { useNotificationActions } from '@/features/notifications/useNotificationActions';
import { useNotificationTypeLabel } from '@/features/notifications/useNotificationTypeLabel';
import { userFacingErrorMessage } from '@/lib/errorDisplay';
import { preserveAppTitleBarOnOpenChange } from '@/lib/overlayTitlebar';
import { cn } from '@/lib/utils';
import { openWorldDialog } from '@/services/dialogService';
import { recordToolOpen } from '@/services/telemetry/telemetryToolUsage';
import { toast } from '@/services/toastService';
import {
    markVrcNotificationsRead,
    refreshVrcNotificationsForCurrentUser,
    setVrcNotificationCenterOpen
} from '@/services/vrcNotificationService';
import { isUnseenNotification } from '@/shared/utils/notificationSeen';
import { useShellStore } from '@/state/shellStore';
import {
    selectCanMarkAllSeen,
    useVrcNotificationStore
} from '@/state/vrcNotificationStore';
import { Badge } from '@/ui/shadcn/badge';
import { Button } from '@/ui/shadcn/button';
import {
    Sheet,
    SheetClose,
    SheetContent,
    SheetHeader,
    SheetTitle
} from '@/ui/shadcn/sheet';
import { Spinner } from '@/ui/shadcn/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/shadcn/tooltip';

import { useBoopAutoRead } from './useBoopAutoRead';
import { useFinishingProgress } from './useFinishingProgress';
import { useNotificationRuntime } from './useNotificationRuntime';

type InviteResponseSlotPayload = {
    imageData: string;
    notification: NotificationRow;
    row: {
        slot: number;
    };
};

export function VrcNotificationCenterHost() {
    const { t } = useTranslation();
    const notificationTypeLabel = useNotificationTypeLabel();
    const {
        canInviteFromCurrentLocation,
        currentInviteLocation,
        currentUserId,
        endpoint,
        isLocalUserVrcPlusSupporter
    } = useNotificationRuntime();
    const sidebarWindowMode = useShellStore(
        (state) => state.windowDisplayMode === 'sidebar'
    );
    const isCenterOpen = useVrcNotificationStore((state) => state.isCenterOpen);
    const categories = useVrcNotificationStore((state) => state.categories);
    const rows = useVrcNotificationStore((state) => state.rows);
    const unseenCount = useVrcNotificationStore((state) => state.unseenCount);
    const canMarkAllSeen = useVrcNotificationStore(selectCanMarkAllSeen);
    const markAllSeenDone = useVrcNotificationStore(
        (state) => state.markAllSeenProgress?.done ?? null
    );
    const markAllSeenTotal = useVrcNotificationStore(
        (state) => state.markAllSeenProgress?.total ?? 0
    );
    const isMarkingAllSeen = markAllSeenDone !== null;
    const markAllSeenBar = useFinishingProgress(
        markAllSeenDone,
        markAllSeenTotal
    );
    // 聚焦 / 单账号态只标当前账号：按钮文字写明范围，避免用户以为跨账号清完了。
    const isSingleAccountScope = useVrcNotificationStore(
        (state) => state.viewScope.kind === 'owner'
    );
    const markAllSeenLabel = isMarkingAllSeen
        ? t('side_panel.notification_center.marking_all_read')
        : isSingleAccountScope
          ? t('side_panel.notification_center.mark_all_read_account')
          : t('side_panel.notification_center.mark_all_read');
    const loadStatus = useVrcNotificationStore((state) => state.loadStatus);
    const detail = useVrcNotificationStore((state) => state.detail);
    const [inviteResponseRequest, setInviteResponseRequest] =
        useState<NotificationDialogRequest>(null);
    const [boopReplyRequest, setBoopReplyRequest] =
        useState<NotificationRow | null>(null);
    const {
        acceptFriendRequest,
        acceptRequestInvite,
        deleteNotification,
        hideNotification,
        markAllSeen,
        markSeen,
        pendingNotificationKeys,
        sendBoopReply,
        sendInviteResponseSlot,
        sendInviteResponseWithMessage,
        sendNotificationResponse
    } = useNotificationActions({
        canInviteFromCurrentLocation,
        currentInviteLocation,
        currentUserId: currentUserId ?? undefined,
        notificationTypeLabel,
        reload: refreshVrcNotificationsForCurrentUser,
        setBoopReplyRequest,
        setInviteResponseRequest
    });

    const navigate = useNavigate();

    function markAllRead() {
        void markAllSeen();
    }

    // 本次打开期间见过未读的戳一戳：被自动标已读之后仍然要留在抽屉里（store 的派生
    // 逻辑会把已读的戳一戳从 recent 里过滤掉），否则用户点开通知中心只会看到它闪一下
    // 就消失，抽屉看起来是空的。
    // 集合记在 ref 里（订阅在 store 变更时同步执行，早于本次重渲染）；渲染读的是它的
    // state 镜像 —— 集合真的变大了才同步一次，既不漏行也不做无谓重渲染。
    const sessionBoopIdsRef = useRef<Set<string>>(new Set());
    const [sessionBoopIds, setSessionBoopIds] = useState<ReadonlySet<string>>(
        () => new Set()
    );
    useEffect(() => {
        if (!isCenterOpen) {
            sessionBoopIdsRef.current = new Set();
            setSessionBoopIds(new Set());
            return undefined;
        }
        const collectUnreadBoops = (nextRows: readonly NotificationRow[]) => {
            const ids = sessionBoopIdsRef.current;
            let added = false;
            for (const row of nextRows) {
                const id = typeof row?.id === 'string' ? row.id : '';
                if (
                    id &&
                    !ids.has(id) &&
                    row.type === 'boop' &&
                    isUnseenNotification(row)
                ) {
                    ids.add(id);
                    added = true;
                }
            }
            if (added) {
                setSessionBoopIds(new Set(ids));
            }
        };
        // 关 → 开：清空后重新记；开着期间 rows 一变就把新到的未读戳一戳记下来。
        sessionBoopIdsRef.current = new Set();
        collectUnreadBoops(useVrcNotificationStore.getState().rows);
        const unsubscribe = useVrcNotificationStore.subscribe(
            (state, previousState) => {
                if (state.rows !== previousState.rows) {
                    collectUnreadBoops(state.rows);
                }
            }
        );
        return () => {
            unsubscribe();
            sessionBoopIdsRef.current = new Set();
        };
    }, [isCenterOpen]);

    const drawerCategories = useMemo(
        () => mergeSessionReadBoops(categories, sessionBoopIds, rows),
        [categories, rows, sessionBoopIds]
    );

    // 通知中心开着时，未读的戳一戳自动标已读（与「标记已读」按钮同一个 markSeen）。
    useBoopAutoRead(isCenterOpen, markSeen);

    // 旧 VRCX 口径：关掉通知中心 = 看过的那批戳一戳算已读。
    // 只认 open → closed 这一次转换（挂载即关闭、没开过都无事可做）；
    // 邀请 / 好友请求保持今天的行为 —— 处理掉之前一直留在未读里。
    const wasCenterOpenRef = useRef(false);
    useEffect(() => {
        if (isCenterOpen) {
            wasCenterOpenRef.current = true;
            return;
        }
        if (!wasCenterOpenRef.current) {
            return;
        }
        wasCenterOpenRef.current = false;
        const unseenBoops = useVrcNotificationStore
            .getState()
            .rows.filter(
                (row) => row.type === 'boop' && isUnseenNotification(row)
            );
        if (!unseenBoops.length) {
            return;
        }
        markVrcNotificationsRead(unseenBoops).catch((error: unknown) => {
            console.debug(
                '[vrc-notification] mark boops read on close failed:',
                error
            );
        });
    }, [isCenterOpen]);

    // 上游把刷新抽成了函数（顶栏按钮与错误态的「重试」共用同一套报错文案）。
    function refresh() {
        refreshVrcNotificationsForCurrentUser().catch((error: unknown) => {
            toast.add({
                type: 'error',
                title: userFacingErrorMessage(
                    error,
                    t(
                        'host.vrc_notification_center.toast.failed_to_refresh_notifications'
                    )
                )
            });
        });
    }

    function handleOpenChange(open: boolean) {
        if (!open) {
            setInviteResponseRequest(null);
            setBoopReplyRequest(null);
        }
        setVrcNotificationCenterOpen(open);
    }

    function joinQueueReady(notification: NotificationRow) {
        const location = String(notification?.location || '').trim();
        if (!location) {
            return;
        }
        openWorldDialog({
            worldId: location,
            title:
                notification?.worldName ||
                notification?.details?.worldName ||
                ''
        });
    }

    function openGroupModeration(groupId: string) {
        handleOpenChange(false);
        void invalidateGroupJoinRequestCount(groupId);
        recordToolOpen('group-moderation');
        navigate(`/tools/group-moderation/${groupId}`);
    }

    function navigateToTable() {
        handleOpenChange(false);
        window.location.hash = '#/notification?fromCenter=1';
    }

    return (
        <>
            <Sheet
                open={isCenterOpen}
                modal="trap-focus"
                onOpenChange={(open, eventDetails) => {
                    if (preserveAppTitleBarOnOpenChange(open, eventDetails)) {
                        return;
                    }
                    handleOpenChange(open);
                }}
            >
                <SheetContent
                    side="right"
                    variant="inset"
                    showCloseButton={false}
                    className={cn(
                        'flex w-full! flex-col gap-0 p-0 sm:max-w-[40rem]!',
                        sidebarWindowMode &&
                            'm-4 w-[calc(100%-(--spacing(8)))]! rounded-2xl border'
                    )}
                >
                    <SheetHeader className="relative border-b px-4 py-3">
                        <div className="flex items-center justify-between gap-3">
                            <SheetTitle className="flex items-center gap-2 text-base">
                                <BellIcon className="text-muted-foreground size-4" />
                                {t('side_panel.notification_center.title')}
                                {unseenCount ? (
                                    <Badge
                                        variant="default"
                                        className="h-5 min-w-5 justify-center px-1.5 tabular-nums"
                                    >
                                        {unseenCount}
                                    </Badge>
                                ) : null}
                            </SheetTitle>
                            <div className="flex items-center gap-0.5">
                                {/* 顶栏布局按我们的：「全部已读」带文字 + 独立的刷新按钮
                                    （上游把它们收进了「更多操作」下拉，这里不采用）。 */}
                                {isMarkingAllSeen ? (
                                    <span className="text-muted-foreground mr-1 text-xs tabular-nums">
                                        {markAllSeenDone} / {markAllSeenTotal}
                                    </span>
                                ) : null}
                                {/* 「全部已读」带文字：只有图标时用户找不到入口 */}
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    data-notification-mark-all-read=""
                                    disabled={!canMarkAllSeen}
                                    onClick={markAllRead}
                                >
                                    {isMarkingAllSeen ? (
                                        <Spinner data-icon="inline-start" />
                                    ) : (
                                        <CheckCheckIcon data-icon="inline-start" />
                                    )}
                                    {markAllSeenLabel}
                                </Button>
                                <Tooltip>
                                    <TooltipTrigger
                                        render={
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="icon-sm"
                                                aria-label={t(
                                                    'view.notification.refresh_tooltip'
                                                )}
                                                disabled={
                                                    loadStatus === 'running'
                                                }
                                                onClick={refresh}
                                            >
                                                {loadStatus === 'running' ? (
                                                    <Spinner data-icon="inline-start" />
                                                ) : (
                                                    <RefreshCcwIcon data-icon="inline-start" />
                                                )}
                                            </Button>
                                        }
                                    />
                                    <TooltipContent>
                                        {t('view.notification.refresh_tooltip')}
                                    </TooltipContent>
                                </Tooltip>
                                <SheetClose
                                    render={
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            aria-label={t(
                                                'common.actions.close'
                                            )}
                                        />
                                    }
                                >
                                    <XIcon data-icon="inline-start" />
                                </SheetClose>
                            </div>
                        </div>
                        {detail ? (
                            <div className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-xs">
                                <span>
                                    {userFacingErrorMessage(
                                        detail,
                                        t(
                                            'view.notifications.toast.failed_to_load_notifications'
                                        )
                                    )}
                                </span>
                                {loadStatus === 'error' ? (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="xs"
                                        className="shrink-0"
                                        onClick={() => {
                                            refreshVrcNotificationsForCurrentUser().catch(
                                                () => {}
                                            );
                                        }}
                                    >
                                        {t('common.action.retry')}
                                    </Button>
                                ) : null}
                            </div>
                        ) : null}
                        {markAllSeenBar.isVisible ? (
                            <div
                                role="progressbar"
                                aria-label={markAllSeenLabel}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-valuenow={Math.round(
                                    markAllSeenBar.percent
                                )}
                                className={cn(
                                    'bg-primary absolute -bottom-px left-0 h-0.5 transition-[width,opacity] duration-300',
                                    markAllSeenBar.isFinishing && 'opacity-0'
                                )}
                                style={{
                                    width: `${markAllSeenBar.percent}%`,
                                    transitionDelay: markAllSeenBar.isFinishing
                                        ? '0ms, 300ms'
                                        : undefined
                                }}
                            />
                        ) : null}
                    </SheetHeader>
                    <NotificationActionPendingContext
                        value={pendingNotificationKeys}
                    >
                        <NotificationDrawerList
                            categories={drawerCategories}
                            currentUserId={currentUserId ?? undefined}
                            canInviteFromCurrentLocation={
                                canInviteFromCurrentLocation
                            }
                            handlers={{
                                onAcceptFriendRequest: acceptFriendRequest,
                                onAcceptRequestInvite: acceptRequestInvite,
                                onSendInviteResponseWithMessage:
                                    sendInviteResponseWithMessage,
                                onSendNotificationResponse:
                                    sendNotificationResponse,
                                onHideNotification: hideNotification,
                                onDeleteNotification: deleteNotification,
                                onMarkSeen: markSeen,
                                onOpenGroupModeration: openGroupModeration,
                                onJoinQueueReady: joinQueueReady
                            }}
                            onNavigateToTable={navigateToTable}
                        />
                    </NotificationActionPendingContext>
                </SheetContent>
            </Sheet>
            <InviteMessageDialog
                open={Boolean(inviteResponseRequest)}
                onOpenChange={(open: boolean) => {
                    if (!open) {
                        setInviteResponseRequest(null);
                    }
                }}
                currentUserId={currentUserId}
                endpoint={endpoint}
                messageType={inviteResponseRequest?.messageType || 'response'}
                targetLabel={String(
                    inviteResponseRequest?.notification?.senderUsername ||
                        inviteResponseRequest?.notification?.senderUserId ||
                        'this user'
                )}
                allowEdit
                allowImageUpload={false}
                onUse={(
                    payload: Omit<InviteResponseSlotPayload, 'notification'>
                ) => {
                    if (!inviteResponseRequest) {
                        return undefined;
                    }
                    return sendInviteResponseSlot({
                        ...payload,
                        notification: inviteResponseRequest.notification
                    });
                }}
            />
            <BoopReplyDialog
                request={boopReplyRequest}
                isLocalUserVrcPlusSupporter={isLocalUserVrcPlusSupporter}
                onOpenChange={(open: boolean) => {
                    if (!open) {
                        setBoopReplyRequest(null);
                    }
                }}
                onSend={sendBoopReply}
            />
        </>
    );
}
