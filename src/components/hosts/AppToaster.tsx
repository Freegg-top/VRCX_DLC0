import { Toast, type ToastObject } from '@base-ui/react/toast';
import { useEffect, useRef } from 'react';

import {
    appToastManagers,
    readAppToastCreatedAt
} from '@/services/toastService';
import type { AppToastRenderData } from '@/shared/toast';
import { ToastProvider } from '@/ui/shadcn/toast';

import './AppToaster.css';

const TITLE_BAR_VIEWPORT_OFFSET =
    'data-[position*=top]:top-[calc(var(--toast-inset)+2rem)]';
const STATUS_BAR_VIEWPORT_OFFSET =
    'data-[position*=bottom]:bottom-[calc(var(--toast-inset)+2rem)]';
const DEFAULT_TOAST_TIMEOUT_MS = 4000;
/** 恢复可见后，还没到期的通知最多再留这么久。 */
const RESUME_GRACE_MS = 2000;

/**
 * 用户正把通知「按在手里」：鼠标悬停在通知区上，或键盘聚焦在通知区里。
 *
 * Base UI 这时会给根节点打 `data-expanded` 并暂停它自己的计时，恢复可见后的
 * 补收必须绕开它们，否则通知会在用户眼皮底下消失。
 */
function isHeldByUser(toast: ToastObject<AppToastRenderData>): boolean {
    return toast.ref?.current?.hasAttribute('data-expanded') === true;
}

/**
 * 窗口从最小化 / 隐藏恢复可见时，把拖过头的通知收掉。
 *
 * Base UI 的自动收起计时在窗口失焦时就暂停了（`ToastViewport` 监听 window
 * blur → `pauseTimers()`，失焦期间新加的通知连计时器都不启动），最小化期间
 * 出现或留下的通知会一直挂到恢复之后、再按「剩余时长」重新计时 —— 于是隔了
 * 很久打开软件，顶部还挂着早就该消失的通知。
 *
 * 这里按墙上时间补一刀：恢复那一刻已经超过自身时长的立即收起，没超过的最多
 * 再留 `RESUME_GRACE_MS`；`loading`、本来就不自动收起的（`timeout: 0`）和用户
 * 正悬停的通知不动，交给 Base UI 自己的计时。
 */
function ToastResumeSweeper() {
    const { close, toasts } = Toast.useToastManager<AppToastRenderData>();
    const latest = useRef({ close, toasts });

    useEffect(() => {
        latest.current = { close, toasts };
    }, [close, toasts]);

    useEffect(() => {
        const doc = document;
        const pending = new Map<string, number>();

        function dismissLater(id: string, delay: number) {
            const handle = window.setTimeout(() => {
                pending.delete(id);
                const toast = latest.current.toasts.find(
                    (entry) => entry.id === id
                );
                // 宽限期内用户可能已经悬停上去：那就按 Base UI 的规矩继续留着。
                if (
                    !toast ||
                    toast.transitionStatus === 'ending' ||
                    isHeldByUser(toast)
                ) {
                    return;
                }
                latest.current.close(id);
            }, delay);
            pending.set(id, handle);
        }

        function handleVisibilityChange() {
            if (doc.visibilityState !== 'visible') {
                return;
            }
            pending.forEach((handle) => {
                window.clearTimeout(handle);
            });
            pending.clear();

            const now = Date.now();
            const { close: closeToast, toasts: current } = latest.current;
            for (const toast of current) {
                if (
                    toast.type === 'loading' ||
                    toast.transitionStatus === 'ending'
                ) {
                    continue;
                }
                const timeout = toast.timeout ?? DEFAULT_TOAST_TIMEOUT_MS;
                if (!(timeout > 0)) {
                    continue;
                }
                const createdAt = readAppToastCreatedAt(toast.id) ?? now;
                const elapsed = now - createdAt;
                if (elapsed >= timeout) {
                    if (!isHeldByUser(toast)) {
                        closeToast(toast.id);
                    }
                    continue;
                }
                dismissLater(
                    toast.id,
                    Math.min(timeout - elapsed, RESUME_GRACE_MS)
                );
            }
        }

        doc.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            doc.removeEventListener('visibilitychange', handleVisibilityChange);
            pending.forEach((handle) => {
                window.clearTimeout(handle);
            });
            pending.clear();
        };
    }, []);

    return null;
}

export function AppToaster() {
    return (
        <>
            <ToastProvider
                position="top-center"
                timeout={DEFAULT_TOAST_TIMEOUT_MS}
                toastManager={appToastManagers['top-center']}
                viewportClassName={TITLE_BAR_VIEWPORT_OFFSET}
            >
                <ToastResumeSweeper />
            </ToastProvider>
            <ToastProvider
                position="bottom-right"
                timeout={DEFAULT_TOAST_TIMEOUT_MS}
                toastManager={appToastManagers['bottom-right']}
                viewportClassName={STATUS_BAR_VIEWPORT_OFFSET}
            >
                <ToastResumeSweeper />
            </ToastProvider>
            <ToastProvider
                position="bottom-center"
                timeout={DEFAULT_TOAST_TIMEOUT_MS}
                toastManager={appToastManagers['bottom-center']}
                viewportClassName={STATUS_BAR_VIEWPORT_OFFSET}
            >
                <ToastResumeSweeper />
            </ToastProvider>
        </>
    );
}
