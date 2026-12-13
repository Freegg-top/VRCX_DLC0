// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation, useRoutes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { protectedRoutes } from './routes';

const pageMocks = vi.hoisted(() => ({
    friendActivity: vi.fn(),
    instanceHistory: vi.fn()
}));

// 页面本身按需加载：这里只验证「路由落到哪个页面」。
vi.mock('@/features/charts/FriendActivityPage', () => ({
    FriendActivityPage: () => {
        pageMocks.friendActivity();
        return <div data-testid="friend-activity-page" />;
    }
}));
vi.mock('@/features/instance-history/InstanceHistoryPage', () => ({
    InstanceHistoryPage: () => {
        pageMocks.instanceHistory();
        return <div data-testid="instance-history-page" />;
    }
}));

function RouteHost() {
    return useRoutes(protectedRoutes);
}

function LocationProbe() {
    const { pathname, search } = useLocation();
    return (
        <>
            <span data-testid="pathname">{pathname}</span>
            <span data-testid="search">{search}</span>
        </>
    );
}

function renderRoutes(initialEntry: string) {
    return render(
        <MemoryRouter initialEntries={[initialEntry]}>
            <RouteHost />
            <LocationProbe />
        </MemoryRouter>
    );
}

describe('retired /instance-history route', () => {
    afterEach(cleanup);

    it('redirects to /charts/friend-activity without loading the old page', async () => {
        renderRoutes('/instance-history');

        expect(await screen.findByTestId('friend-activity-page')).toBeTruthy();
        await waitFor(() => {
            expect(screen.getByTestId('pathname').textContent).toBe(
                '/charts/friend-activity'
            );
        });
        expect(pageMocks.instanceHistory).not.toHaveBeenCalled();
    });

    it('still renders /charts/friend-activity directly', async () => {
        renderRoutes('/charts/friend-activity');

        expect(await screen.findByTestId('friend-activity-page')).toBeTruthy();
        expect(screen.getByTestId('pathname').textContent).toBe(
            '/charts/friend-activity'
        );
        expect(pageMocks.friendActivity).toHaveBeenCalled();
    });

    it('keeps the query string when redirecting', async () => {
        // 用户资料卡「打开完整历史」与活动轨迹页都带参数跳过来，不能丢。
        renderRoutes('/instance-history?mode=search&day=2026-12-01');

        expect(await screen.findByTestId('friend-activity-page')).toBeTruthy();
        await waitFor(() => {
            expect(screen.getByTestId('pathname').textContent).toBe(
                '/charts/friend-activity'
            );
        });
        expect(screen.getByTestId('search').textContent).toBe(
            '?mode=search&day=2026-12-01'
        );
    });
});
