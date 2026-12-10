// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountRecord } from '@/shared/accounts/identity';

vi.mock('@/services/accountRegistryService', () => ({
    ensureAccountRegistryLoaded: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    startAccountSyncStatusWatch: vi.fn(() => () => undefined)
}));

vi.mock('@/services/multiAccountSettingsService', () => ({
    ensureMultiAccountSettingsLoaded: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/runtimeSessionStateService', () => ({
    ensureRuntimeSessionStateLoaded: vi.fn(() => Promise.resolve())
}));

import { resolveActingUserId } from '@/services/actingIdentityService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useAccounts } from './useAccounts';
import { useMergedFriendRoster } from './useMergedFriendRoster';

function account(
    userId: string,
    session: AccountRecord['session']
): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session,
        friendCount: 1,
        feedCount: 10,
        unreadNotificationCount: 0
    };
}

function seedRegistry() {
    const accounts = [account('usr_a', 'active'), account('usr_b', 'offline')];
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: [
            {
                userId: 'usr_a',
                slot: 1,
                abbreviation: 'A',
                abbreviationKind: 'latin'
            },
            {
                userId: 'usr_b',
                slot: 2,
                abbreviation: 'B',
                abbreviationKind: 'latin'
            }
        ],
        order: ['usr_a', 'usr_b']
    });
}

function setActiveUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

/** 聚焦相关 hook 的探针：会话轮换时不允许抛错。 */
function Probe() {
    const { accounts, focusedUserId } = useAccounts();
    const currentUserId = useRuntimeStore((state) => state.auth.currentUserId);
    const merged = useMergedFriendRoster({
        activeUserId: currentUserId,
        friendsById: {},
        onlineIds: [],
        activeIds: [],
        offlineIds: [],
        orderedFriendIds: []
    });

    return (
        <div>
            <span data-testid="accounts">{accounts.length}</span>
            <span data-testid="focused">{focusedUserId ?? ''}</span>
            <span data-testid="acting">{resolveActingUserId() ?? ''}</span>
            <span data-testid="merged">
                {merged.isMerged ? 'merged' : 'scoped'}
            </span>
        </div>
    );
}

describe('聚焦态换会话（会话轮换）', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.getState().resetRuntimeState();
        seedRegistry();
        setActiveUser('usr_a');
    });

    afterEach(cleanup);

    it('会话账号变化时聚焦 hook 不崩，聚焦数据不丢', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_a');
        render(<Probe />);

        expect(screen.getByTestId('accounts').textContent).toBe('2');
        expect(screen.getByTestId('focused').textContent).toBe('usr_a');
        expect(screen.getByTestId('acting').textContent).toBe('');

        // 后端把会话从 usr_a 轮换到 usr_b：聚焦账号不变。
        act(() => {
            setActiveUser('usr_b');
        });

        expect(screen.getByTestId('accounts').textContent).toBe('2');
        expect(screen.getByTestId('focused').textContent).toBe('usr_a');
        expect(screen.getByTestId('acting').textContent).toBe('usr_a');
        expect(screen.getByTestId('merged').textContent).toBe('scoped');
    });

    it('会话全部下线（无会话）时聚焦态依然可用', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_b');
        render(<Probe />);

        act(() => {
            setActiveUser(null);
        });

        expect(screen.getByTestId('focused').textContent).toBe('usr_b');
        expect(screen.getByTestId('acting').textContent).toBe('usr_b');
    });

    it('合流态下会话账号变化不改变合流范围', () => {
        render(<Probe />);

        expect(screen.getByTestId('merged').textContent).toBe('merged');

        act(() => {
            setActiveUser('usr_b');
        });

        expect(screen.getByTestId('focused').textContent).toBe('');
        expect(screen.getByTestId('merged').textContent).toBe('merged');
        expect(screen.getByTestId('acting').textContent).toBe('');
    });
});
