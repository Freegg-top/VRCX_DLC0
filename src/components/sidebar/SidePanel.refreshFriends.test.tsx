// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 重量级子组件全部打桩：本用例只验证 rail 上的「刷新好友列表」按钮
// （位置 / 样式 / 复用 refreshFriends() 的行为），好友列表本身另有测试。

const mocks = vi.hoisted(() => ({
    refreshFriendAndFavoriteSnapshots: vi.fn(),
    toastAdd: vi.fn(),
    setActiveTab: vi.fn(),
    auth: {
        currentUserId: 'usr_self' as string | null,
        currentUserSnapshot: { id: 'usr_self' } as unknown
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: vi.fn((_key: string, fallback: boolean) =>
            Promise.resolve(fallback)
        ),
        getString: vi.fn((_key: string, fallback: string) =>
            Promise.resolve(fallback)
        )
    }
}));

vi.mock('@/services/backgroundMaintenanceService', () => ({
    refreshFriendAndFavoriteSnapshots: mocks.refreshFriendAndFavoriteSnapshots
}));

// rail 底部的简洁模式开关要读 / 写偏好：这里不验证它，直接打桩。
vi.mock('@/services/preferencesService', () => ({
    setSimpleModePreference: vi.fn(() => Promise.resolve(true)),
    setThemeModePreference: vi.fn()
}));

vi.mock('@/services/sidebarTabService', () => ({
    hydrateSidebarTabLayout: vi.fn(() => Promise.resolve()),
    saveSidebarTabLayout: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('@/services/windowModeService', () => ({
    restoreNormalWindowModeForIntent: vi.fn()
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: (
        selector: (state: { simpleMode: boolean }) => unknown
    ) => selector({ simpleMode: false })
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: Object.assign(() => undefined, {
        getState: () => ({ auth: mocks.auth })
    })
}));

vi.mock('./FriendsSidebar', () => ({
    FriendsSidebar: () => <div data-testid="friends-sidebar" />
}));

vi.mock('./GroupsSidebar', () => ({ GroupsSidebar: () => null }));

vi.mock('./world-rooms/WorldRoomsSidebar', () => ({
    WorldRoomsSidebar: () => null
}));

vi.mock('./world-rooms/WorldRoomsTabRail', () => ({
    WorldRoomsTabRail: () => null
}));

vi.mock('./side-panel/SidePanelSelfHeader', () => ({
    SidePanelSelfHeader: () => null
}));

vi.mock('./side-panel/SidePanelAccountArea', () => ({
    SidePanelAccountArea: () => null
}));

vi.mock('./side-panel/SidePanelCustomTabsDialog', () => ({
    SidePanelCustomTabsDialog: () => null
}));

vi.mock('./side-panel/SidePanelFavoriteGroupOrderDialog', () => ({
    SidePanelFavoriteGroupOrderDialog: () => null
}));

// 设置弹窗里的刷新入口保留：这里打桩成一颗可点的按钮，顺便断言它还走同一条刷新流程。
vi.mock('./side-panel/SidePanelSettingsPopover', () => ({
    SidePanelSettingsPopover: ({
        isRefreshing,
        onRefreshFriends
    }: {
        isRefreshing: boolean;
        onRefreshFriends: () => void;
    }) => (
        <button
            type="button"
            data-testid="settings-refresh"
            data-refreshing={isRefreshing ? 'true' : 'false'}
            onClick={onRefreshFriends}
        >
            settings refresh
        </button>
    )
}));

vi.mock('./useSidePanelSettingsState', () => ({
    useSidePanelSettingsState: () => ({
        favoriteGroupOrderDialogOpen: false,
        favoriteGroupOrderDraft: [],
        isAdvancedOpen: false,
        moveFavoriteGroupOrder: vi.fn(),
        resetFavoriteGroupOrder: vi.fn(),
        confirmFavoriteGroupOrder: vi.fn(),
        settingsPopoverOpen: false,
        setFavoriteGroupOrderDialogOpen: vi.fn(),
        setIsAdvancedOpen: vi.fn(),
        setSettingsPopoverOpen: vi.fn(),
        toggleFavoriteGroup: vi.fn(),
        updateBoolPreference: vi.fn(),
        updateStringPreference: vi.fn()
    })
}));

vi.mock('./useSidePanelTabData', () => ({
    useSidePanelTabData: () => ({
        allFavoriteGroupKeys: [],
        favoriteGroupItems: [],
        favoriteLoadStatus: 'idle',
        groupsTabVisible: false,
        orderedFavoriteGroupItems: [],
        resolvedSidebarFavoriteGroups: [],
        selectedFavoriteGroupLabel: '',
        tabItems: [
            {
                value: 'friends',
                label: 'Friends',
                railCountLabel: '3',
                title: 'Friends',
                icon: 'lucide:UserRound',
                layoutItem: {
                    id: 'friends',
                    type: 'system',
                    systemTab: 'friends',
                    icon: 'lucide:UserRound',
                    visible: true
                }
            }
        ],
        tabLayout: [],
        visibleTabLayout: []
    })
}));

vi.mock('./side-panel/useSidePanelActiveTab', () => ({
    useSidePanelActiveTab: () => ({
        activeTab: 'friends',
        setActiveTab: mocks.setActiveTab
    })
}));

import { SidePanel } from './SidePanel';

function railRefreshButton() {
    return screen.getByRole('button', { name: 'side_panel.refresh_tooltip' });
}

describe('SidePanel refresh friends button', () => {
    beforeEach(() => {
        mocks.refreshFriendAndFavoriteSnapshots.mockReset();
        mocks.toastAdd.mockReset();
        mocks.refreshFriendAndFavoriteSnapshots.mockResolvedValue(undefined);
        mocks.auth.currentUserId = 'usr_self';
        mocks.auth.currentUserSnapshot = { id: 'usr_self' };
    });

    afterEach(() => {
        cleanup();
    });

    it('sits right before the tab-settings button in the rail', () => {
        const { container } = render(<SidePanel />);

        const button = railRefreshButton();
        // 样式照搬老版：ghost + icon-sm + rounded-full + lucide RefreshCw。
        expect(button.getAttribute('data-variant')).toBe('ghost');
        expect(button.getAttribute('data-size')).toBe('icon-sm');
        expect(button.className).toContain('rounded-full');
        expect(button.querySelector('.lucide-refresh-cw')).toBeTruthy();

        const configButton = container
            .querySelector('.vrcx-0-side-panel-rail .lucide-sliders-horizontal')
            ?.closest('button');
        expect(configButton).toBeTruthy();
        // 紧挨：刷新按钮的下一个兄弟就是「配置页签」按钮。
        expect(button.nextElementSibling).toBe(configButton);
    });

    it('refreshes the friend snapshots and reports success', async () => {
        render(<SidePanel />);

        fireEvent.click(railRefreshButton());

        await waitFor(() => {
            expect(
                mocks.refreshFriendAndFavoriteSnapshots
            ).toHaveBeenCalledTimes(1);
        });
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'side_panel.success.friend_and_favorite_snapshots_refreshed'
        });
    });

    it('shows a spinner and disables the button while refreshing', async () => {
        let finishRefresh: (() => void) | undefined;
        mocks.refreshFriendAndFavoriteSnapshots.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    finishRefresh = resolve;
                })
        );
        render(<SidePanel />);

        fireEvent.click(railRefreshButton());

        await waitFor(() => {
            expect(railRefreshButton().hasAttribute('disabled')).toBe(true);
        });
        expect(
            railRefreshButton().querySelector('[data-slot="spinner"]')
        ).toBeTruthy();
        expect(
            railRefreshButton().querySelector('.lucide-refresh-cw')
        ).toBeNull();

        finishRefresh?.();

        await waitFor(() => {
            expect(railRefreshButton().hasAttribute('disabled')).toBe(false);
        });
        expect(
            railRefreshButton().querySelector('.lucide-refresh-cw')
        ).toBeTruthy();
    });

    it('reports the failure toast when the refresh rejects', async () => {
        mocks.refreshFriendAndFavoriteSnapshots.mockRejectedValue(
            new Error('boom')
        );
        render(<SidePanel />);

        fireEvent.click(railRefreshButton());

        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'boom'
            });
        });
    });

    it('keeps the existing guard when there is no current account', () => {
        mocks.auth.currentUserId = null;
        mocks.auth.currentUserSnapshot = null;
        render(<SidePanel />);

        fireEvent.click(railRefreshButton());

        expect(mocks.refreshFriendAndFavoriteSnapshots).not.toHaveBeenCalled();
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: 'side_panel.empty.no_authenticated_user_snapshot_is_available'
        });
    });

    it('keeps the cooldown notice from the shared refresh flow', async () => {
        render(<SidePanel />);

        fireEvent.click(railRefreshButton());
        await waitFor(() => {
            expect(
                mocks.refreshFriendAndFavoriteSnapshots
            ).toHaveBeenCalledTimes(1);
        });

        fireEvent.click(railRefreshButton());

        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'info',
                    title: expect.stringContaining(
                        'side_panel.refresh_available_in_seconds'
                    )
                })
            );
        });
        expect(mocks.refreshFriendAndFavoriteSnapshots).toHaveBeenCalledTimes(
            1
        );
    });

    it('leaves the settings popover refresh entry on the same flow', async () => {
        render(<SidePanel />);

        fireEvent.click(screen.getByTestId('settings-refresh'));

        await waitFor(() => {
            expect(
                mocks.refreshFriendAndFavoriteSnapshots
            ).toHaveBeenCalledTimes(1);
        });
    });
});
