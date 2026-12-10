// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    useExploreInstances: vi.fn(),
    openWorldDialog: vi.fn(),
    openUserDialog: vi.fn(),
    openGroupDialog: vi.fn(),
    followGroupEvent: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', async () =>
    (await import('@/test/mockCommands')).mockBindingsModule()
);

vi.mock('./useExploreInstances', () => ({
    useExploreInstances: mocks.useExploreInstances
}));

vi.mock('./components/ExploreEvents', () => ({
    ExploreEvents: () => <div data-testid="explore-events" />
}));

vi.mock('@/components/instances/InstanceActionBar', () => ({
    InstanceActionBar: ({ friendCount }: { friendCount?: number }) => (
        <div
            data-testid="instance-action-bar"
            data-friend-count={friendCount}
        />
    )
}));

vi.mock('@/services/dialogService', () => ({
    openWorldDialog: mocks.openWorldDialog,
    openUserDialog: mocks.openUserDialog,
    openGroupDialog: mocks.openGroupDialog
}));

vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string | null | undefined) => url ?? ''
}));

vi.mock('@/repositories/vrchatToolsRepository', () => ({
    default: { followGroupEvent: mocks.followGroupEvent }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn(), close: vi.fn() }
}));

vi.mock('@/ui/hint-tooltip', () => ({
    IntentTooltip: ({
        content,
        children
    }: {
        content: unknown;
        children: React.ReactNode;
    }) => (
        <span
            data-testid="intent-tooltip"
            title={typeof content === 'string' ? content : undefined}
        >
            {children}
        </span>
    ),
    HintTooltip: ({ children }: { children: React.ReactNode }) => (
        <span>{children}</span>
    )
}));

import {
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { ExploreInstancesPage } from './ExploreInstancesPage';

const discoverShelf = {
    id: 'discover',
    kind: 'instance' as const,
    source: 'discover' as const,
    titleKey: 'view.explore_instances.shelf.discover',
    subtitleKey: 'view.explore_instances.shelf.discover_subtitle'
};

const liveEventsShelf = {
    id: 'events-live',
    kind: 'event' as const,
    scope: 'live' as const,
    titleKey: 'view.explore_instances.shelf.live_events',
    subtitleKey: 'view.explore_instances.shelf.live_events_subtitle'
};

function entry(
    shelf: typeof discoverShelf | typeof liveEventsShelf,
    items: unknown[] = []
) {
    return {
        shelf,
        items,
        nextCursor: '',
        isLoading: false,
        hasLoaded: true,
        error: false
    };
}

function instanceFixture() {
    return {
        id: 'wrld_a:1',
        location: 'wrld_a:1~region(use)',
        worldId: 'wrld_a',
        worldName: 'World A',
        worldThumbnailUrl: 'thumb-a',
        userCount: 3,
        capacity: 16,
        ownerId: 'grp_owner',
        ownerName: 'Owner Group',
        ownerIconUrl: '',
        displayName: 'Movie night',
        categoryId: 'cat_1',
        vibeIds: ['vibe_1'],
        dominantLanguage: 'en',
        userIcons: [],
        friendOccupants: []
    };
}

function controllerFixture(activeShelfId = 'discover') {
    const discover = entry(discoverShelf, [instanceFixture()]);
    const events = entry(liveEventsShelf, [
        { id: 'evt_1', startsAt: '2026-01-01T10:00:00Z' }
    ]);
    return {
        shelves: [discover, events],
        instanceShelves: [discover],
        eventShelves: [events],
        activeShelfId,
        activeShelf: activeShelfId === 'discover' ? discover : events,
        isLoading: false,
        hasLoaded: true,
        friendNamesByLocation: new Map([['wrld_a:1~region(use)', ['Alice']]]),
        categories: [{ id: 'cat_1', name: 'Games' }],
        vibes: [{ id: 'vibe_1', name: 'Chill' }],
        selectShelf: vi.fn(),
        loadShelfContent: vi.fn(),
        updateEvent: vi.fn()
    };
}

describe('ExploreInstancesPage 账号绑定门', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.useExploreInstances.mockReturnValue(controllerFixture());
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('locks the whole page in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(<ExploreInstancesPage />);

        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).not.toBeNull();
        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        // 页面主体不渲染：聚合态不发任何实例 / 活动请求。
        expect(
            screen.queryByText('view.explore_instances.shelf.discover_subtitle')
        ).toBeNull();
    });
});

describe('ExploreInstancesPage', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        mocks.useExploreInstances.mockReturnValue(controllerFixture());
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('renders the shelf pills, the subtitle and the instance card', () => {
        render(<ExploreInstancesPage />);

        const discoverPill = screen.getByRole('button', {
            name: 'view.explore_instances.shelf.discover'
        });
        expect(discoverPill.getAttribute('aria-pressed')).toBe('true');
        expect(
            screen
                .getByRole('button', {
                    name: 'view.explore_instances.shelf.live_events'
                })
                .getAttribute('aria-pressed')
        ).toBe('false');
        expect(
            screen.getByText('view.explore_instances.shelf.discover_subtitle')
        ).not.toBeNull();

        // 卡片：世界名 / 所有者 / 显示名 / 分类 / 氛围 / 区域 / 访问类型 / 语言。
        expect(screen.getAllByText('World A').length).toBeGreaterThan(0);
        expect(screen.getByText('Owner Group')).not.toBeNull();
        expect(screen.getByText('Movie night')).not.toBeNull();
        expect(screen.getByText('Chill')).not.toBeNull();
        expect(screen.getByTitle('Games')).not.toBeNull();
        expect(screen.getByText('USE')).not.toBeNull();
        // 测试环境的 t() 原样返回键名（见 src/test/setup.ts）。
        expect(
            screen.getByText('dialog.new_instance.access_type_public')
        ).not.toBeNull();
        expect(screen.getByText('en')).not.toBeNull();
        // 好友数来自名册里在该位置的好友。
        expect(
            screen
                .getByTestId('instance-action-bar')
                .getAttribute('data-friend-count')
        ).toBe('1');
    });

    it('opens the world dialog from the card', () => {
        render(<ExploreInstancesPage />);

        fireEvent.click(screen.getAllByText('World A')[0]);

        expect(mocks.openWorldDialog).toHaveBeenCalledWith(
            expect.objectContaining({ worldId: 'wrld_a', title: 'World A' })
        );
    });

    it('switches shelves through the controller', () => {
        const controller = controllerFixture();
        mocks.useExploreInstances.mockReturnValue(controller);

        render(<ExploreInstancesPage />);

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.explore_instances.shelf.live_events'
            })
        );

        expect(controller.selectShelf).toHaveBeenCalledWith('events-live');
    });

    it('renders the event timeline for an event shelf', () => {
        mocks.useExploreInstances.mockReturnValue(
            controllerFixture('events-live')
        );

        render(<ExploreInstancesPage />);

        expect(screen.getByTestId('explore-events')).not.toBeNull();
    });

    it('shows the empty state text when the active shelf has no rows', () => {
        const controller = controllerFixture();
        controller.activeShelf = entry(discoverShelf, []);
        mocks.useExploreInstances.mockReturnValue(controller);

        render(<ExploreInstancesPage />);

        expect(
            screen.getByText('view.explore_instances.no_results')
        ).not.toBeNull();
    });

    it('shows the load failure text when the active shelf errored', () => {
        const controller = controllerFixture();
        controller.activeShelf = { ...entry(discoverShelf, []), error: true };
        mocks.useExploreInstances.mockReturnValue(controller);

        render(<ExploreInstancesPage />);

        expect(
            screen.getByText('view.explore_instances.load_failed')
        ).not.toBeNull();
    });

    it('offers load more only when the shelf has a cursor', () => {
        const controller = controllerFixture();
        controller.activeShelf = {
            ...entry(discoverShelf, [instanceFixture()]),
            nextCursor: 'cursor-2'
        };
        mocks.useExploreInstances.mockReturnValue(controller);

        render(<ExploreInstancesPage />);
        fireEvent.click(
            screen.getByRole('button', { name: 'common.load_more' })
        );

        expect(controller.loadShelfContent).toHaveBeenCalledWith('discover', {
            append: true
        });
    });
});
