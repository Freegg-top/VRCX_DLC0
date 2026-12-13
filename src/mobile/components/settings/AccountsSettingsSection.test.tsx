// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import { useMobileAccountsStore } from '../../state/mobileAccountsStore';
import { AccountsSettingsSection } from './AccountsSettingsSection';

const overviewList = vi.fn();
const multiGet = vi.fn();
const savedGet = vi.fn();
const modeGet = vi.fn();
const modeSet = vi.fn();
const deleteCredential = vi.fn();
const hydrateScope = vi.fn();

vi.mock('../../bindings', () => ({
    commands: {
        appAccountOverviewList: () => overviewList(),
        appAccountMultiAccountSettingsGet: () => multiGet(),
        appVrchatAuthSavedSnapshotGet: () => savedGet(),
        appMobileAccountSyncModeGet: (userId: string) => modeGet(userId),
        appMobileAccountSyncModeSet: async (userId: string, mode: string) => {
            const saved = await modeSet(userId, mode);
            // 落库后重拉要读到新档位：档位表跟着写。
            if (typeof saved === 'string') {
                persistedModes[userId] = saved;
            }
            return saved;
        },
        appVrchatAuthSavedCredentialDelete: (input: { userId: string }) =>
            deleteCredential(input)
    }
}));

// 移除账号后要重新水合账号范围；这里只验证「被调用」，范围水合本身另有测试。
vi.mock('../../runtime/mobileAccountScopeController', () => ({
    hydrateMobileAccountScope: () => hydrateScope()
}));

const REALTIME = 'settings.accounts_sync_mode_realtime';
const POLLING = 'settings.accounts_sync_mode_polling';
const OFF = 'settings.accounts_sync_mode_off';

function overview(ownerUserId: string) {
    return {
        ownerUserId,
        friendCount: 10,
        feedCount: 5,
        unreadNotificationCount: 0,
        lastSyncedAt: null,
        syncStatus: 'idle'
    };
}

/** 后端「已落库」的档位表：读命令按它返回，写命令成功后更新它。 */
const persistedModes: Record<string, string> = {};

function seed(owners: string[], modes: Record<string, string>): void {
    for (const key of Object.keys(persistedModes)) {
        delete persistedModes[key];
    }
    Object.assign(persistedModes, modes);
    overviewList.mockResolvedValue(owners.map(overview));
    multiGet.mockResolvedValue({ enabled: true });
    savedGet.mockResolvedValue({
        lastUserLoggedIn: owners[0],
        savedCredentialsList: owners.map((id) => ({
            user: { id, displayName: id.toUpperCase(), username: id }
        }))
    });
    modeGet.mockImplementation(
        async (userId: string) => persistedModes[userId] ?? 'polling'
    );
}

function renderSection(): void {
    render(
        <MemoryRouter>
            <AccountsSettingsSection />
        </MemoryRouter>
    );
}

function chip(name: string): HTMLElement {
    return screen.getByRole('button', { name });
}

beforeEach(() => {
    overviewList.mockReset();
    multiGet.mockReset();
    savedGet.mockReset();
    modeGet.mockReset();
    modeSet.mockReset();
    deleteCredential.mockReset();
    hydrateScope.mockReset().mockResolvedValue(undefined);
    // 当前账号由会话决定（`auth.currentUserId`）；其余账号才给三档。
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_a' }
    }));
    useMobileAccountsStore.setState({
        status: 'idle',
        error: null,
        multiAccountEnabled: true,
        rows: []
    });
});

afterEach(() => {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: null }
    }));
    cleanup();
});

describe('AccountsSettingsSection', () => {
    it('shows the three sync modes for secondary accounts only', async () => {
        seed(['usr_a', 'usr_b'], { usr_a: 'realtime', usr_b: 'polling' });
        renderSection();

        await waitFor(() => expect(chip(POLLING)).toBeTruthy());
        // 省电档（键缺失）如实显示成「省电」，不压成开 / 关。
        expect(chip(POLLING).getAttribute('aria-pressed')).toBe('true');
        expect(chip(REALTIME).getAttribute('aria-pressed')).toBe('false');
        expect(chip(OFF).getAttribute('aria-pressed')).toBe('false');
        // 每个账号一组，当前账号（走主通道）没有档位可选。
        expect(screen.getAllByRole('button', { name: POLLING })).toHaveLength(
            1
        );
        expect(screen.getByText('settings.accounts_current')).toBeTruthy();
        expect(modeGet).toHaveBeenCalledWith('usr_a');
        expect(modeGet).toHaveBeenCalledWith('usr_b');
    });

    it('writes the picked mode and keeps the persisted value', async () => {
        seed(['usr_a', 'usr_b'], { usr_a: 'realtime', usr_b: 'polling' });
        modeSet.mockImplementation(
            async (_userId: string, mode: string) => mode
        );
        renderSection();

        await waitFor(() => expect(chip(REALTIME)).toBeTruthy());
        await userEvent.click(chip(REALTIME));

        await waitFor(() =>
            expect(modeSet).toHaveBeenCalledWith('usr_b', 'realtime')
        );
        await waitFor(() =>
            expect(chip(REALTIME).getAttribute('aria-pressed')).toBe('true')
        );
    });

    it('rolls back to the persisted mode when the write fails', async () => {
        seed(['usr_a', 'usr_b'], { usr_a: 'realtime', usr_b: 'polling' });
        modeSet.mockRejectedValue(new Error('Tauri command failed: boom'));
        renderSection();

        await waitFor(() => expect(chip(OFF)).toBeTruthy());
        await userEvent.click(chip(OFF));

        await waitFor(() => expect(modeSet).toHaveBeenCalledTimes(1));
        await waitFor(() =>
            expect(chip(POLLING).getAttribute('aria-pressed')).toBe('true')
        );
        expect(chip(OFF).getAttribute('aria-pressed')).toBe('false');
    });

    it('removes a secondary account after an inline confirmation', async () => {
        seed(['usr_a', 'usr_b'], { usr_a: 'realtime', usr_b: 'polling' });
        // 第一次读列表有两个账号，移除后重拉只剩一个。
        overviewList
            .mockResolvedValueOnce([overview('usr_a'), overview('usr_b')])
            .mockResolvedValue([overview('usr_a')]);
        deleteCredential.mockResolvedValue({
            lastUserLoggedIn: 'usr_a',
            savedCredentialsList: []
        });
        renderSection();

        await waitFor(() => expect(screen.getByText('USR_B')).toBeTruthy());
        await userEvent.click(
            screen.getByRole('button', { name: 'settings.accounts_remove' })
        );
        // 确认前先把后果说清楚：只删凭据，本地历史保留。
        expect(screen.getByText('settings.accounts_remove_hint')).toBeTruthy();
        expect(deleteCredential).not.toHaveBeenCalled();

        await userEvent.click(
            screen.getByRole('button', {
                name: 'settings.accounts_remove_confirm'
            })
        );

        await waitFor(() =>
            expect(deleteCredential).toHaveBeenCalledWith({ userId: 'usr_b' })
        );
        await waitFor(() => expect(screen.queryByText('USR_B')).toBeNull());
        expect(hydrateScope).toHaveBeenCalled();
    });

    it('keeps the row and explains the failure when removal fails', async () => {
        seed(['usr_a', 'usr_b'], { usr_a: 'realtime', usr_b: 'polling' });
        deleteCredential.mockRejectedValue(
            new Error('Tauri command failed: boom')
        );
        renderSection();

        await waitFor(() => expect(screen.getByText('USR_B')).toBeTruthy());
        await userEvent.click(
            screen.getByRole('button', { name: 'settings.accounts_remove' })
        );
        await userEvent.click(
            screen.getByRole('button', {
                name: 'settings.accounts_remove_confirm'
            })
        );

        await waitFor(() =>
            expect(
                screen.getByText('settings.accounts_remove_failed')
            ).toBeTruthy()
        );
        expect(screen.getByText('USR_B')).toBeTruthy();
    });

    it('hides the per-account modes for a single account', async () => {
        seed(['usr_a'], { usr_a: 'realtime' });
        renderSection();

        await waitFor(() => expect(overviewList).toHaveBeenCalled());
        await waitFor(() =>
            expect(useMobileAccountsStore.getState().rows).toHaveLength(1)
        );
        expect(screen.queryByRole('button', { name: POLLING })).toBeNull();
    });
});
