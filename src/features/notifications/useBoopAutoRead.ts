import { useCallback, useEffect, useRef } from 'react';

import { isUnseenNotification } from '@/shared/utils/notificationSeen';
import { useVrcNotificationStore } from '@/state/vrcNotificationStore';

import type { NotificationRow } from './notificationPageTypes';

/**
 * 新到的戳一戳留这么久再标已读：让用户看得见它到了，红点不会闪一下就没。
 * 也把连续到达的几条合并成一次扫描。
 */
export const BOOP_AUTO_READ_DELAY_MS = 400;

/** 正在标记中的行：通知中心和通知历史页同时开着时，同一条也只会标一次。 */
const markingIds = new Set<string>();

function notificationId(notification: NotificationRow): string {
    return typeof notification?.id === 'string' ? notification.id : '';
}

/** 未读的戳一戳：其它类型（邀请、好友申请…）仍然要用户自己点「标记已读」。 */
function isUnreadBoop(notification: NotificationRow): boolean {
    return notification?.type === 'boop' && isUnseenNotification(notification);
}

/**
 * 通知中心 / 通知历史页开着时，把未读的戳一戳自动标为已读。
 *
 * - 打开的那一刻扫一遍当前视图里的未读戳一戳；
 * - 开着期间新到的戳一戳在 `BOOP_AUTO_READ_DELAY_MS` 后标已读（远小于 1 秒）；
 * - 窗口不可见（最小化 / 隐藏）时什么都不标，重新可见时立刻补扫一次；
 * - 关着就什么都不做。
 *
 * 标记走的是和「标记已读」按钮同一个处理函数 `markSeen`（按行归属账号发请求、
 * 清红点、对齐未读计数），不是另起一套本地标记。
 */
export function useBoopAutoRead(
    isOpen: boolean,
    markSeen: (notification: NotificationRow) => void | Promise<void>
): void {
    const rows = useVrcNotificationStore((state) => state.rows);
    const isOpenRef = useRef(isOpen);
    const markSeenRef = useRef(markSeen);
    const timerRef = useRef<number | null>(null);
    // 本次打开期间已经标过（或标失败）的行：失败的不在同一次打开里反复重试。
    const attemptedRef = useRef<Set<string>>(new Set());

    useEffect(() => {
        markSeenRef.current = markSeen;
    }, [markSeen]);

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    const sweep = useCallback(() => {
        timerRef.current = null;
        if (!isOpenRef.current) {
            return;
        }
        // 窗口不可见（最小化 / 隐藏到托盘）：用户根本看不到，不标已读，也不记进 attempted，
        // 等窗口重新可见时再扫。
        if (document.hidden === true) {
            return;
        }
        const attempted = attemptedRef.current;
        const targets = useVrcNotificationStore
            .getState()
            .rows.filter((row) => {
                const id = notificationId(row);
                return (
                    id !== '' &&
                    isUnreadBoop(row) &&
                    !attempted.has(id) &&
                    !markingIds.has(id)
                );
            });
        if (!targets.length) {
            return;
        }
        for (const row of targets) {
            const id = notificationId(row);
            attempted.add(id);
            markingIds.add(id);
        }
        // 逐条标记：一次只发一个账号的请求，不把接口打满。
        void (async () => {
            for (const row of targets) {
                try {
                    await markSeenRef.current(row);
                } catch (error) {
                    console.debug(
                        '[vrc-notification] auto mark boop read failed:',
                        error
                    );
                } finally {
                    markingIds.delete(notificationId(row));
                }
            }
        })();
    }, []);

    useEffect(() => {
        isOpenRef.current = isOpen;
        attemptedRef.current = new Set();
        clearTimer();
        if (isOpen) {
            sweep();
        }
    }, [clearTimer, isOpen, sweep]);

    // 关掉 / 卸载时收掉还没到点的扫描。
    useEffect(() => {
        if (!isOpen) {
            return undefined;
        }
        return clearTimer;
    }, [clearTimer, isOpen]);

    // 打开期间：窗口重新可见时立刻补扫一次（隐藏期间到的新戳一戳这时才标已读）。
    useEffect(() => {
        if (!isOpen) {
            return undefined;
        }
        const handleVisibilityChange = () => {
            if (document.hidden === false) {
                sweep();
            }
        };
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            document.removeEventListener(
                'visibilitychange',
                handleVisibilityChange
            );
        };
    }, [isOpen, sweep]);

    // 开着期间行变了（补拉、新通知到达）：排一次延迟扫描；已经排着就不再排，
    // 到点时读的是最新状态。
    useEffect(() => {
        if (!isOpen || timerRef.current !== null) {
            return;
        }
        timerRef.current = window.setTimeout(sweep, BOOP_AUTO_READ_DELAY_MS);
    }, [isOpen, rows, sweep]);
}
