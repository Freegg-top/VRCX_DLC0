// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SavedAuthSnapshot } from '@/repositories/authRepository';

const mocks = vi.hoisted(() => ({
    executeAutoLogin: vi.fn(),
    showAuthFailureToast: vi.fn(),
    getCachedAuthSnapshot: vi.fn(),
    refreshSavedAuthSnapshot: vi.fn()
}));

vi.mock('@/services/authAutoLoginService', () => ({
    executeReactAutoLogin: mocks.executeAutoLogin
}));

vi.mock('@/services/authExecutionService', () => ({
    showAuthFailureToast: mocks.showAuthFailureToast
}));

vi.mock('@/services/authErrorDisplayService', () => ({
    getLoginErrorMessage: (_error: unknown, fallback: string) => fallback
}));

vi.mock('@/services/authSnapshotService', () => ({
    getCachedAuthSnapshot: mocks.getCachedAuthSnapshot,
    refreshSavedAuthSnapshot: mocks.refreshSavedAuthSnapshot
}));

import { useAccountAddDialogStore } from '@/state/accountAddDialogStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { useSilentAccountRestore } from './useSilentAccountRestore';

const savedCredential = {
    hasCookies: true,
    hasLoginCredentials: true,
    loginParams: { username: 'account' },
    user: { id: 'usr_1', displayName: 'User One' }
};

const snapshotWithCredentials: SavedAuthSnapshot = {
    autoLoginDelayEnabled: false,
    autoLoginDelaySeconds: 0,
    autoLoginReason: '',
    autoLoginStatus: 'available',
    lastUserLoggedIn: 'usr_1',
    savedCredentialsList: [savedCredential]
};

const emptySnapshot: SavedAuthSnapshot = {
    autoLoginDelayEnabled: false,
    autoLoginDelaySeconds: 0,
    autoLoginReason: 'No saved credentials were detected.',
    autoLoginStatus: 'missing-credentials',
    lastUserLoggedIn: null,
    savedCredentialsList: []
};

function Probe() {
    useSilentAccountRestore();
    return <span data-testid="probe">main-ui</span>;
}

function setBackendRuntimeReady() {
    useRuntimeStore.setState((state) => ({
        shell: {
            ...state.shell,
            backendRuntimeSnapshotHydrated: true,
            backendRuntimeSessionHydrating: false
        }
    }));
}

describe('useSilentAccountRestore（启动静默恢复）', () => {
    beforeEach(() => {
        mocks.executeAutoLogin.mockReset();
        mocks.showAuthFailureToast.mockReset();
        mocks.getCachedAuthSnapshot.mockReset();
        mocks.refreshSavedAuthSnapshot.mockReset();
        mocks.executeAutoLogin.mockResolvedValue({
            status: 'skipped',
            snapshot: null
        });
        mocks.getCachedAuthSnapshot.mockReturnValue(null);
        mocks.refreshSavedAuthSnapshot.mockResolvedValue(
            snapshotWithCredentials
        );

        useRuntimeStore.getState().resetRuntimeState();
        useSessionStore.getState().resetSessionState();
        useAccountAddDialogStore.getState().setOpen(false);
        setBackendRuntimeReady();
        useSessionStore.getState().setSessionState({ databaseReady: true });
    });

    afterEach(cleanup);

    it('有保存凭据且无会话时在后台发起恢复，且不阻塞渲染', async () => {
        render(<Probe />);

        // 渲染同步完成：主界面不被登录阻塞。
        expect(screen.getByTestId('probe').textContent).toBe('main-ui');
        await waitFor(() => {
            expect(mocks.executeAutoLogin).toHaveBeenCalledTimes(1);
        });
    });

    it('没有保存凭据时什么都不做（空状态）', async () => {
        mocks.refreshSavedAuthSnapshot.mockResolvedValue(emptySnapshot);

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalled();
        });
        expect(mocks.executeAutoLogin).not.toHaveBeenCalled();
    });

    it('后端已经恢复出会话时不发起（不抢同一条会话）', async () => {
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_1' }
        }));

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalled();
        });
        expect(mocks.executeAutoLogin).not.toHaveBeenCalled();
    });

    it('后端会话投影已到达（currentUserId 尚未写入）时也不发起', async () => {
        useRuntimeStore.setState((state) => ({
            authenticatedSession: {
                ...state.authenticatedSession,
                session: { userId: 'usr_1' } as never
            }
        }));

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalled();
        });
        expect(mocks.executeAutoLogin).not.toHaveBeenCalled();
    });

    it('内部会话被轮换置空（曾有过会话，revision>0）后不抢跑自动登录', async () => {
        // 用户把所有账号设为离线：currentUserId 清空、会话投影置空，
        // 但投影 revision 走过非零——这是常态而非掉线，静默恢复不应补登录
        //（否则轮换链会取消它并弹出英文取消提示）。
        useRuntimeStore.setState((state) => ({
            authenticatedSession: {
                revision: 3,
                session: null
            }
        }));

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalled();
        });
        expect(mocks.executeAutoLogin).not.toHaveBeenCalled();
    });

    it('手动登录进行中（添加账号对话框打开）时不发起', async () => {
        useAccountAddDialogStore.getState().setOpen(true);

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalled();
        });
        expect(mocks.executeAutoLogin).not.toHaveBeenCalled();
    });

    it('恢复失败只 toast，不抛错、不跳登录页', async () => {
        mocks.executeAutoLogin.mockRejectedValue(new Error('boom'));

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.showAuthFailureToast).toHaveBeenCalledTimes(1);
        });
        // 界面照常留在主界面。
        expect(screen.getByTestId('probe').textContent).toBe('main-ui');
    });

    it('快照读取失败时静默降级为空态', async () => {
        mocks.refreshSavedAuthSnapshot.mockRejectedValue(new Error('nope'));

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.refreshSavedAuthSnapshot).toHaveBeenCalled();
        });
        expect(mocks.executeAutoLogin).not.toHaveBeenCalled();
        expect(screen.getByTestId('probe').textContent).toBe('main-ui');
    });

    it('优先使用已缓存的快照，不重复读后端', async () => {
        mocks.getCachedAuthSnapshot.mockReturnValue(snapshotWithCredentials);

        render(<Probe />);

        await waitFor(() => {
            expect(mocks.executeAutoLogin).toHaveBeenCalledTimes(1);
        });
        expect(mocks.refreshSavedAuthSnapshot).not.toHaveBeenCalled();
    });
});
