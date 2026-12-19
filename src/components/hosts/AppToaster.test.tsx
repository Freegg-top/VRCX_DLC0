// @vitest-environment jsdom

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { toast } from '@/services/toastService';

import { AppToaster } from './AppToaster';

vi.mock('@/services/i18nService', () => ({
    default: {
        t: (key: string) => (key === 'common.actions.close' ? 'Close' : key)
    }
}));

afterEach(cleanup);

describe('application toaster', () => {
    it('renders a permanent login error with a working close button', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({
                title: 'Login failed',
                type: 'error',
                timeout: 0,
                data: { closeButton: true },
                onClose
            });
        });
        expect(screen.getByText('Login failed')).toBeTruthy();
        const viewport = screen
            .getByText('Login failed')
            .closest('[data-slot="toast-viewport"]');
        if (!viewport) throw new Error('Missing toast viewport');
        fireEvent.mouseEnter(viewport);
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps positions separate and updates a progress toast without replaying its animation', async () => {
        render(<AppToaster />);
        await act(async () => {
            toast.add({ title: 'Update ready', position: 'bottom-right' });
            toast.add({ title: 'Activity hint', position: 'bottom-center' });
            toast.add({ title: 'Export 1', type: 'loading', id: 'export' });
            toast.add({ title: 'Export 2', type: 'loading', id: 'export' });
        });
        expect(
            screen
                .getByText('Update ready')
                .closest('[data-slot="toast-viewport"]')
                ?.getAttribute('data-position')
        ).toBe('bottom-right');
        expect(
            screen
                .getByText('Activity hint')
                .closest('[data-slot="toast-viewport"]')
                ?.getAttribute('data-position')
        ).toBe('bottom-center');
        expect(screen.queryByText('Export 1')).toBeNull();
        const progress = screen
            .getByText('Export 2')
            .closest('[data-type="loading"]');
        expect(progress).toBeTruthy();
        expect(progress?.className).not.toContain('animate-toast-success');
    });

    it('executes the cancel action and closes the notification once', async () => {
        render(<AppToaster />);
        const onCancel = vi.fn();
        const onClose = vi.fn();
        await act(async () => {
            toast.add({
                title: 'Exporting',
                type: 'loading',
                onClose,
                actionProps: { children: 'Cancel', onClick: onCancel }
            });
        });
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(onCancel).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('allows an action to keep the notification open', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({
                title: 'Review',
                timeout: 0,
                onClose,
                actionProps: {
                    children: 'Inspect',
                    onClick: (event) => event.preventDefault()
                }
            });
        });
        fireEvent.click(screen.getByRole('button', { name: 'Inspect' }));
        expect(onClose).not.toHaveBeenCalled();
    });

    it('preserves custom icons and explicit icon suppression', async () => {
        render(<AppToaster />);
        await act(async () => {
            toast.add({
                title: 'Custom',
                data: { icon: <span>Custom icon</span> }
            });
            toast.add({ title: 'No icon', type: 'info', data: { icon: null } });
        });
        expect(screen.getByText('Custom')).toBeTruthy();
        expect(
            screen
                .getByText('No icon')
                .closest('[data-type="info"]')
                ?.querySelector('[data-slot="toast-icon"]')
        ).toBeNull();
    });
});

/** jsdom 的 `visibilityState` 是只读的：按测试需要临时盖成隐藏 / 可见。 */
function setDocumentVisibility(state: 'hidden' | 'visible') {
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => state
    });
    act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
    });
}

/**
 * 给全局 window 发 blur / focus（窗口最小化与恢复时浏览器发的那两个事件）。
 *
 * Base UI 的处理器只认 `event.composedPath()[0] === window`，而 vitest 的 jsdom
 * 环境里全局 `window` 是一层包装对象：直接 dispatch 的事件路径上拿到的是内层
 * Window，对不上，处理器会直接返回。这里把 composedPath 钉成全局 window，
 * 与真实浏览器里的事件一致。
 */
function dispatchWindowEvent(type: 'blur' | 'focus') {
    const event = new Event(type);
    Object.defineProperty(event, 'composedPath', { value: () => [window] });
    act(() => {
        window.dispatchEvent(event);
    });
}

function advance(ms: number) {
    act(() => {
        vi.advanceTimersByTime(ms);
    });
}

describe('application toaster after the window becomes visible again', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        Reflect.deleteProperty(document, 'visibilityState');
    });

    it('dismisses a notification that outran its timeout while the window was hidden', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({ title: 'Stale', onClose });
        });

        // 最小化：Base UI 在 window blur 时暂停计时，隐藏期间一直挂着。
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(10_000);
        expect(onClose).not.toHaveBeenCalled();

        // 恢复时 window focus 先到：Base UI 从「剩余时长」重新计时（这里已经归零，
        // 等于再给满 4 秒），没有补收的话它会继续挂在顶上。
        dispatchWindowEvent('focus');
        expect(onClose).not.toHaveBeenCalled();

        setDocumentVisibility('visible');

        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('keeps a notification that still had time left for at most two more seconds', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({ title: 'Fresh', onClose });
        });
        advance(1000);
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(500);

        // 恢复时墙上时间只过了 1.5 秒（默认时长 4 秒）：不立即收，但最多再留 2 秒
        // —— Base UI 自己的计时还剩 3 秒，不会在这之前动手。
        dispatchWindowEvent('focus');
        setDocumentVisibility('visible');
        expect(onClose).not.toHaveBeenCalled();
        advance(1900);
        expect(onClose).not.toHaveBeenCalled();
        advance(100);
        expect(onClose).toHaveBeenCalledTimes(1);
    });

    it('dismisses a notification that arrived while the window was hidden within two seconds', async () => {
        render(<AppToaster />);
        const anchorClose = vi.fn();
        const onClose = vi.fn();
        await act(async () => {
            // 先有一条常驻通知：Base UI 只在通知区非空时才监听 window blur。
            toast.add({ title: 'Anchor', timeout: 0, onClose: anchorClose });
        });
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');

        await act(async () => {
            toast.add({ title: 'Arrived hidden', onClose });
        });
        advance(1000);
        expect(onClose).not.toHaveBeenCalled();

        // 失焦期间新加的通知连计时器都没启动，恢复后才从头计时 4 秒；
        // 这里最多再留 2 秒。
        dispatchWindowEvent('focus');
        setDocumentVisibility('visible');
        expect(onClose).not.toHaveBeenCalled();
        advance(1900);
        expect(onClose).not.toHaveBeenCalled();
        advance(100);
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(anchorClose).not.toHaveBeenCalled();
    });

    it('leaves loading notifications alone', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({
                title: 'Working',
                type: 'loading',
                timeout: 1000,
                onClose
            });
        });
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(30_000);

        dispatchWindowEvent('focus');
        setDocumentVisibility('visible');
        advance(10_000);

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByText('Working')).toBeTruthy();
    });

    it('leaves notifications that never auto-dismiss alone', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({ title: 'Sticky', timeout: 0, onClose });
        });
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(30_000);

        dispatchWindowEvent('focus');
        setDocumentVisibility('visible');
        advance(10_000);

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByText('Sticky')).toBeTruthy();
    });

    it('leaves a notification the pointer is resting on alone', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({ title: 'Hovered', onClose });
        });
        const viewport = screen
            .getByText('Hovered')
            .closest('[data-slot="toast-viewport"]');
        if (!viewport) throw new Error('Missing toast viewport');
        fireEvent.mouseEnter(viewport);
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(30_000);

        // 悬停中的通知归 Base UI 自己的计时管：补收既不立刻收，也不排宽限期。
        setDocumentVisibility('visible');
        advance(10_000);

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByText('Hovered')).toBeTruthy();
    });

    it('keeps a notification the pointer moves onto during the grace period', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({ title: 'Hovered late', onClose });
        });
        const viewport = screen
            .getByText('Hovered late')
            .closest('[data-slot="toast-viewport"]');
        if (!viewport) throw new Error('Missing toast viewport');
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(500);

        setDocumentVisibility('visible');
        advance(1000);
        fireEvent.mouseEnter(viewport);
        advance(5000);

        expect(onClose).not.toHaveBeenCalled();
        expect(screen.getByText('Hovered late')).toBeTruthy();
    });

    it('dismisses an overdue notification in every position', async () => {
        render(<AppToaster />);
        const onClose = vi.fn();
        await act(async () => {
            toast.add({ title: 'Top', onClose });
            toast.add({ title: 'Right', position: 'bottom-right', onClose });
            toast.add({
                title: 'Bottom',
                position: 'bottom-center',
                onClose
            });
        });
        dispatchWindowEvent('blur');
        setDocumentVisibility('hidden');
        advance(10_000);
        expect(onClose).not.toHaveBeenCalled();

        dispatchWindowEvent('focus');
        setDocumentVisibility('visible');

        expect(onClose).toHaveBeenCalledTimes(3);
    });
});
