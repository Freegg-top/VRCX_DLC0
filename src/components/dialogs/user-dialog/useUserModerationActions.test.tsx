// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    updateModerationSync: vi.fn(),
    setVrchatUserModeration: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/services/moderationSyncService', () => ({
    updateModerationSync: mocks.updateModerationSync
}));

vi.mock('@/services/shellIntegrationService', () => ({
    setVrchatUserModeration: mocks.setVrchatUserModeration
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

// 默认 setup 的 t 会丢掉插值参数，这里保留 value 以便断言失败兜底文案。
vi.mock('react-i18next', async (importOriginal) => {
    const actual = await importOriginal<typeof import('react-i18next')>();
    return {
        ...actual,
        useTranslation: () => ({
            t: (key: string, options?: { value?: string }) =>
                options?.value ? `${key}:${options.value}` : key,
            i18n: { language: 'en', changeLanguage: () => Promise.resolve() }
        })
    };
});

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { useUserModerationActions } from './useUserModerationActions';

function seedTwoAccounts() {
    useAccountRegistryStore.getState().setAccountRegistry({
        accounts: ['usr_self', 'usr_other'].map((userId) => ({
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
        order: ['usr_self', 'usr_other']
    });
}

function renderModerationActions() {
    return renderHook(() =>
        useUserModerationActions({
            actionStatusRef: { current: 'idle' },
            avatarOverrideState: { hideAvatar: false, showAvatar: false },
            confirm: vi.fn(async () => ({ ok: true })),
            isCurrentUser: false,
            moderationRevisionRef: { current: 0 },
            moderationState: { block: false, mute: false },
            normalizedCurrentUserId: 'usr_self',
            profile: { id: 'usr_target', displayName: 'Target' },
            setActionStatus: vi.fn(),
            setAvatarOverrideState: vi.fn(),
            setExtendedModerationState: vi.fn(),
            setModerationState: vi.fn()
        })
    );
}

describe('useUserModerationActions 动作身份', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore
            .getState()
            .setAuthBootstrap({ currentUserId: 'usr_self' });
        mocks.updateModerationSync.mockResolvedValue({
            ownerUserId: 'usr_self',
            targetUserId: 'usr_target',
            type: 'block',
            local: { block: true, mute: false }
        });
    });

    it('blocks and mutes without actingUserId in the merged view', async () => {
        seedTwoAccounts();
        const { result } = renderModerationActions();

        await act(async () => {
            await result.current.setUserModeration('block', true);
        });
        await act(async () => {
            await result.current.setUserModeration('mute', false);
        });

        expect(mocks.updateModerationSync).toHaveBeenNthCalledWith(1, {
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'block',
            enabled: true
        });
        expect(mocks.updateModerationSync).toHaveBeenNthCalledWith(2, {
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'mute',
            enabled: false
        });
    });

    it('omits actingUserId when the focused account is the active one', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_self');
        const { result } = renderModerationActions();

        await act(async () => {
            await result.current.setUserModeration('block', true);
        });

        expect(mocks.updateModerationSync).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'block',
            enabled: true
        });
    });

    it('passes actingUserId when focusing another saved account', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const { result } = renderModerationActions();

        await act(async () => {
            await result.current.setUserModeration('mute', true);
        });
        await act(async () => {
            await result.current.setExtendedUserModeration('interactOff', true);
        });

        // input 结构按 bindings：targetUserId / targetDisplayName / type / enabled。
        expect(mocks.updateModerationSync).toHaveBeenNthCalledWith(1, {
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'mute',
            enabled: true,
            actingUserId: 'usr_other'
        });
        expect(mocks.updateModerationSync).toHaveBeenNthCalledWith(2, {
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'interactOff',
            enabled: true,
            actingUserId: 'usr_other'
        });
    });

    it('surfaces the backend message when acting as another account', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const { result } = renderModerationActions();
        const rawError = {
            code: 'custom',
            message: '该账号凭据已过期，请重新登录'
        };
        const { PlatformCommandError } =
            await import('@/platform/tauri/errors');
        const normalized = new PlatformCommandError(
            { code: 'custom', message: rawError.message },
            rawError
        );
        normalized.message = `Tauri command failed: app__moderation_sync_update: ${rawError.message}`;
        mocks.updateModerationSync.mockRejectedValue(normalized);

        await act(async () => {
            await result.current.setUserModeration('block', true);
        });

        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'error',
            title: '该账号凭据已过期，请重新登录'
        });
    });
});
