import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { AccountRecord } from '@/shared/accounts/identity';

// bindings 用可变对象：测试按需「生成」或「拿掉」appRuntimeSessionState 命令。
const bindings = vi.hoisted(() => ({
    commands: {} as Record<string, unknown>
}));

vi.mock('@/platform/tauri/bindings', () => bindings);

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import {
    getRuntimeSessionStateSnapshot,
    useRuntimeSessionStateStore
} from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    ensureRuntimeSessionStateLoaded,
    isRuntimeSessionStateCommandAvailable,
    readRuntimeSessionState,
    resetRuntimeSessionStateWatch
} from './runtimeSessionStateService';

function account(
    userId: string,
    overrides: Partial<AccountRecord> = {}
): AccountRecord {
    return {
        userId,
        displayName: userId,
        username: userId,
        avatarUrl: null,
        session: 'offline',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        ...overrides
    };
}

function seedRegistry(accounts: AccountRecord[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts,
        identities: [],
        order: accounts.map((entry) => entry.userId)
    });
}

function setActiveUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

describe('runtimeSessionStateService（特性探测）', () => {
    beforeEach(() => {
        bindings.commands = {};
        useAccountRegistryStore.getState().resetAccountRegistry();
        useRuntimeStore.getState().resetRuntimeState();
        resetRuntimeSessionStateWatch();
        seedRegistry([
            account('usr_a', { session: 'active' }),
            account('usr_b', { session: 'offline' })
        ]);
        setActiveUser('usr_a');
    });

    it('命令未生成时不发 IPC，直接用 store 数据兜底', async () => {
        expect(isRuntimeSessionStateCommandAvailable()).toBe(false);

        const state = await readRuntimeSessionState();

        expect(state).toEqual({
            activeAccountUserId: 'usr_a',
            onlineAccountIds: ['usr_a']
        });
        // 没有命令 → 没有任何 IPC 调用可发生（代理上不存在该键）。
        expect(bindings.commands.appRuntimeSessionState).toBeUndefined();
    });

    it('命令生成后自动切到命令结果', async () => {
        const command = vi.fn(() =>
            Promise.resolve({
                activeAccountUserId: 'usr_b',
                onlineAccountIds: ['usr_b', 'usr_b', '  ']
            })
        );
        bindings.commands.appRuntimeSessionState = command;

        expect(isRuntimeSessionStateCommandAvailable()).toBe(true);
        await ensureRuntimeSessionStateLoaded();

        expect(command).toHaveBeenCalledTimes(1);
        expect(getRuntimeSessionStateSnapshot()).toEqual({
            activeAccountUserId: 'usr_b',
            onlineAccountIds: ['usr_b']
        });
        expect(useRuntimeSessionStateStore.getState().source).toBe('command');
    });

    it('命令抛错时回落到 store 数据', async () => {
        bindings.commands.appRuntimeSessionState = vi.fn(() =>
            Promise.reject(new Error('command missing'))
        );

        await ensureRuntimeSessionStateLoaded();

        expect(getRuntimeSessionStateSnapshot()).toEqual({
            activeAccountUserId: 'usr_a',
            onlineAccountIds: ['usr_a']
        });
        expect(useRuntimeSessionStateStore.getState().source).toBe('store');
    });

    it('命令返回形状不合法时回落到 store 数据', async () => {
        bindings.commands.appRuntimeSessionState = vi.fn(() =>
            Promise.resolve(null)
        );

        await ensureRuntimeSessionStateLoaded();

        expect(getRuntimeSessionStateSnapshot().activeAccountUserId).toBe(
            'usr_a'
        );
        expect(useRuntimeSessionStateStore.getState().source).toBe('store');
    });

    it('会话账号变化（轮换）后自动刷新镜像', async () => {
        const command = vi.fn(() =>
            Promise.resolve({
                activeAccountUserId: 'usr_a',
                onlineAccountIds: ['usr_a']
            })
        );
        bindings.commands.appRuntimeSessionState = command;
        await ensureRuntimeSessionStateLoaded();
        expect(command).toHaveBeenCalledTimes(1);

        // 后端把会话轮换到 usr_b，命令给出新结果。
        command.mockResolvedValue({
            activeAccountUserId: 'usr_b',
            onlineAccountIds: ['usr_b']
        });
        setActiveUser('usr_b');
        await vi.waitFor(() => {
            expect(command).toHaveBeenCalledTimes(2);
        });
        await vi.waitFor(() => {
            expect(getRuntimeSessionStateSnapshot().activeAccountUserId).toBe(
                'usr_b'
            );
        });
    });

    it('store 兜底：活跃会话账号始终算在线', async () => {
        seedRegistry([account('usr_a', { session: 'offline' })]);
        setActiveUser('usr_a');

        const state = await readRuntimeSessionState();

        expect(state.onlineAccountIds).toEqual(['usr_a']);
    });

    it('store 兜底：温备 / 实时通道账号算在线', async () => {
        seedRegistry([
            account('usr_a', { session: 'warm' }),
            account('usr_b', { session: 'offline', syncStatus: 'realtime' }),
            account('usr_c', {
                session: 'offline',
                syncStatus: 'stale_credentials'
            })
        ]);
        setActiveUser(null);

        const state = await readRuntimeSessionState();

        expect(state.activeAccountUserId).toBeNull();
        expect(state.onlineAccountIds).toEqual(['usr_a', 'usr_b']);
    });
});
