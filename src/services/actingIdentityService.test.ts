import { beforeEach, describe, expect, it } from 'vitest';

import { PlatformCommandError } from '@/platform/tauri/errors';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    actingUserIdFields,
    actionErrorTitle,
    resolveActingUserId
} from './actingIdentityService';

function seedAccounts(userIds: string[]) {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: userIds.map((userId) => ({
            userId,
            displayName: userId,
            username: userId,
            avatarUrl: null,
            session: 'warm' as const,
            friendCount: null,
            feedCount: null,
            unreadNotificationCount: null
        })),
        identities: [],
        order: userIds
    });
}

function setActiveUser(userId: string | null) {
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: userId }
    }));
}

describe('resolveActingUserId', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.getState().resetRuntimeState();
        seedAccounts(['usr_me', 'usr_other']);
        setActiveUser('usr_me');
    });

    it('returns nothing in the merged view (main session, no field)', () => {
        expect(resolveActingUserId()).toBeUndefined();
        expect(actingUserIdFields(resolveActingUserId())).toEqual({});
    });

    it('returns nothing when the focused account is the active one', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_me');

        expect(resolveActingUserId()).toBeUndefined();
    });

    it('returns the focused account when it is not the active one', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        expect(resolveActingUserId()).toBe('usr_other');
        expect(actingUserIdFields('usr_other')).toEqual({
            actingUserId: 'usr_other'
        });
    });

    it('returns nothing when the master switch is off', () => {
        useMultiAccountStore.getState().setEnabled(false);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        expect(resolveActingUserId()).toBeUndefined();
    });

    it('returns nothing in single-account mode', () => {
        seedAccounts(['usr_me']);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        expect(resolveActingUserId()).toBeUndefined();
    });
});

/**
 * 会话轮换（后端在「正在提供会话的账号」被关掉时自动换人）下的动作身份。
 *
 * 聚焦账号本身不随会话变化：数据按账号分表，聚焦数据不丢；
 * 变的只是「谁在提供会话」，因此动作身份必须按当前会话账号重新判定。
 */
describe('resolveActingUserId（会话轮换）', () => {
    beforeEach(() => {
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.getState().resetRuntimeState();
        seedAccounts(['usr_me', 'usr_other']);
        setActiveUser('usr_me');
    });

    it('轮换后聚焦原会话账号 → 继续带 actingUserId', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        expect(resolveActingUserId()).toBeUndefined();

        // 后端把会话轮换到另一个账号：聚焦账号从「活跃」变成「非活跃」。
        setActiveUser('usr_other');

        expect(resolveActingUserId()).toBe('usr_me');
        expect(actingUserIdFields(resolveActingUserId())).toEqual({
            actingUserId: 'usr_me'
        });
    });

    it('轮换后聚焦新会话账号 → 回到主会话路径', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        expect(resolveActingUserId()).toBe('usr_other');

        setActiveUser('usr_other');

        expect(resolveActingUserId()).toBeUndefined();
    });

    it('全部下线（无会话）时聚焦账号一律带 actingUserId', () => {
        useAccountScopeStore.getState().setFocusedUserId('usr_me');
        setActiveUser(null);

        expect(resolveActingUserId()).toBe('usr_me');
    });

    it('命令镜像可用时以命令给出的会话账号为准', () => {
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_other',
            onlineAccountIds: ['usr_other'],
            source: 'command'
        });
        useAccountScopeStore.getState().setFocusedUserId('usr_me');

        // store 兜底仍认为 usr_me 在提供会话，命令镜像说已经换成 usr_other。
        expect(resolveActingUserId()).toBe('usr_me');

        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        expect(resolveActingUserId()).toBeUndefined();
    });
});

describe('actionErrorTitle', () => {
    it('keeps the legacy resolution without an acting identity', () => {
        expect(actionErrorTitle(new Error('boom'), 'fallback')).toBe('boom');
        expect(actionErrorTitle('offline', 'fallback')).toBe('fallback');
    });

    it('surfaces the backend message when acting as another account', () => {
        const rawError = {
            code: 'custom',
            message: '该账号凭据已过期，请重新登录'
        };
        const normalized = new PlatformCommandError(
            {
                ...rawError,
                code: 'custom'
            },
            rawError
        );
        // 平台层会把命令名拼进 message；这里必须取结构化 payload 的原始文案。
        normalized.message = `Tauri command failed: app__vrchat_boop_send: ${rawError.message}`;

        expect(actionErrorTitle(normalized, 'fallback', 'usr_other')).toBe(
            '该账号凭据已过期，请重新登录'
        );
        // 主会话路径不变。
        expect(actionErrorTitle(normalized, 'fallback')).toBe(
            normalized.message
        );
    });

    it('falls back to the legacy resolution when there is no structured payload', () => {
        expect(
            actionErrorTitle(new Error('rate limited'), 'fallback', 'usr_other')
        ).toBe('rate limited');
        expect(actionErrorTitle('offline', 'fallback', 'usr_other')).toBe(
            'fallback'
        );
    });
});
