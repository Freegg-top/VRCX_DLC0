import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SavedCredentialRecord } from '@/repositories/authRepository';

const mocks = vi.hoisted(() => ({
    loginAccount: vi.fn(() => Promise.resolve()),
    executeSavedCredentialLogin: vi.fn(() => Promise.resolve()),
    toastError: vi.fn()
}));

vi.mock('./accountLoginService', () => ({
    loginAccount: mocks.loginAccount
}));

vi.mock('./authExecutionService', () => ({
    executeSavedCredentialLogin: mocks.executeSavedCredentialLogin
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastError }
}));

vi.mock('./i18nService', () => ({
    default: { t: (key: string) => key }
}));

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    activateSavedAccount,
    partitionSavedAccounts
} from './accountSwitchService';

function entry(
    userId: string,
    hasLoginCredentials: boolean
): SavedCredentialRecord {
    return {
        user: { id: userId, displayName: userId, username: userId },
        loginParams: { username: userId },
        hasLoginCredentials,
        hasCookies: false
    };
}

describe('accountSwitchService（无登录页）', () => {
    beforeEach(() => {
        mocks.loginAccount.mockClear();
        mocks.executeSavedCredentialLogin.mockClear();
        mocks.toastError.mockClear();
        useRuntimeStore.getState().resetRuntimeState();
    });

    it('没有保存凭据的账号：打开软件内「添加账号」对话框预填，不登出当前会话', async () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_me' }
        }));

        await activateSavedAccount(entry('usr_other', false));

        expect(mocks.loginAccount).toHaveBeenCalledWith('usr_other');
        expect(mocks.executeSavedCredentialLogin).not.toHaveBeenCalled();
        // 当前会话保持在线。
        expect(useRuntimeStore.getState().auth.currentUserId).toBe('usr_me');
    });

    it('有保存凭据的账号：走原有会话切换路径', async () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_me' }
        }));

        await activateSavedAccount(entry('usr_other', true));

        expect(mocks.executeSavedCredentialLogin).toHaveBeenCalledTimes(1);
        expect(mocks.loginAccount).not.toHaveBeenCalled();
    });

    it('目标就是当前会话账号时不做任何事', async () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_me' }
        }));

        await activateSavedAccount(entry('usr_me', false));

        expect(mocks.loginAccount).not.toHaveBeenCalled();
        expect(mocks.executeSavedCredentialLogin).not.toHaveBeenCalled();
    });

    it('预填对话框打开失败时只 toast', async () => {
        mocks.loginAccount.mockRejectedValueOnce(new Error('boom'));

        await activateSavedAccount(entry('usr_other', false));

        expect(mocks.toastError).toHaveBeenCalledTimes(1);
    });

    it('分区：有凭据 / 当前账号可切，其余需要登录', () => {
        const accounts = [
            entry('usr_me', false),
            entry('usr_other', true),
            entry('usr_third', false)
        ];

        const { switchable, requiresLogin } = partitionSavedAccounts(
            accounts,
            'usr_me'
        );

        expect(switchable.map((item) => item.user.id)).toEqual([
            'usr_me',
            'usr_other'
        ]);
        expect(requiresLogin.map((item) => item.user.id)).toEqual([
            'usr_third'
        ]);
    });
});
