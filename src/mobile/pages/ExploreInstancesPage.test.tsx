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

import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { onlinePresence } from '@/test/presenceFixtures';

import {
    resetMobileExploreCreateOptionsCache,
    resetMobileExploreInstances
} from '../runtime/mobileExploreInstancesController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { ExploreInstancesPage } from './ExploreInstancesPage';

/**
 * 探索实例页：货架页签、实例卡片字段与跳转、活动区块与关注、空态 / 失败态 /
 * 宿主不可用 / 聚合态锁定、客户端分页。
 */
const mocks = vi.hoisted(() => ({
    discover: vi.fn(),
    active: vi.fn(),
    calendarDiscover: vi.fn(),
    createOptions: vi.fn(),
    follow: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatInstancesDiscoverGet: (...args: unknown[]) =>
            mocks.discover(...args),
        appVrchatInstancesActiveGet: (...args: unknown[]) =>
            mocks.active(...args),
        appVrchatToolsCalendarDiscoverGet: (...args: unknown[]) =>
            mocks.calendarDiscover(...args),
        appVrchatInstanceCreateOptionsGet: (...args: unknown[]) =>
            mocks.createOptions(...args),
        appVrchatToolsGroupEventFollow: (...args: unknown[]) =>
            mocks.follow(...args)
    }
}));

// 锁定态属于共享组件（外壳在用），页面测试里换成标记。
vi.mock('../components/accounts/MobileAccountBoundLockedState', () => ({
    MobileAccountBoundLockedState: ({ reason }: { reason: string }) => (
        <div data-testid="account-bound-locked">{reason}</div>
    )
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

function instanceRow(location: string, worldId: string, name: string) {
    return {
        id: location,
        location,
        world: { id: worldId, name, thumbnailImageUrl: '', capacity: 32 },
        n_users: 4,
        ownerId: 'grp_owner',
        ownerName: 'Owner Group',
        displayName: 'Room name',
        categoryId: 'cat_1',
        vibeIds: ['vibe_1'],
        dominantLanguage: 'en',
        userIcons: ['https://img.test/u1.png']
    };
}

function calendarPage(results: unknown[], nextCursor = '') {
    return {
        status: 200,
        data: JSON.stringify({ results, nextCursor })
    };
}

function LocationProbe() {
    const location = useLocation();
    const params = useParams();
    return (
        <div data-testid="navigated">
            {`${location.pathname}${location.search}`}
            {params.worldId ? ` world=${params.worldId}` : ''}
            {params.groupId ? ` group=${params.groupId}` : ''}
        </div>
    );
}

function renderPage() {
    return render(
        <MemoryRouter initialEntries={['/explore-instances']}>
            <Routes>
                <Route
                    path="/explore-instances"
                    element={<ExploreInstancesPage />}
                />
                <Route path="/instance" element={<LocationProbe />} />
                <Route path="/worlds/:worldId" element={<LocationProbe />} />
                <Route path="/groups/:groupId" element={<LocationProbe />} />
                <Route path="/friend/:userId" element={<LocationProbe />} />
            </Routes>
        </MemoryRouter>
    );
}

describe('ExploreInstancesPage', () => {
    beforeEach(() => {
        mocks.discover
            .mockReset()
            .mockResolvedValue([
                instanceRow('wrld_a:1', 'wrld_a', 'World A'),
                { id: 'no-location' }
            ]);
        mocks.active
            .mockReset()
            .mockResolvedValue([instanceRow('wrld_b:2', 'wrld_b', 'World B')]);
        mocks.calendarDiscover.mockReset().mockResolvedValue(
            calendarPage(
                [
                    {
                        id: 'evt_1',
                        ownerId: 'grp_1',
                        ownerName: 'Group One',
                        title: 'Event One',
                        startsAt: '2026-01-01T10:00:00Z',
                        endsAt: '2026-01-01T12:00:00Z',
                        interestedUserCount: 12
                    }
                ],
                ''
            )
        );
        mocks.createOptions.mockReset().mockResolvedValue({
            categories: [{ id: 'cat_1', name: 'Games' }],
            vibes: [{ id: 'vibe_1', name: 'Chill' }]
        });
        mocks.follow.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileExploreInstances();
        resetMobileExploreCreateOptionsCache();
        useFriendRosterStore.getState().resetRoster();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_friend: {
                    id: 'usr_friend',
                    displayName: 'Alice',
                    username: 'alice'
                }
            },
            presenceById: {
                usr_friend: { rev: 1, view: onlinePresence('wrld_a:1') }
            },
            generation: 1
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('首屏渲染探索货架：页签、副标题与实例卡片字段', async () => {
        renderPage();

        expect(await screen.findByText('World A')).toBeTruthy();
        // 四个货架页签（实例 ×2 + 活动 ×2）。
        expect(
            screen.getByRole('button', { name: 'explore.shelf.discover' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'explore.shelf.active' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', { name: 'explore.shelf.live_events' })
        ).toBeTruthy();
        expect(
            screen.getByRole('button', {
                name: 'explore.shelf.upcoming_events'
            })
        ).toBeTruthy();
        expect(
            screen.getByText('explore.shelf.discover_subtitle')
        ).toBeTruthy();
        // 人数 / 容量、好友数、分类、氛围、所有者、房间名。
        expect(screen.getByText('explore.occupants')).toBeTruthy();
        expect(screen.getByText('explore.friends_count')).toBeTruthy();
        expect(screen.getByText('Games')).toBeTruthy();
        expect(screen.getByText('Chill')).toBeTruthy();
        expect(screen.getByText('Owner Group')).toBeTruthy();
        expect(screen.getByText('Room name')).toBeTruthy();
        // 卡片上没有进房动作。
        expect(screen.queryByText('explore.join')).toBeNull();
    });

    it('点卡片信息进实例页，点世界名 / 缩略图进世界页', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'explore.open_instance' })
        );
        expect((await screen.findByTestId('navigated')).textContent).toContain(
            '/instance?location=wrld_a%3A1'
        );

        cleanup();
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();
        fireEvent.click(
            screen.getAllByRole('button', { name: 'explore.open_world' })[0]
        );
        expect((await screen.findByTestId('navigated')).textContent).toContain(
            '/worlds/wrld_a'
        );
    });

    it('切到活动货架：按时间归组 + 关注 / 取消关注回写', async () => {
        mocks.follow.mockResolvedValue({
            status: 200,
            data: JSON.stringify({
                id: 'evt_1',
                startsAt: '2026-01-01T10:00:00Z',
                userInterest: { isFollowing: true }
            })
        });
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'explore.shelf.live_events' })
        );

        expect(await screen.findByText('Event One')).toBeTruthy();
        expect(screen.getByText('Group One')).toBeTruthy();
        expect(screen.getByText('explore.event.interested')).toBeTruthy();
        expect(mocks.calendarDiscover).toHaveBeenCalledTimes(1);

        fireEvent.click(
            screen.getByRole('button', { name: 'explore.event.follow' })
        );

        await waitFor(() =>
            expect(mocks.follow).toHaveBeenCalledWith({
                groupId: 'grp_1',
                eventId: 'evt_1',
                isFollowing: true
            })
        );
        expect(
            await screen.findByRole('button', {
                name: 'explore.event.unfollow'
            })
        ).toBeTruthy();
    });

    it('点活动卡进群组页', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: 'explore.shelf.live_events' })
        );
        expect(await screen.findByText('Event One')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'explore.event.open_group' })
        );

        expect((await screen.findByTestId('navigated')).textContent).toContain(
            '/groups/grp_1'
        );
    });

    it('空结果落到空态', async () => {
        mocks.discover.mockResolvedValue([]);

        renderPage();

        expect(await screen.findByText('explore.no_results')).toBeTruthy();
    });

    it('首次加载失败：整页失败态 + 重试', async () => {
        mocks.discover.mockRejectedValue(new Error('boom'));

        renderPage();

        expect(await screen.findByText('explore.load_failed')).toBeTruthy();
        // 原始错误串默认不直接显示。
        expect(screen.queryByText('boom')).toBeNull();

        mocks.discover.mockResolvedValue([
            instanceRow('wrld_a:1', 'wrld_a', 'World A')
        ]);
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));

        expect(await screen.findByText('World A')).toBeTruthy();
    });

    it('刷新失败：保留已加载的行 + 顶部失败提示', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        mocks.discover.mockRejectedValue(new Error('boom'));
        fireEvent.click(
            screen.getByRole('button', { name: 'explore.refresh' })
        );

        expect(await screen.findByText('explore.load_failed')).toBeTruthy();
        expect(screen.getByText('World A')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        renderPage();

        expect(
            await screen.findByText('explore.host_unavailable')
        ).toBeTruthy();
        expect(mocks.discover).not.toHaveBeenCalled();
    });

    it('聚合态：整页锁定，不发命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        renderPage();

        expect(await screen.findByTestId('account-bound-locked')).toBeTruthy();
        expect(mocks.discover).not.toHaveBeenCalled();
        expect(mocks.createOptions).not.toHaveBeenCalled();
    });

    it('加载更多：客户端分页多渲染一屏', async () => {
        mocks.discover.mockResolvedValue(
            Array.from({ length: 20 }, (_, index) =>
                instanceRow(
                    `wrld_${index}:1`,
                    `wrld_${index}`,
                    `World ${index}`
                )
            )
        );

        renderPage();

        expect(await screen.findByText('World 0')).toBeTruthy();
        expect(screen.queryByText('World 19')).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: 'explore.show_more' })
        );

        expect(await screen.findByText('World 19')).toBeTruthy();
        expect(mocks.discover).toHaveBeenCalledTimes(1);
    });

    it('切回已加载过的货架不重复请求', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'explore.shelf.active' })
        );
        expect(await screen.findByText('World B')).toBeTruthy();
        fireEvent.click(
            screen.getByRole('button', { name: 'explore.shelf.discover' })
        );
        expect(await screen.findByText('World A')).toBeTruthy();

        expect(mocks.discover).toHaveBeenCalledTimes(1);
        expect(mocks.active).toHaveBeenCalledTimes(1);
    });
});
