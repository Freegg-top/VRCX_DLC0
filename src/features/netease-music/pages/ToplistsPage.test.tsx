// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('./testSupport')).bindingsMock()
);
vi.mock('@/platform/tauri/events', async () =>
    (await import('./testSupport')).eventsMock()
);

import {
    commandMocks,
    createActions,
    makeToplistCard,
    notLoggedInError,
    resetCommandMocks
} from './testSupport';
import { ToplistsPage } from './ToplistsPage';

beforeEach(() => {
    resetCommandMocks();
    commandMocks.neteaseToplists.mockResolvedValue({
        lists: [makeToplistCard({ id: 300, name: '飙升榜' })]
    });
});

afterEach(() => {
    cleanup();
});

describe('ToplistsPage', () => {
    it('加载中给骨架屏，拿到数据后渲染榜单卡片', async () => {
        render(<ToplistsPage actions={createActions()} />);
        expect(screen.getByTestId('ne-skeleton-cards')).toBeTruthy();

        await waitFor(() =>
            expect(screen.getByTestId('ne-toplist-card-300')).toBeTruthy()
        );
        expect(screen.getByText('每天更新')).toBeTruthy();
    });

    it('没有榜单时显示空数据', async () => {
        commandMocks.neteaseToplists.mockResolvedValue({ lists: [] });
        render(<ToplistsPage actions={createActions()} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-empty')).toBeTruthy()
        );
    });

    it('加载失败可以重试', async () => {
        const user = userEvent.setup();
        commandMocks.neteaseToplists.mockRejectedValueOnce(
            new Error('网络错误')
        );
        render(<ToplistsPage actions={createActions()} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-error')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-retry'));
        await waitFor(() =>
            expect(screen.getByTestId('ne-toplist-card-300')).toBeTruthy()
        );
    });

    it('需要登录时给登录入口', async () => {
        const user = userEvent.setup();
        const actions = createActions({ loggedIn: false });
        commandMocks.neteaseToplists.mockRejectedValue(notLoggedInError());
        render(<ToplistsPage actions={actions} />);

        await waitFor(() =>
            expect(screen.getByTestId('ne-login-required')).toBeTruthy()
        );
        await user.click(screen.getByTestId('ne-login'));
        expect(actions.onLogin).toHaveBeenCalledTimes(1);
    });

    it('点击榜单打开对应的歌单页', async () => {
        const user = userEvent.setup();
        const actions = createActions();
        render(<ToplistsPage actions={actions} />);
        await waitFor(() =>
            expect(screen.getByTestId('ne-toplist-card-300')).toBeTruthy()
        );

        await user.click(screen.getByTestId('ne-toplist-card-300'));
        expect(actions.onOpenPlaylist).toHaveBeenCalledWith(300);
    });
});
