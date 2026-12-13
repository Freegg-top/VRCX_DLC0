// @vitest-environment jsdom

import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../../state/mobileAccountScopeStore';
import { useMobileAccountScope } from './useMobileAccountScope';

function account(overrides: Partial<MobileScopeAccount>): MobileScopeAccount {
    return {
        userId: 'usr_x',
        displayName: 'X',
        username: 'x',
        iconUrl: '',
        isCurrent: false,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: 0,
        feedCount: 0,
        unreadNotificationCount: 0,
        syncStatus: null,
        syncMode: null,
        ...overrides
    };
}

function seed(accounts: MobileScopeAccount[]): void {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((row) => row.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
}

beforeEach(() => {
    useMobileAccountScopeStore.getState().reset();
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_a' }
    }));
});

afterEach(() => {
    useMobileAccountScopeStore.getState().reset();
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: null }
    }));
});

describe('useMobileAccountScope sync modes', () => {
    it('only treats the off mode as explicitly offline', () => {
        seed([
            account({ userId: 'usr_a', isCurrent: true, syncMode: 'realtime' }),
            // 省电档：没有常驻连接，但快照在场是 API 的权威值，不能降级成离线。
            account({
                userId: 'usr_b',
                syncMode: 'polling',
                presenceState: 'offline'
            }),
            // 停用档：行上留着的是停同步前的旧值，一律降级。
            account({
                userId: 'usr_c',
                syncMode: 'off',
                presenceState: 'online'
            }),
            // 档位没读到（未知）：既不算停用，也不算在线。
            account({
                userId: 'usr_d',
                syncMode: null,
                presenceState: 'offline'
            }),
            // 未知档位但通道确实连着：在场快照非 offline。
            account({
                userId: 'usr_e',
                syncMode: null,
                presenceState: 'online',
                syncStatus: 'realtime'
            })
        ]);

        const { result } = renderHook(() => useMobileAccountScope());

        expect(result.current.activeUserId).toBe('usr_a');
        expect(result.current.isOwnerOnline('usr_a')).toBe(true);

        expect(result.current.isOwnerOnline('usr_b')).toBe(true);
        expect(result.current.isOwnerExplicitlyOffline('usr_b')).toBe(false);

        expect(result.current.isOwnerOnline('usr_c')).toBe(false);
        expect(result.current.isOwnerExplicitlyOffline('usr_c')).toBe(true);

        expect(result.current.isOwnerOnline('usr_d')).toBe(false);
        expect(result.current.isOwnerExplicitlyOffline('usr_d')).toBe(false);

        expect(result.current.isOwnerOnline('usr_e')).toBe(true);
        expect(result.current.isOwnerExplicitlyOffline('usr_e')).toBe(false);

        expect(result.current.isOwnerOnline('usr_missing')).toBe(false);
        expect(result.current.isOwnerExplicitlyOffline('usr_missing')).toBe(
            false
        );
    });
});
