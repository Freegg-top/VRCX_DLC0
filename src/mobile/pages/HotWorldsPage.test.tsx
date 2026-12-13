// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import {
    MemoryRouter,
    Route,
    Routes,
    useLocation,
    useParams
} from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import { resetMobileHotWorlds } from '../runtime/mobileHotWorldsController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileHotWorldsStore } from '../state/mobileHotWorldsStore';
import { HotWorldsPage } from './HotWorldsPage';

/**
 * 热门世界页：榜单行（排名 / 世界名 / 好友数 / 条形）、周期切换、好友详情面板与跳转、
 * 空态（说清「本机没有记录，导入桌面数据后可见」）、失败态、宿主不可用、客户端分页。
 */
const mocks = vi.hoisted(() => ({
    appHotWorldsGet: vi.fn(),
    appHotWorldFriendDetail: vi.fn(),
    appWorldSummariesGet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appHotWorldsGet: (...args: unknown[]) => mocks.appHotWorldsGet(...args),
        appHotWorldFriendDetail: (...args: unknown[]) =>
            mocks.appHotWorldFriendDetail(...args),
        appWorldSummariesGet: (...args: unknown[]) =>
            mocks.appWorldSummariesGet(...args)
    }
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function worldRow(overrides: Record<string, unknown> = {}) {
    return {
        worldId: 'wrld_a',
        worldName: 'World A',
        visitCount: 3,
        uniqueFriends: 2,
        lastVisited: '2026-12-01T10:00:00.000Z',
        trend: 'rising',
        ...overrides
    };
}

function friendRow(overrides: Record<string, unknown> = {}) {
    return {
        ownerUserId: 'usr_self',
        userId: 'usr_alice',
        displayName: 'Alice',
        visitCount: 2,
        lastVisit: '2026-12-01T10:00:00.000Z',
        ...overrides
    };
}

function LocationProbe() {
    const location = useLocation();
    const params = useParams();
    return (
        <div data-testid="navigated">
            {`${location.pathname}${location.search}`}
            {params.worldId ? ` world=${params.worldId}` : ''}
            {params.userId ? ` user=${params.userId}` : ''}
        </div>
    );
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/hot-worlds']}>
            <Routes>
                <Route path="/hot-worlds" element={<HotWorldsPage />} />
                <Route path="/worlds/:worldId" element={<LocationProbe />} />
                <Route path="/friend/:userId" element={<LocationProbe />} />
            </Routes>
        </MemoryRouter>
    );
}

describe('HotWorldsPage', () => {
    beforeEach(() => {
        mocks.appHotWorldsGet.mockReset().mockResolvedValue([worldRow()]);
        mocks.appHotWorldFriendDetail
            .mockReset()
            .mockResolvedValue([friendRow()]);
        mocks.appWorldSummariesGet.mockReset().mockResolvedValue({});
        window.__TAURI_INTERNALS__ = {};
        resetMobileHotWorlds();
        useMobileHotWorldsStore.getState().setDays(30);
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    afterEach(() => {
        cleanup();
    });

    it('首屏按当前范围取数，渲染榜单行、统计与周期胶囊', async () => {
        mocks.appHotWorldsGet.mockResolvedValue([
            worldRow({ worldId: 'wrld_a', worldName: 'World A' }),
            worldRow({
                worldId: 'wrld_b',
                worldName: 'World B',
                uniqueFriends: 1,
                visitCount: 1,
                trend: 'cooling'
            })
        ]);

        renderPage();

        await waitFor(() =>
            expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(30, null)
        );
        expect(await screen.findByText('World A')).toBeTruthy();
        expect(screen.getByText('World B')).toBeTruthy();
        // 排名（榜首在前）+ 统计行。
        expect(screen.getByText('#1')).toBeTruthy();
        expect(screen.getByText('#2')).toBeTruthy();
        expect(screen.getByText('hotworlds.sorted_by')).toBeTruthy();
        expect(screen.getByText('hotworlds.stats.total_visits')).toBeTruthy();
        // 三个周期胶囊 + 刷新钮。
        expect(
            screen.getByRole('button', { name: 'hotworlds.period.days_7' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'hotworlds.period.days_90' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'hotworlds.refresh' })
        ).toBeTruthy();
    });

    it('点榜单行开好友详情面板，点好友进用户页', async () => {
        renderPage();

        fireEvent.click(await screen.findByText('World A'));

        await waitFor(() =>
            expect(mocks.appHotWorldFriendDetail).toHaveBeenCalledWith(
                'wrld_a',
                30,
                null
            )
        );
        expect(await screen.findByRole('dialog')).toBeTruthy();
        expect(screen.getByText('hotworlds.friends_who_visited')).toBeTruthy();
        const friend = await screen.findByText('Alice');
        expect(friend).toBeTruthy();

        fireEvent.click(friend);

        expect((await screen.findByTestId('navigated')).textContent).toContain(
            '/friend/usr_alice user=usr_alice'
        );
    });

    it('行上的地球钮进世界详情页', async () => {
        renderPage();

        const openWorld = await screen.findByRole('button', {
            name: 'hotworlds.open_world'
        });
        fireEvent.click(openWorld);

        expect((await screen.findByTestId('navigated')).textContent).toContain(
            '/worlds/wrld_a world=wrld_a'
        );
    });

    it('切换周期：按新周期重查', async () => {
        renderPage();
        await screen.findByText('World A');
        mocks.appHotWorldsGet.mockClear();

        fireEvent.click(
            screen.getByRole('button', { name: 'hotworlds.period.days_7' })
        );

        await waitFor(() =>
            expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(7, null)
        );
    });

    it('空结果：空态说清「本机没有记录，导入桌面数据后可见」', async () => {
        mocks.appHotWorldsGet.mockResolvedValue([]);

        renderPage();

        expect(await screen.findByText('hotworlds.empty')).toBeTruthy();
        expect(screen.getByText('hotworlds.empty_hint')).toBeTruthy();
    });

    it('首次加载失败：本地化文案 + 可展开的原始详情 + 重试', async () => {
        mocks.appHotWorldsGet.mockRejectedValue(new Error('boom'));

        renderPage();

        expect(await screen.findByText('hotworlds.error')).toBeTruthy();
        expect(screen.queryByText('boom')).toBeNull();

        mocks.appHotWorldsGet.mockResolvedValue([worldRow()]);
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(await screen.findByText('World A')).toBeTruthy();
    });

    it('刷新失败：保留已加载的行，并在上方给一行失败提示', async () => {
        renderPage();
        await screen.findByText('World A');

        mocks.appHotWorldsGet.mockRejectedValue(new Error('boom'));
        fireEvent.click(
            screen.getByRole('button', { name: 'hotworlds.refresh' })
        );

        expect(await screen.findByText('hotworlds.error')).toBeTruthy();
        expect(screen.getByText('World A')).toBeTruthy();
    });

    it('名字其实是世界 ID：行内给「名称未缓存」提示，解析回来后换成真名', async () => {
        mocks.appHotWorldsGet.mockResolvedValue([
            worldRow({ worldId: 'wrld_a', worldName: 'wrld_a' })
        ]);

        renderPage();

        expect(await screen.findByText('wrld_a')).toBeTruthy();
        expect(screen.getByText('hotworlds.name_not_cached')).toBeTruthy();
        await waitFor(() =>
            expect(mocks.appWorldSummariesGet).toHaveBeenCalledWith(
                ['wrld_a'],
                null
            )
        );
    });

    it('聚合态：不做整页锁定，照常按全部账号取数', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        renderPage();

        await waitFor(() =>
            expect(mocks.appHotWorldsGet).toHaveBeenCalledWith(30, [
                'usr_self',
                'usr_other'
            ])
        );
        expect(await screen.findByText('World A')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        renderPage();

        expect(
            await screen.findByText('hotworlds.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appHotWorldsGet).not.toHaveBeenCalled();
    });

    it('榜单客户端分页：先渲染一页，「加载更多」再出一页', async () => {
        mocks.appHotWorldsGet.mockResolvedValue(
            Array.from({ length: 12 }, (_, index) =>
                worldRow({
                    worldId: `wrld_${index}`,
                    worldName: `World ${index}`
                })
            )
        );

        renderPage();

        expect(await screen.findByText('World 0')).toBeTruthy();
        expect(screen.queryByText('World 11')).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: 'hotworlds.show_more' })
        );

        expect(await screen.findByText('World 11')).toBeTruthy();
        expect(screen.getByText('hotworlds.all_loaded')).toBeTruthy();
    });
});
