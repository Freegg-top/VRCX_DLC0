// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { RemoteModerationRow } from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileModerationStore } from '../state/mobileModerationStore';
import { ModerationPage } from './ModerationPage';

const syncRefresh = vi.fn();
const syncUpdate = vi.fn();
const localList = vi.fn();
let hostAvailable = true;

vi.mock('../bindings', () => ({
    commands: {
        appModerationSyncRefresh: (...args: unknown[]) => syncRefresh(...args),
        appModerationSyncUpdate: (...args: unknown[]) => syncUpdate(...args),
        appLocalModerationList: (...args: unknown[]) => localList(...args)
    }
}));

vi.mock('../runtime/mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    currentMobileUserId: () =>
        String(useRuntimeStore.getState().auth.currentUserId ?? '').trim(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '')
}));

/**
 * 页面渲染与交互（jsdom）：按聚焦账号取数、空态、失败态（本地化文案 + 可展开
 * 原始详情）、类型 / 关键词筛选、行操作的成功与失败。
 */
function row(
    overrides: Partial<RemoteModerationRow> = {}
): RemoteModerationRow {
    return {
        id: 'mod_1',
        type: 'block',
        sourceUserId: 'usr_other',
        sourceDisplayName: 'Other',
        targetUserId: 'usr_target',
        targetDisplayName: 'Target',
        created: '2026-12-01T00:00:00.000Z',
        ...overrides
    };
}

function refreshResult(rows: RemoteModerationRow[]) {
    return {
        accepted: true,
        userId: 'usr_other',
        remoteCount: rows.length,
        localCount: rows.length,
        rows
    };
}

function account(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId === 'usr_self' ? 'Me' : 'Other',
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

function seedScope(
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
): void {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((entry) => entry.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function focusSecondaryAccount(): void {
    seedScope(
        [account('usr_self', true), account('usr_other', false)],
        'usr_other'
    );
}

beforeEach(() => {
    syncRefresh.mockReset();
    syncUpdate.mockReset();
    localList.mockReset();
    hostAvailable = true;
    useMobileModerationStore.getState().reset();
    useMobileAccountScopeStore.getState().reset();
    useRuntimeStore.getState().setAuthBootstrap({
        currentUserId: 'usr_self',
        currentUserDisplayName: 'Me',
        currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
    });
    focusSecondaryAccount();
});

afterEach(() => {
    cleanup();
});

describe('ModerationPage', () => {
    it('lists the focused account entries and reads as that account', async () => {
        syncRefresh.mockResolvedValue(
            refreshResult([
                row({ id: 'a', targetDisplayName: 'Alice' }),
                row({ id: 'b', type: 'mute', targetDisplayName: 'Bob' })
            ])
        );

        render(<ModerationPage />);

        expect(await screen.findByText('Alice')).toBeTruthy();
        expect(screen.getByText('Bob')).toBeTruthy();
        expect(screen.getByText('moderation.count')).toBeTruthy();
        await waitFor(() =>
            expect(syncRefresh).toHaveBeenCalledWith(
                {
                    userId: 'usr_other',
                    endpoint: 'https://api.vrchat.cloud/api/1'
                },
                'usr_other'
            )
        );
    });

    it('shows the empty state for an account without entries', async () => {
        syncRefresh.mockResolvedValue(refreshResult([]));

        render(<ModerationPage />);

        expect(await screen.findByText('moderation.empty')).toBeTruthy();
        expect(screen.queryByText('moderation.empty_filtered')).toBeNull();
    });

    it('reports a missing host instead of calling the backend', async () => {
        hostAvailable = false;

        render(<ModerationPage />);

        expect(
            await screen.findByText('moderation.host_unavailable')
        ).toBeTruthy();
        expect(
            screen.getByText('moderation.host_unavailable_hint')
        ).toBeTruthy();
        expect(syncRefresh).not.toHaveBeenCalled();
    });

    it('shows a localized load error with an expandable raw detail', async () => {
        syncRefresh.mockRejectedValue(new Error('VRChat 503'));
        localList.mockRejectedValue(new Error('db locked'));

        render(<ModerationPage />);

        expect(await screen.findByText('moderation.error')).toBeTruthy();
        // 原始错误串不直接出现在界面上。
        expect(screen.queryByText('db locked')).toBeNull();
        await userEvent.click(
            screen.getByRole('button', { name: /settings\.error_detail_show/ })
        );
        expect(screen.getByText('db locked')).toBeTruthy();
    });

    it('keeps the local snapshot and explains the failed refresh', async () => {
        syncRefresh.mockRejectedValue(new Error('network down'));
        localList.mockResolvedValue([
            {
                userId: 'usr_target',
                updatedAt: '2026-12-02T00:00:00.000Z',
                displayName: 'Target',
                block: true,
                mute: false
            }
        ]);

        render(<ModerationPage />);

        expect(await screen.findByText('Target')).toBeTruthy();
        expect(screen.getByText('moderation.remote_failed')).toBeTruthy();
        await userEvent.click(
            screen.getByRole('button', { name: /settings\.error_detail_show/ })
        );
        expect(screen.getByText('network down')).toBeTruthy();
        expect(localList).toHaveBeenCalledWith('usr_other', ['usr_other']);
    });

    it('filters by type and by keyword', async () => {
        syncRefresh.mockResolvedValue(
            refreshResult([
                row({ id: 'a', type: 'block', targetDisplayName: 'Alice' }),
                row({ id: 'b', type: 'mute', targetDisplayName: 'Bob' })
            ])
        );

        render(<ModerationPage />);
        expect(await screen.findByText('Alice')).toBeTruthy();

        await userEvent.click(
            screen.getByRole('button', { name: 'moderation.type.mute' })
        );
        expect(screen.queryByText('Alice')).toBeNull();
        expect(screen.getByText('Bob')).toBeTruthy();
        expect(screen.getByText('moderation.count_filtered')).toBeTruthy();

        await userEvent.click(
            screen.getByRole('button', { name: 'moderation.filter_all' })
        );
        await userEvent.type(
            screen.getByLabelText('moderation.search_placeholder'),
            'ali'
        );
        expect(screen.getByText('Alice')).toBeTruthy();
        expect(screen.queryByText('Bob')).toBeNull();
        expect(screen.queryByText('moderation.empty_filtered')).toBeNull();

        await userEvent.clear(
            screen.getByLabelText('moderation.search_placeholder')
        );
        await userEvent.type(
            screen.getByLabelText('moderation.search_placeholder'),
            'zzz'
        );
        expect(screen.getByText('moderation.empty_filtered')).toBeTruthy();
        expect(screen.getByText('moderation.empty_filtered_hint')).toBeTruthy();
    });

    it('lifts a row through the action sheet and reports success', async () => {
        syncRefresh.mockResolvedValue(
            refreshResult([row({ targetDisplayName: 'Alice' })])
        );

        render(<ModerationPage />);
        await userEvent.click(
            await screen.findByRole('button', {
                name: 'Alice · moderation.type.block'
            })
        );

        // 面板本身是确认步骤：先看到详情与身份提示，再点解除。
        expect(screen.getByText('moderation.action_account_hint')).toBeTruthy();
        syncUpdate.mockResolvedValue({
            ownerUserId: 'usr_other',
            targetUserId: 'usr_target',
            type: 'block',
            enabled: false,
            local: null
        });
        syncRefresh.mockResolvedValue(refreshResult([]));
        await userEvent.click(
            screen.getByRole('button', { name: 'moderation.action_unblock' })
        );

        expect(syncUpdate).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Alice',
            type: 'block',
            enabled: false,
            actingUserId: 'usr_other'
        });
        expect(await screen.findByText('moderation.empty')).toBeTruthy();
        expect(screen.getByText('moderation.action_success')).toBeTruthy();
    });

    it('shows the failure reason and keeps the row when the command fails', async () => {
        syncRefresh.mockResolvedValue(
            refreshResult([row({ targetDisplayName: 'Alice' })])
        );

        render(<ModerationPage />);
        await userEvent.click(
            await screen.findByRole('button', {
                name: 'Alice · moderation.type.block'
            })
        );
        syncUpdate.mockRejectedValue(new Error('VRChat rejected the request'));
        await userEvent.click(
            screen.getByRole('button', { name: 'moderation.action_unblock' })
        );

        expect(
            await screen.findByText('moderation.action_failed')
        ).toBeTruthy();
        // 行还在，且没有任何成功提示。
        expect(
            screen.getByRole('button', {
                name: 'Alice · moderation.type.block'
            })
        ).toBeTruthy();
        expect(screen.queryByText('moderation.action_success')).toBeNull();
        await userEvent.click(
            screen.getByRole('button', { name: /settings\.error_detail_show/ })
        );
        expect(screen.getByText('VRChat rejected the request')).toBeTruthy();
    });

    it('refuses the merged view without calling the backend', async () => {
        seedScope([account('usr_self', true), account('usr_other', false)]);

        render(<ModerationPage />);

        expect(
            await screen.findByText('moderation.aggregate_locked')
        ).toBeTruthy();
        expect(
            screen.getByText('moderation.aggregate_locked_hint')
        ).toBeTruthy();
        expect(syncRefresh).not.toHaveBeenCalled();
        expect(syncUpdate).not.toHaveBeenCalled();
    });
});
