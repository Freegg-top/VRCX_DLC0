import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useRuntimeStore } from '@/state/runtimeStore';

const commandMocks = vi.hoisted(() => ({
    unfriend: vi.fn(),
    unfriendSelection: vi.fn()
}));
const friendLogMocks = vi.hoisted(() => ({
    signalChanged: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appSocialUnfriend: commandMocks.unfriend,
        appSocialUnfriendSelection: commandMocks.unfriendSelection
    }
}));

vi.mock('@/services/friendLogMutationService', () => ({
    signalFriendLogChanged: friendLogMocks.signalChanged
}));

import { deleteFriend, deleteFriends } from './friendRelationshipService';

/** 预置两个已保存账号（多账号 UI 可见），活跃会话为 usr_self。 */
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

describe('friendRelationshipService.deleteFriend', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useRuntimeStore.getState().resetRuntimeState();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useMultiAccountStore.getState().resetMultiAccountSettings();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.example.test',
            currentUserSnapshot: {
                friends: ['usr_target']
            }
        });
        commandMocks.unfriend.mockResolvedValue({
            status: 'applied',
            targetUserId: 'usr_target',
            localError: null
        });
    });

    it('does not patch a newer account after a late remote response', async () => {
        commandMocks.unfriend.mockImplementation(async () => {
            useRuntimeStore.getState().setAuthBootstrap({
                currentUserId: 'usr_other',
                currentUserEndpoint: 'https://api.example.test',
                currentUserSnapshot: {
                    friends: ['usr_target']
                }
            });
            return {
                status: 'applied',
                targetUserId: 'usr_target',
                localError: null
            };
        });

        const result = await deleteFriend({
            currentUserId: 'usr_self',
            endpoint: 'https://api.example.test',
            userId: 'usr_target'
        });

        expect(result.stale).toBe(true);
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_target']
        });
        expect(friendLogMocks.signalChanged).not.toHaveBeenCalled();
    });

    it('reports a remote unfriend whose local write hit an auth-scope change as applied on VRChat', async () => {
        commandMocks.unfriend.mockResolvedValue({
            status: 'remoteOkLocalFailed',
            targetUserId: 'usr_target',
            localError:
                'Social mutation authentication scope changed during request.'
        });

        const result = await deleteFriend({
            currentUserId: 'usr_self',
            endpoint: 'https://api.example.test',
            userId: 'usr_target'
        });

        expect(result).toEqual({
            stale: false,
            userId: 'usr_target',
            localError:
                'Social mutation authentication scope changed during request.'
        });
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: []
        });
    });

    // —— 动作身份（actingUserId）三态 ——
    it('rejects in the merged view (account-bound action locked)', async () => {
        seedTwoAccounts();

        // 聚合态没有可归属的账号：删好友是账号绑定动作，服务层直接拦下
        // （UI 按钮在聚合态本就禁用，这里是漏网入口的红线兜底）。
        await expect(
            deleteFriend({
                currentUserId: 'usr_self',
                endpoint: 'https://api.example.test',
                userId: 'usr_target',
                friend: { id: 'usr_target', displayName: 'Target' }
            })
        ).rejects.toThrow();

        expect(commandMocks.unfriend).not.toHaveBeenCalled();
    });

    it('omits actingUserId when the focused account is the active one', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_self');

        await deleteFriend({
            currentUserId: 'usr_self',
            endpoint: 'https://api.example.test',
            userId: 'usr_target',
            friend: { id: 'usr_target', displayName: 'Target' }
        });

        expect(commandMocks.unfriend).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target'
        });
    });

    it('unfriends as the focused account without touching the main session mirror', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const result = await deleteFriend({
            currentUserId: 'usr_self',
            endpoint: 'https://api.example.test',
            userId: 'usr_target',
            friend: { id: 'usr_target', displayName: 'Target' }
        });

        expect(commandMocks.unfriend).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            actingUserId: 'usr_other'
        });
        // 副号的好友关系不进主会话快照，也不发主会话的好友日志信号。
        expect(result).toEqual({
            stale: false,
            userId: 'usr_target',
            localError: undefined
        });
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_target']
        });
        expect(friendLogMocks.signalChanged).not.toHaveBeenCalled();
    });

    it('rethrows a focused-account failure so the caller can show the backend message', async () => {
        seedTwoAccounts();
        useAccountScopeStore.getState().setFocusedUserId('usr_other');
        const error = new Error('该账号凭据已过期，请重新登录');
        commandMocks.unfriend.mockRejectedValue(error);

        await expect(
            deleteFriend({
                currentUserId: 'usr_self',
                endpoint: 'https://api.example.test',
                userId: 'usr_target'
            })
        ).rejects.toBe(error);
        expect(friendLogMocks.signalChanged).not.toHaveBeenCalled();
    });
});

describe('friendRelationshipService.deleteFriends', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useRuntimeStore.getState().resetRuntimeState();
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.example.test',
            currentUserSnapshot: {
                friends: ['usr_a', 'usr_b', 'usr_c'],
                onlineFriends: ['usr_a'],
                activeFriends: ['usr_b'],
                offlineFriends: ['usr_c']
            }
        });
    });

    it('invokes one typed batch and applies only remote-success mirror corrections', async () => {
        commandMocks.unfriendSelection.mockResolvedValue({
            ownerUserId: 'usr_self',
            total: 3,
            succeeded: 2,
            failed: 1,
            localFailed: 1,
            scopeChanged: false,
            items: [
                {
                    userId: 'usr_a',
                    state: 'applied',
                    message: ''
                },
                {
                    userId: 'usr_b',
                    state: 'remoteOkLocalFailed',
                    message: 'local write failed'
                },
                {
                    userId: 'usr_c',
                    state: 'failed',
                    message: 'remote denied'
                }
            ],
            lastError: 'remote denied'
        });

        const result = await deleteFriends({
            expectedEndpoint: 'https://api.example.test',
            expectedOwnerUserId: 'usr_self',
            friends: [
                { id: 'usr_a', displayName: 'Alpha' },
                { id: 'usr_b', displayName: 'Bravo' },
                { id: 'usr_c', displayName: 'Charlie' }
            ]
        });

        expect(commandMocks.unfriendSelection).toHaveBeenCalledWith({
            targets: [
                { userId: 'usr_a', displayName: 'Alpha' },
                { userId: 'usr_b', displayName: 'Bravo' },
                { userId: 'usr_c', displayName: 'Charlie' }
            ]
        });
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_c'],
            onlineFriends: [],
            activeFriends: [],
            offlineFriends: ['usr_c']
        });
        expect(friendLogMocks.signalChanged).toHaveBeenCalledTimes(1);
        expect(result.stale).toBe(false);
    });

    it('does not patch a newly authenticated account mirror', async () => {
        commandMocks.unfriendSelection.mockImplementation(async () => {
            useRuntimeStore.getState().setAuthBootstrap({
                currentUserId: 'usr_other',
                currentUserEndpoint: 'https://api.example.test',
                currentUserSnapshot: {
                    friends: ['usr_a']
                }
            });
            return {
                ownerUserId: 'usr_self',
                total: 1,
                succeeded: 1,
                failed: 0,
                localFailed: 0,
                scopeChanged: false,
                items: [
                    {
                        userId: 'usr_a',
                        state: 'applied',
                        message: ''
                    }
                ],
                lastError: null
            };
        });

        await deleteFriends({
            expectedEndpoint: 'https://api.example.test',
            expectedOwnerUserId: 'usr_self',
            friends: [{ id: 'usr_a' }]
        });

        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_a']
        });
        expect(friendLogMocks.signalChanged).not.toHaveBeenCalled();
    });

    it('treats a backend-reported scope change as stale without message matching', async () => {
        commandMocks.unfriendSelection.mockResolvedValue({
            ownerUserId: 'usr_self',
            total: 2,
            succeeded: 1,
            failed: 1,
            localFailed: 0,
            scopeChanged: true,
            items: [
                {
                    userId: 'usr_a',
                    state: 'applied',
                    message: ''
                },
                {
                    userId: 'usr_b',
                    state: 'notAttempted',
                    message: 'Reworded backend error text.'
                }
            ],
            lastError: 'Reworded backend error text.'
        });

        const result = await deleteFriends({
            expectedEndpoint: 'https://api.example.test',
            expectedOwnerUserId: 'usr_self',
            friends: [{ id: 'usr_a' }, { id: 'usr_b' }]
        });

        expect(result.stale).toBe(true);
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_a', 'usr_b', 'usr_c']
        });
        expect(friendLogMocks.signalChanged).not.toHaveBeenCalled();
    });

    it('does not patch the same account after its endpoint changes', async () => {
        commandMocks.unfriendSelection.mockImplementation(async () => {
            useRuntimeStore.getState().setAuthBootstrap({
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.other.test',
                currentUserSnapshot: {
                    friends: ['usr_a']
                }
            });
            return {
                ownerUserId: 'usr_self',
                total: 1,
                succeeded: 1,
                failed: 0,
                localFailed: 0,
                scopeChanged: false,
                items: [
                    {
                        userId: 'usr_a',
                        state: 'applied',
                        message: ''
                    }
                ],
                lastError: null
            };
        });

        const result = await deleteFriends({
            expectedEndpoint: 'https://api.example.test',
            expectedOwnerUserId: 'usr_self',
            friends: [{ id: 'usr_a' }]
        });

        expect(result.stale).toBe(true);
        expect(
            useRuntimeStore.getState().auth.currentUserSnapshot
        ).toMatchObject({
            friends: ['usr_a']
        });
        expect(friendLogMocks.signalChanged).not.toHaveBeenCalled();
    });
});
