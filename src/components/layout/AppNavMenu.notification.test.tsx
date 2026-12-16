// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router';
import {
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { SidebarProvider } from '@/ui/shadcn/sidebar';

const mocks = vi.hoisted(() => {
    const preferencesState = {
        preferencesHydrated: true,
        notificationLayout: 'notification-center',
        simpleMode: false,
        showNewDashboardButton: false,
        friendLogNotificationDot: true
    };
    const createStoreMock = (state: Record<string, unknown>) => {
        const useStore = (
            selector?: (value: Record<string, unknown>) => unknown
        ) => (selector ? selector(state) : state);
        useStore.getState = () => state;
        return useStore;
    };
    return {
        createStoreMock,
        preferencesState,
        setString: vi.fn(),
        setVrcNotificationCenterOpen: vi.fn()
    };
});

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getString: vi.fn(() => Promise.resolve('')),
        setString: mocks.setString
    }
}));

vi.mock('@/services/dashboardService', () => ({
    createDashboard: vi.fn(),
    deleteDashboard: vi.fn(),
    ensureDashboardsLoaded: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/inventoryBundleService', () => ({
    startInventoryBundleWatch: vi.fn(() => () => undefined)
}));

vi.mock('@/services/notificationMarkAllSeenService', () => ({
    markAllNotificationsSeenWithFeedback: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/preferencesService', () => ({
    setNavbarCollapsedPreference: vi.fn()
}));

vi.mock('@/services/shellNotificationDotService', () => ({
    removeShellMenuNotify: vi.fn(),
    syncShellNotificationDot: vi.fn()
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/services/toolActionService', () => ({
    triggerToolByKey: vi.fn()
}));

vi.mock('@/services/vrcNotificationService', () => ({
    refreshVrcNotificationsForCurrentUser: vi.fn(() => Promise.resolve()),
    setVrcNotificationCenterOpen: mocks.setVrcNotificationCenterOpen
}));

vi.mock('@/state/dashboardStore', () => ({
    useDashboardStore: mocks.createStoreMock({ dashboards: [] })
}));

vi.mock('@/state/friendLogStore', () => ({
    useFriendLogDotActive: () => false,
    useFriendLogStore: mocks.createStoreMock({ clearAllPendingOwners: vi.fn() })
}));

vi.mock('@/state/inventoryBundleStore', () => ({
    hasUnseenInventoryBundles: () => false,
    useInventoryBundleStore: mocks.createStoreMock({})
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: mocks.createStoreMock({ confirm: vi.fn() })
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: mocks.createStoreMock(mocks.preferencesState)
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: mocks.createStoreMock({ auth: { currentUserId: null } })
}));

vi.mock('@/state/sessionStore', () => ({
    useSessionStore: mocks.createStoreMock({ sessionPhase: 'idle' })
}));

vi.mock('@/state/shellStore', () => ({
    useShellStore: mocks.createStoreMock({
        notifiedMenus: [],
        sidebarOpen: true,
        shortcutHintsVisible: false
    })
}));

vi.mock('@/state/vrcNotificationStore', () => ({
    selectCanMarkAllSeen: () => false,
    selectHasUnreadToMark: () => false,
    useVrcNotificationStore: mocks.createStoreMock({
        unseenCount: 0,
        markAllSeenProgress: null
    })
}));

vi.mock('./CustomNavDialog', () => ({
    CustomNavDialog: () => null
}));

import { AppNavMenu } from './AppNavMenu';

function PathnameProbe() {
    const location = useLocation();
    return <span data-testid="pathname">{location.pathname}</span>;
}

function renderNavMenu() {
    return render(
        <MemoryRouter initialEntries={['/feed']}>
            <SidebarProvider>
                <AppNavMenu isCollapsed={false} />
                <PathnameProbe />
            </SidebarProvider>
        </MemoryRouter>
    );
}

beforeAll(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false
    }));
});

beforeEach(() => {
    mocks.setVrcNotificationCenterOpen.mockReset();
    mocks.preferencesState.notificationLayout = 'notification-center';
});

afterEach(() => {
    cleanup();
});

describe('AppNavMenu notification entry', () => {
    it('opens the notification page like any other nav entry', async () => {
        renderNavMenu();

        const entry = await screen.findByText('nav_tooltip.notification');
        // 通知入口是普通功能页：和其它条目一样是链接，点击后中间区域显示消息条目
        // （还原老 VRCX 的侧栏功能行为），不开右侧通知中心浮层。
        expect(entry.closest('a')?.getAttribute('href')).toBe('/notification');
        fireEvent.click(entry);

        expect(mocks.setVrcNotificationCenterOpen).not.toHaveBeenCalled();
        expect(screen.getByTestId('pathname').textContent).toBe(
            '/notification'
        );
    });

    it('navigates to the notification table in the table layout', async () => {
        mocks.preferencesState.notificationLayout = 'table';
        renderNavMenu();

        const entry = await screen.findByText('nav_tooltip.notification');
        fireEvent.click(entry);

        expect(mocks.setVrcNotificationCenterOpen).not.toHaveBeenCalled();
        expect(screen.getByTestId('pathname').textContent).toBe(
            '/notification'
        );
    });

    it('keeps a regular entry as a link', async () => {
        renderNavMenu();

        const feed = await screen.findByText('nav_tooltip.feed');
        expect(feed.closest('a')?.getAttribute('href')).toBe('/feed');
    });
});
