// @vitest-environment jsdom

// 全局宿主：控制器生命周期、路由跳转登记、账号 / 卡密变化、在线好友定时刷新、失败提示。

import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    controller: {
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshConfig: vi.fn(),
        setNavigate: vi.fn(),
        refreshOnlineFriends: vi.fn(() => Promise.resolve())
    },
    groupController: {
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshList: vi.fn(() => Promise.resolve())
    },
    toastAdd: vi.fn()
}));

vi.mock('@/features/party/channel/channelController', () => ({
    channelController: mocks.controller
}));

// 群组频道的控制器按需加载：桥接模块换成假的，验证生命周期即可。
vi.mock('@/features/party/group/ui/core', () => ({
    loadGroupChannelController: () => Promise.resolve(mocks.groupController)
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

import { useChannelStore } from '@/features/party/channel/channelStore';
import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { ChannelHost, CHANNEL_FRIENDS_REFRESH_MS } from './ChannelHost';
import { renderInRouter, seedStores } from './shell/channelTestFixtures';
import { channelNavigate } from './shell/navigation';

beforeEach(() => {
    seedStores();
    useDLCXSettingsStore.setState({ licenseKey: 'license-key' });
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe('ChannelHost 生命周期', () => {
    it('挂载时初始化并登记路由跳转，卸载时停止', () => {
        const view = renderInRouter(<ChannelHost />);

        expect(mocks.controller.init).toHaveBeenCalledTimes(1);
        expect(mocks.controller.setNavigate).toHaveBeenCalledWith(
            expect.any(Function)
        );
        view.unmount();
        expect(mocks.controller.dispose).toHaveBeenCalledTimes(1);
        expect(mocks.controller.setNavigate).toHaveBeenLastCalledWith(null);
    });

    it('界面自己的跳转（网易云页头胶囊）走登记的跳转函数', () => {
        renderInRouter(<ChannelHost />, { path: '/netease-music' });

        act(() => {
            channelNavigate('/channel');
        });
        expect(screen.getByTestId('location-pathname').textContent).toBe(
            '/channel'
        );
    });

    it('账号切换时通知控制器', () => {
        renderInRouter(<ChannelHost />);
        expect(mocks.controller.handleIdentityChange).toHaveBeenCalledTimes(1);

        act(() => {
            useRuntimeStore.setState((state) => ({
                auth: { ...state.auth, currentUserId: 'usr_other' }
            }));
        });
        expect(mocks.controller.handleIdentityChange).toHaveBeenCalledTimes(2);
    });

    it('云端卡密变化时通知控制器', () => {
        renderInRouter(<ChannelHost />);
        expect(mocks.controller.refreshConfig).toHaveBeenCalledTimes(1);

        act(() => {
            useDLCXSettingsStore.setState({ licenseKey: 'new-key' });
        });
        expect(mocks.controller.refreshConfig).toHaveBeenCalledTimes(2);
    });
});

describe('ChannelHost 在线好友刷新', () => {
    it('频道页可见且已登记在线：先查一次，之后每 60 秒查一次', () => {
        vi.useFakeTimers();
        renderInRouter(<ChannelHost />, { path: '/channel' });
        expect(mocks.controller.refreshOnlineFriends).not.toHaveBeenCalled();

        act(() => {
            useChannelStore.setState({ presenceStatus: 'online' });
        });
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(1);

        act(() => {
            vi.advanceTimersByTime(CHANNEL_FRIENDS_REFRESH_MS);
        });
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(2);
    });

    it('不在频道页：不刷新', () => {
        vi.useFakeTimers();
        renderInRouter(<ChannelHost />, { path: '/feed' });

        act(() => {
            useChannelStore.setState({ presenceStatus: 'online' });
            vi.advanceTimersByTime(CHANNEL_FRIENDS_REFRESH_MS * 2);
        });
        expect(mocks.controller.refreshOnlineFriends).not.toHaveBeenCalled();
    });

    it('下线后停止定时刷新', () => {
        vi.useFakeTimers();
        renderInRouter(<ChannelHost />, { path: '/channel' });
        act(() => {
            useChannelStore.setState({ presenceStatus: 'online' });
        });
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(1);

        act(() => {
            useChannelStore.setState({ presenceStatus: 'off' });
        });
        act(() => {
            vi.advanceTimersByTime(CHANNEL_FRIENDS_REFRESH_MS * 3);
        });
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledTimes(1);
    });
});

describe('ChannelHost 群组频道控制器', () => {
    it('挂载时初始化，卸载时释放', async () => {
        const view = renderInRouter(<ChannelHost />);

        await waitFor(() => {
            expect(mocks.groupController.init).toHaveBeenCalledTimes(1);
        });
        view.unmount();
        await waitFor(() => {
            expect(mocks.groupController.dispose).toHaveBeenCalledTimes(1);
        });
    });

    it('账号切换时通知群组频道控制器', async () => {
        renderInRouter(<ChannelHost />);
        await waitFor(() => {
            expect(
                mocks.groupController.handleIdentityChange
            ).toHaveBeenCalled();
        });
        const before =
            mocks.groupController.handleIdentityChange.mock.calls.length;

        act(() => {
            useRuntimeStore.setState((state) => ({
                auth: { ...state.auth, currentUserId: 'usr_other' }
            }));
        });
        await waitFor(() => {
            expect(
                mocks.groupController.handleIdentityChange.mock.calls.length
            ).toBeGreaterThan(before);
        });
    });

    it('「允许好友找到我」打开：频道列表立刻刷新一次；关掉就不再刷新', async () => {
        renderInRouter(<ChannelHost />);
        await waitFor(() => {
            expect(mocks.groupController.init).toHaveBeenCalledTimes(1);
        });
        expect(mocks.groupController.refreshList).not.toHaveBeenCalled();

        act(() => {
            useChannelStore.setState({ enabled: true });
        });
        await waitFor(() => {
            expect(mocks.groupController.refreshList).toHaveBeenCalledTimes(1);
        });

        act(() => {
            useChannelStore.setState({ enabled: false });
        });
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
        expect(mocks.groupController.refreshList).toHaveBeenCalledTimes(1);
    });
});

describe('ChannelHost 失败提示', () => {
    it('操作失败：翻译成一句话弹出来，弹完清空', () => {
        renderInRouter(<ChannelHost />);

        act(() => {
            useChannelStore.getState().setError('target_outdated');
        });
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'view.channel.errors.target_outdated'
        });
        expect(useChannelStore.getState().error).toBeNull();
    });
});
