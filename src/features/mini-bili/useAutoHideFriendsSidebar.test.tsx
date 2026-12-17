// @vitest-environment jsdom

import { act, cleanup, render } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, useNavigate } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useShellStore } from '@/state/shellStore';

import {
    resetAutoHideFriendsSidebar,
    useAutoHideFriendsSidebar
} from './useAutoHideFriendsSidebar';

const mocks = vi.hoisted(() => ({
    setRightSidebarOpenPreference: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/preferencesService', () => ({
    setRightSidebarOpenPreference: mocks.setRightSidebarOpenPreference
}));

function Navigator({ to }: { to: string }) {
    const navigate = useNavigate();
    useEffect(() => {
        navigate(to);
    }, [navigate, to]);
    return null;
}

function Inner() {
    useAutoHideFriendsSidebar();
    return null;
}

function Probe({ path, innerKey }: { path: string; innerKey?: string }) {
    return (
        <MemoryRouter initialEntries={['/']}>
            <Navigator to={path} />
            {/* 换 key = 同一个提交里把挂 hook 的组件重挂载一次（路由不变） */}
            <Inner key={innerKey} />
        </MemoryRouter>
    );
}

/** 用户（或自动收起）改了右栏开关：跟着改 store，界面重渲染一次。 */
function setSidebar(open: boolean) {
    act(() => {
        useShellStore.setState({ rightSidebarOpen: open });
    });
}

describe('useAutoHideFriendsSidebar', () => {
    beforeEach(() => {
        resetAutoHideFriendsSidebar();
        mocks.setRightSidebarOpenPreference.mockClear();
        useShellStore.setState({ rightSidebarOpen: true });
    });

    afterEach(() => {
        cleanup();
    });

    it('进入 B 站页面时把右栏关掉一次', () => {
        render(<Probe path="/mini-bili" />);

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledWith(false);
    });

    it('右栏本来就关着时不碰它', () => {
        useShellStore.setState({ rightSidebarOpen: false });

        render(<Probe path="/mini-bili" />);

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('用户自己在页面里重新打开右栏时不会再关', () => {
        render(<Probe path="/mini-bili" />);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);

        // 关掉之后用户又打开了
        setSidebar(false);
        setSidebar(true);

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);
    });

    it('离开页面再回来才会重新判断', () => {
        const { rerender } = render(<Probe path="/mini-bili" />);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);

        rerender(<Probe path="/media-library" />);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);

        setSidebar(true);
        rerender(<Probe path="/mini-bili" />);

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(2);
    });

    it('别的路由不碰右栏', () => {
        render(<Probe path="/media-library" />);

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('进来前是开的：进入时关掉，离开时重新打开', () => {
        const { rerender } = render(<Probe path="/mini-bili" />);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            false
        );
        setSidebar(false);

        rerender(<Probe path="/media-library" />);

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(2);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            true
        );
    });

    it('进来前就是关的：离开时保持关闭', () => {
        useShellStore.setState({ rightSidebarOpen: false });
        const { rerender } = render(<Probe path="/mini-bili" />);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();

        rerender(<Probe path="/media-library" />);

        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();
    });

    it('进来前是关的、用户中途自己打开了：离开时再关掉', () => {
        useShellStore.setState({ rightSidebarOpen: false });
        const { rerender } = render(<Probe path="/mini-bili" />);
        expect(mocks.setRightSidebarOpenPreference).not.toHaveBeenCalled();

        setSidebar(true);
        rerender(<Probe path="/media-library" />);

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            false
        );
    });

    it('进来前是开的、用户中途自己打开又关上：离开时仍然重新打开', () => {
        const { rerender } = render(<Probe path="/mini-bili" />);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            false
        );
        setSidebar(false);
        // 用户自己开了一次又关了回去
        setSidebar(true);
        setSidebar(false);

        rerender(<Probe path="/media-library" />);

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(2);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            true
        );
    });

    it('页面卸载也算离开：延后一拍把右栏还原', async () => {
        const { unmount } = render(<Probe path="/mini-bili" />);
        setSidebar(false);

        unmount();
        await act(async () => {
            await Promise.resolve();
        });

        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(2);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            true
        );
    });

    it('页面重挂载不会把已经关掉的右栏当成原始状态重记', async () => {
        const { rerender } = render(
            <Probe path="/mini-bili" innerKey="first" />
        );
        setSidebar(false);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);

        // 同一趟访问里的重挂载：不重记、不再关
        rerender(<Probe path="/mini-bili" innerKey="second" />);
        await act(async () => {
            await Promise.resolve();
        });
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(1);

        // 离开时按真正的原始状态（开着）还原
        rerender(<Probe path="/media-library" innerKey="second" />);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenCalledTimes(2);
        expect(mocks.setRightSidebarOpenPreference).toHaveBeenLastCalledWith(
            true
        );
    });
});
