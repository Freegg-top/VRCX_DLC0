// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 重量级子组件全部打桩：本用例只验证 rail 底部「更多」按钮正上方的简洁模式开关
// （位置 / 外观 / 行为与原来的顶栏按钮一致）。

const mocks = vi.hoisted(() => ({
    setSimpleModePreference: vi.fn(() => Promise.resolve(true)),
    prefs: { simpleMode: false },
    setActiveTab: vi.fn(),
    auth: {
        currentUserId: 'usr_self' as string | null,
        currentUserSnapshot: { id: 'usr_self' } as unknown
    }
}));

vi.mock('@/services/preferencesService', () => ({
    setSimpleModePreference: mocks.setSimpleModePreference,
    setThemeModePreference: vi.fn()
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
    refreshFriendAndFavoriteSnapshots: vi.fn()
}));

vi.mock('@/services/sidebarTabService', () => ({
    hydrateSidebarTabLayout: vi.fn(() => Promise.resolve()),
    saveSidebarTabLayout: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/services/windowModeService', () => ({
    restoreNormalWindowModeForIntent: vi.fn()
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: (
        selector: (state: { simpleMode: boolean }) => unknown
    ) => selector(mocks.prefs)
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

// 「更多」按钮（设置弹窗）打桩成一颗按钮，只用来看它的位置。
vi.mock('./side-panel/SidePanelSettingsPopover', () => ({
    SidePanelSettingsPopover: () => (
        <button type="button" data-testid="settings-more-button">
            more
        </button>
    )
}));

vi.mock('./useSidePanelSettingsState', () => ({
    useSidePanelSettingsState: () => ({
        favoriteGroupOrderDialogOpen: false,
        favoriteGroupOrderDialogDraft: [],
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
        tabItems: [],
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

function simpleModeButton() {
    return document.querySelector<HTMLElement>('[data-simple-mode]');
}

describe('SidePanel simple mode toggle', () => {
    beforeEach(() => {
        mocks.setSimpleModePreference.mockClear();
        mocks.prefs.simpleMode = false;
    });

    afterEach(() => {
        cleanup();
    });

    it('sits directly above the more button at the bottom of the rail', () => {
        render(<SidePanel />);

        const button = simpleModeButton();
        expect(button).not.toBeNull();
        expect(button?.closest('.vrcx-0-side-panel-rail')).not.toBeNull();
        // 外观与相邻的图标按钮一致。
        expect(button?.getAttribute('data-variant')).toBe('ghost');
        expect(button?.getAttribute('data-size')).toBe('icon-sm');
        expect(button?.className).toContain('text-muted-foreground');

        const moreButton = screen.getByTestId('settings-more-button');
        // 紧挨着「更多」按钮的正上方：开关所在的那一层后面就是「更多」。
        expect(button?.parentElement?.nextElementSibling).toBe(moreButton);
        // 同一组（mt-auto）里，所以始终贴在底部。
        expect(button?.closest('.mt-auto')).toBe(
            moreButton.closest('.mt-auto')
        );
    });

    it('shows the current mode and switches on click', () => {
        render(<SidePanel />);

        const button = simpleModeButton() as HTMLElement;
        expect(button.getAttribute('data-simple-mode')).toBe('false');
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(button.getAttribute('aria-label')).toBe('app_menu.full_mode');
        expect(button.querySelector('.lucide-maximize-2')).toBeTruthy();

        fireEvent.click(button);

        expect(mocks.setSimpleModePreference).toHaveBeenCalledWith(true);
    });

    it('previews the mode it will switch to on hover', () => {
        render(<SidePanel />);

        const button = simpleModeButton() as HTMLElement;
        fireEvent.mouseEnter(button);

        expect(button.getAttribute('aria-label')).toBe('app_menu.simple_mode');
        expect(button.querySelector('.lucide-minimize-2')).toBeTruthy();
    });

    it('stays rendered in simple mode so it can switch back', () => {
        mocks.prefs.simpleMode = true;
        render(<SidePanel />);

        const button = simpleModeButton() as HTMLElement;
        expect(button.getAttribute('data-simple-mode')).toBe('true');
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.getAttribute('aria-label')).toBe('app_menu.simple_mode');

        fireEvent.click(button);

        expect(mocks.setSimpleModePreference).toHaveBeenCalledWith(false);
    });
});
