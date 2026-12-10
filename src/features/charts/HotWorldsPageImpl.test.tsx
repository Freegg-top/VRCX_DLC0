// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    HotWorldFriendDetailRow,
    HotWorldRow
} from '@/repositories/hotWorldsRepository';

const mocks = vi.hoisted(() => ({
    getHotWorlds: vi.fn(),
    getHotWorldFriendDetail: vi.fn(),
    openUserDialog: vi.fn(),
    openWorldDialog: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserDisplayName: 'Me',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/repositories/hotWorldsRepository', () => ({
    default: {
        getHotWorlds: mocks.getHotWorlds,
        getHotWorldFriendDetail: mocks.getHotWorldFriendDetail
    }
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog,
    openWorldDialog: mocks.openWorldDialog
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = <T,>(
        selector: (state: typeof mocks.runtimeState) => T
    ) => selector(mocks.runtimeState);
    useRuntimeStore.getState = () => mocks.runtimeState;
    return { useRuntimeStore };
});

import { HotWorldsPage } from './HotWorldsPageImpl';

function worldRow(overrides: Partial<HotWorldRow> = {}): HotWorldRow {
    return {
        worldId: 'wrld_hot',
        worldName: 'Hot World',
        visitCount: 3,
        uniqueFriends: 2,
        lastVisited: '2026-12-01T10:00:00.000Z',
        trend: 'rising',
        ...overrides
    };
}

function friendRow(
    overrides: Partial<HotWorldFriendDetailRow> = {}
): HotWorldFriendDetailRow {
    return {
        userId: 'usr_alice',
        displayName: 'Alice',
        visitCount: 2,
        lastVisit: '2026-12-01T10:00:00.000Z',
        ...overrides
    };
}

describe('HotWorldsPage', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.runtimeState.auth.currentUserId = 'usr_self';
        mocks.getHotWorlds.mockResolvedValue([worldRow()]);
        mocks.getHotWorldFriendDetail.mockResolvedValue([friendRow()]);
    });

    afterEach(() => {
        cleanup();
    });

    it('loads the ranking with the default 30-day period', async () => {
        render(<HotWorldsPage />);

        await waitFor(() => expect(mocks.getHotWorlds).toHaveBeenCalled());
        expect(mocks.getHotWorlds).toHaveBeenCalledWith(30);
        expect(
            await screen.findByText('view.charts.hot_worlds.header')
        ).not.toBeNull();
        expect(await screen.findByText('Hot World')).not.toBeNull();
        expect(screen.getByText('#1')).not.toBeNull();
        expect(screen.queryByText('#2')).toBeNull();
    });

    it('switches the period and reloads the ranking', async () => {
        const user = userEvent.setup();
        render(<HotWorldsPage />);

        await screen.findByText('Hot World');
        await user.click(
            screen.getByRole('button', {
                name: 'view.charts.hot_worlds.period.days_7'
            })
        );

        await waitFor(() =>
            expect(mocks.getHotWorlds).toHaveBeenLastCalledWith(7)
        );
    });

    it('renders the empty state when no worlds match', async () => {
        mocks.getHotWorlds.mockResolvedValue([]);
        render(<HotWorldsPage />);

        expect(await screen.findByText('common.no_data')).not.toBeNull();
    });

    it('shows the load error with a retry button', async () => {
        const user = userEvent.setup();
        mocks.getHotWorlds.mockRejectedValue(new Error('database locked'));
        render(<HotWorldsPage />);

        expect(await screen.findByText('database locked')).not.toBeNull();
        mocks.getHotWorlds.mockResolvedValue([worldRow()]);
        await user.click(
            screen.getByRole('button', { name: 'common.action.retry' })
        );
        await waitFor(() =>
            expect(mocks.getHotWorlds).toHaveBeenCalledTimes(2)
        );
        expect(await screen.findByText('Hot World')).not.toBeNull();
    });

    it('opens the friend detail sheet for a world row', async () => {
        const user = userEvent.setup();
        render(<HotWorldsPage />);

        // 榜单行（#1 开头），与行内的世界名按钮区分开。
        await user.click(await screen.findByRole('button', { name: /^#1/ }));

        await waitFor(() =>
            expect(mocks.getHotWorldFriendDetail).toHaveBeenCalledWith(
                'wrld_hot',
                30
            )
        );
        expect(await screen.findByText('Alice')).not.toBeNull();
    });

    it('opens the world dialog from the world name', async () => {
        const user = userEvent.setup();
        render(<HotWorldsPage />);

        await screen.findByText('Hot World');
        await user.click(screen.getByText('Hot World'));

        expect(mocks.openWorldDialog).toHaveBeenCalledWith({
            worldId: 'wrld_hot'
        });
        // 世界名点击不应触发行展开的详情 Sheet。
        expect(mocks.getHotWorldFriendDetail).not.toHaveBeenCalled();
    });

    it('opens the user dialog from a friend in the sheet', async () => {
        const user = userEvent.setup();
        render(<HotWorldsPage />);

        await user.click(await screen.findByRole('button', { name: /^#1/ }));
        await user.click(await screen.findByRole('button', { name: /Alice/ }));

        expect(mocks.openUserDialog).toHaveBeenCalledWith({
            userId: 'usr_alice'
        });
    });

    it('clears data after logout', async () => {
        mocks.runtimeState.auth.currentUserId = null;
        render(<HotWorldsPage />);

        expect(await screen.findByText('common.no_data')).not.toBeNull();
        expect(mocks.getHotWorlds).not.toHaveBeenCalled();
    });
});
