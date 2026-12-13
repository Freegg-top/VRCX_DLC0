import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';

import { useMobileActivationStore } from '../state/mobileActivationStore';

const appMobileNotificationActivationTake = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appMobileNotificationActivationTake: (...args: unknown[]) =>
            appMobileNotificationActivationTake(...args)
    }
}));

const {
    flushPendingMobileActivation,
    readMobileActivationContext,
    registerMobileActivationNavigator,
    resolveMobileActivationRoute,
    takeMobileNotificationActivation
} = await import('./mobileActivationController');

function signIn(): void {
    useSessionStore.getState().setSessionState({
        isLoggedIn: true,
        sessionPhase: 'ready'
    });
    useRuntimeStore.getState().setAuthBootstrap({ currentUserId: 'usr_self' });
}

describe('resolveMobileActivationRoute', () => {
    it('maps a user profile to the friend detail route', () => {
        expect(
            resolveMobileActivationRoute({
                kind: 'openUserProfile',
                userId: 'usr_a'
            })
        ).toBe('/friend/usr_a');
    });

    it('maps group and location targets to the existing feature pages', () => {
        expect(
            resolveMobileActivationRoute({
                kind: 'openGroupProfile',
                groupId: 'grp_a'
            })
        ).toBe('/feature/groups?groupId=grp_a');
        expect(
            resolveMobileActivationRoute({
                kind: 'openLocation',
                location: 'wrld_a:1234~region(us)'
            })
        ).toBe('/feature/instance?location=wrld_a%3A1234~region(us)');
    });

    it('returns null for empty ids and unknown targets', () => {
        expect(
            resolveMobileActivationRoute({
                kind: 'openUserProfile',
                userId: '  '
            })
        ).toBeNull();
        expect(resolveMobileActivationRoute(null)).toBeNull();
    });
});

describe('readMobileActivationContext', () => {
    it('reads the target carried by the feature routes', () => {
        expect(
            readMobileActivationContext('/feature/groups', '?groupId=grp_a')
        ).toEqual({ kind: 'group', value: 'grp_a' });
        expect(
            readMobileActivationContext('/feature/instance', '?location=wrld_a')
        ).toEqual({ kind: 'location', value: 'wrld_a' });
    });

    it('ignores other routes and empty values', () => {
        expect(
            readMobileActivationContext('/feed', '?groupId=grp_a')
        ).toBeNull();
        expect(
            readMobileActivationContext('/feature/groups', '?groupId=')
        ).toBeNull();
    });
});

describe('takeMobileNotificationActivation', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        appMobileNotificationActivationTake.mockReset();
        useMobileActivationStore.getState().clear();
        useSessionStore.getState().resetSessionState();
        useRuntimeStore.getState().setAuthBootstrap({ currentUserId: null });
        registerMobileActivationNavigator(null);
    });

    it('does nothing without a Tauri host', async () => {
        await takeMobileNotificationActivation();
        expect(appMobileNotificationActivationTake).not.toHaveBeenCalled();
    });

    it('treats a null target as a normal no-op', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        signIn();
        const navigate = vi.fn();
        registerMobileActivationNavigator(navigate);
        appMobileNotificationActivationTake.mockResolvedValue(null);

        await takeMobileNotificationActivation();

        expect(navigate).not.toHaveBeenCalled();
        expect(useMobileActivationStore.getState().target).toBeNull();
    });

    it('navigates to the user profile when the session is ready', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        signIn();
        const navigate = vi.fn();
        registerMobileActivationNavigator(navigate);
        appMobileNotificationActivationTake.mockResolvedValue({
            ownerUserId: 'usr_self',
            target: { kind: 'openUserProfile', userId: 'usr_a' }
        });

        await takeMobileNotificationActivation();

        expect(navigate).toHaveBeenCalledWith('/friend/usr_a');
        // 跳完就清掉：take 语义是「一次消费」。
        expect(useMobileActivationStore.getState().target).toBeNull();
    });

    it('still navigates when the activation belongs to another account', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        signIn();
        const navigate = vi.fn();
        registerMobileActivationNavigator(navigate);
        appMobileNotificationActivationTake.mockResolvedValue({
            ownerUserId: 'usr_other',
            target: { kind: 'openGroupProfile', groupId: 'grp_a' }
        });

        await takeMobileNotificationActivation();

        expect(navigate).toHaveBeenCalledWith('/feature/groups?groupId=grp_a');
    });

    it('holds the target until the session and the navigator are ready', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appMobileNotificationActivationTake.mockResolvedValue({
            ownerUserId: 'usr_self',
            target: { kind: 'openLocation', location: 'wrld_a:1' }
        });

        await takeMobileNotificationActivation();
        expect(useMobileActivationStore.getState().target).not.toBeNull();

        // 会话没就绪：注册了导航器也不跳。
        const navigate = vi.fn();
        registerMobileActivationNavigator(navigate);
        expect(navigate).not.toHaveBeenCalled();

        // 会话就绪后由桥的会话投影再冲一次。
        signIn();
        expect(flushPendingMobileActivation()).toBe(true);
        expect(navigate).toHaveBeenCalledWith(
            '/feature/instance?location=wrld_a%3A1'
        );
        expect(useMobileActivationStore.getState().target).toBeNull();
    });

    it('consumes the backend target only once for concurrent takes', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        signIn();
        registerMobileActivationNavigator(vi.fn());
        appMobileNotificationActivationTake.mockResolvedValue(null);

        await Promise.all([
            takeMobileNotificationActivation(),
            takeMobileNotificationActivation()
        ]);

        expect(appMobileNotificationActivationTake).toHaveBeenCalledTimes(1);
    });

    it('swallows command failures', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        signIn();
        registerMobileActivationNavigator(vi.fn());
        appMobileNotificationActivationTake.mockRejectedValue(
            new Error('command missing')
        );

        await expect(
            takeMobileNotificationActivation()
        ).resolves.toBeUndefined();
        expect(useMobileActivationStore.getState().target).toBeNull();
    });
});
