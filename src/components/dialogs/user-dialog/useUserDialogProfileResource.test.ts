// @vitest-environment jsdom

import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PresenceView } from '@/domain/friends/presence';
import type { FriendRecord, FriendRosterById } from '@/domain/friends/types';
import type { AccountRecord } from '@/shared/accounts/identity';
import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import { useSecondaryFriendRosterStore } from '@/state/secondaryFriendRosterStore';
import { offlinePresence, onlinePresence } from '@/test/presenceFixtures';

const mocks = vi.hoisted(() => ({
    getFriendStatus: vi.fn(),
    getUserAppearanceProfile: vi.fn(),
    getUserProfile: vi.fn()
}));

vi.mock('@/repositories/userProfileRepository', async (importOriginal) => {
    const actual =
        await importOriginal<
            typeof import('@/repositories/userProfileRepository')
        >();
    return {
        ...actual,
        default: {
            ...actual.default,
            getFriendStatus: mocks.getFriendStatus,
            getUserAppearanceProfile: mocks.getUserAppearanceProfile,
            getUserProfile: mocks.getUserProfile
        }
    };
});

import {
    mergeLocalSnapshotIntoProfile,
    mergeUserDialogLocalSnapshot,
    useUserDialogProfileResource
} from './useUserDialogProfileResource';

describe('useUserDialogProfileResource', () => {
    beforeEach(() => {
        mocks.getFriendStatus.mockReset();
        mocks.getFriendStatus.mockResolvedValue({
            incomingRequest: false,
            isFriend: false,
            outgoingRequest: false
        });
        mocks.getUserAppearanceProfile.mockReset();
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target'
        });
        mocks.getUserProfile.mockReset();
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target'
        });
    });

    it('bypasses the user query cache whenever the current user dialog loads', async () => {
        renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                currentUserSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                isTargetCurrentUser: true,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(mocks.getFriendStatus).not.toHaveBeenCalled();
            expect(mocks.getUserAppearanceProfile).toHaveBeenCalledWith({
                userId: 'usr_target',
                asSelf: true
            });
            expect(mocks.getUserProfile).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_target',
                    force: true,
                    dialog: true
                })
            );
        });
    });

    it('keeps the initial user query cached for other user dialogs', async () => {
        renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(mocks.getFriendStatus).toHaveBeenCalledWith({
                userId: 'usr_target'
            });
            expect(mocks.getUserAppearanceProfile).toHaveBeenCalledWith({
                userId: 'usr_target',
                asSelf: false
            });
            expect(mocks.getUserProfile).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: 'usr_target',
                    force: false,
                    dialog: true
                })
            );
        });
    });

    it('hydrates an outgoing friend request for the action menu', async () => {
        mocks.getFriendStatus.mockResolvedValue({
            incomingRequest: false,
            isFriend: false,
            outgoingRequest: true
        });

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.profile).toEqual(
                expect.objectContaining({
                    incomingRequest: false,
                    isFriend: false,
                    outgoingRequest: true
                })
            );
        });
    });

    it('keeps the friend number after the remote profile finishes loading', async () => {
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target',
            $friendNumber: 0
        });

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isFriend: true,
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target',
                    friendNumber: 42,
                    $friendNumber: 42
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.profile).toEqual(
                expect.objectContaining({
                    friendNumber: 42,
                    $friendNumber: 42
                })
            );
        });
    });

    it('merges appearance fields without overwriting ordinary user state', async () => {
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Ordinary user',
            status: 'active',
            location: 'wrld_live:instance',
            iconFrame: 'invt_old'
        });
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Profile endpoint name',
            status: 'offline',
            location: 'offline',
            iconFrame: '',
            profileEffect: 'invt_profile'
        });

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.profile).toEqual(
                expect.objectContaining({
                    displayName: 'Ordinary user',
                    status: 'active',
                    location: 'wrld_live:instance',
                    iconFrame: '',
                    profileEffect: 'invt_profile'
                })
            );
        });
    });

    it('merges the public profile background into the dialog profile', async () => {
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Ordinary user',
            status: 'active'
        });
        // 背景字段只在 `profile/{id}` 里，`users/{id}` 的返回体没有。
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target',
            backgroundType: 'gradient',
            backgroundGradientTop: '5D3F86',
            backgroundGradientBottom: '21385B'
        });

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.profile?.backgroundType).toBe('gradient');
        });
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                displayName: 'Ordinary user',
                status: 'active',
                backgroundType: 'gradient',
                backgroundGradientTop: '5D3F86',
                backgroundGradientBottom: '21385B'
            })
        );
    });

    it('applies a background that resolves before the remote profile', async () => {
        // 没有本地快照：档案先到时还没有可合并的目标记录，远端档案到了必须补上。
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target',
            backgroundType: 'texture',
            backgroundTextureId: 'grid'
        });
        let resolveUserProfile: ((value: unknown) => void) | undefined;
        mocks.getUserProfile.mockReturnValue(
            new Promise((resolve) => {
                resolveUserProfile = resolve;
            })
        );

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: null,
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(mocks.getUserAppearanceProfile).toHaveBeenCalled();
        });
        resolveUserProfile?.({
            id: 'usr_target',
            displayName: 'Remote Target'
        });

        await waitFor(() => {
            expect(result.current.profile?.backgroundType).toBe('texture');
        });
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                displayName: 'Remote Target',
                backgroundType: 'texture',
                backgroundTextureId: 'grid'
            })
        );
    });

    it('keeps the ordinary user ready when the appearance request fails', async () => {
        mocks.getUserAppearanceProfile.mockRejectedValue(
            new Error('appearance unavailable')
        );

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.profile?.displayName).toBe('Target');
        });
    });

    it('does not block the ordinary user while appearance is still loading', async () => {
        mocks.getUserAppearanceProfile.mockReturnValue(new Promise(() => {}));

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isTargetCurrentUser: false,
                localSnapshot: {
                    id: 'usr_target',
                    displayName: 'Target'
                },
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.profile?.displayName).toBe('Target');
        });
    });

    it('keeps the current background until an appearance response changes it', async () => {
        let resolveAppearance:
            | ((value: {
                  id: string;
                  backgroundType: string;
                  backgroundTextureId: string;
              }) => void)
            | undefined;
        mocks.getUserAppearanceProfile.mockReturnValue(
            new Promise((resolve) => {
                resolveAppearance = resolve;
            })
        );
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Remote Target',
            state: 'online',
            location: 'wrld_remote:instance'
        });
        const initialSnapshot: Record<string, unknown> = {
            id: 'usr_target',
            displayName: 'Target',
            state: 'online',
            location: 'wrld_local:instance',
            backgroundType: 'texture',
            backgroundTextureId: 'grid'
        };

        const { result, rerender } = renderHook(
            ({ snapshot }: { snapshot: Record<string, unknown> }) =>
                useUserDialogProfileResource({
                    currentEndpoint: 'https://api.vrchat.cloud/api/1',
                    currentUserSnapshot: snapshot,
                    isTargetCurrentUser: true,
                    localSnapshot: snapshot,
                    normalizedUserId: 'usr_target',
                    updateEntityDialogMetadata: vi.fn()
                }),
            {
                initialProps: {
                    snapshot: initialSnapshot
                }
            }
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
            expect(result.current.profile?.displayName).toBe('Remote Target');
        });
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                backgroundType: 'texture',
                backgroundTextureId: 'grid'
            })
        );

        rerender({
            snapshot: {
                id: 'usr_target',
                displayName: 'Target',
                state: 'online',
                location: 'wrld_next:instance'
            }
        });

        await waitFor(() => {
            expect(result.current.profile?.location).toBe('wrld_next:instance');
        });
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                backgroundType: 'texture',
                backgroundTextureId: 'grid'
            })
        );

        resolveAppearance?.({
            id: 'usr_target',
            backgroundType: 'default',
            backgroundTextureId: ''
        });
        await waitFor(() => {
            expect(result.current.profile).toEqual(
                expect.objectContaining({
                    backgroundType: 'default',
                    backgroundTextureId: ''
                })
            );
        });
    });
});

describe('mergeLocalSnapshotIntoProfile', () => {
    it('refreshes presence fields without erasing full profile fields', () => {
        const profile = {
            id: 'usr_target',
            displayName: 'Target',
            bio: 'Full profile bio',
            bioLinks: ['https://example.test'],
            date_joined: '2024-05-19',
            status: 'active',
            location: 'private'
        };
        const localSnapshot = {
            id: 'usr_target',
            displayName: 'Target',
            status: 'join me',
            location: 'wrld_live:12345',
            bio: '',
            date_joined: ''
        };

        expect(mergeLocalSnapshotIntoProfile(localSnapshot, profile)).toEqual({
            ...profile,
            status: 'join me',
            location: 'wrld_live:12345'
        });
    });

    it('does not clear profile presence with normalized empty snapshot defaults', () => {
        const profile = {
            id: 'usr_target',
            displayName: 'Target',
            bio: 'Full profile bio',
            status: 'active',
            location: 'wrld_profile:12345'
        };
        const localSnapshot = {
            id: 'usr_target',
            displayName: 'Target',
            status: '',
            location: ''
        };

        expect(mergeLocalSnapshotIntoProfile(localSnapshot, profile)).toEqual(
            profile
        );
    });

    it('keeps seed profile details when a friend snapshot provides fresher presence', () => {
        const seedData = {
            id: 'usr_target',
            displayName: 'Target',
            bio: 'Full profile bio',
            bioLinks: ['https://example.test'],
            date_joined: '2024-05-19',
            status: 'active',
            location: 'private'
        };
        const friendSnapshot = {
            id: 'usr_target',
            displayName: 'Target',
            status: 'join me',
            location: 'wrld_live:12345',
            bio: '',
            date_joined: ''
        };

        expect(
            mergeUserDialogLocalSnapshot({
                friendSnapshot,
                seedData,
                knownTargetUser: null
            })
        ).toEqual({
            ...seedData,
            status: 'join me',
            location: 'wrld_live:12345'
        });
    });

    it('fills an id-only seed from the known target without changing target identity', () => {
        const seedData = {
            id: 'usr_target',
            displayName: 'usr_target',
            location: 'private'
        };
        const knownTargetUser = {
            id: 'usr_target',
            displayName: 'Known Target',
            bio: 'Known profile bio',
            location: 'wrld_known:12345'
        };

        expect(
            mergeUserDialogLocalSnapshot({ seedData, knownTargetUser })
        ).toEqual({
            ...knownTargetUser,
            location: 'private'
        });
    });

    it('does not merge known data from a different target into the seed', () => {
        const seedData = {
            id: 'usr_seed',
            displayName: 'Seed'
        };
        const knownTargetUser = {
            id: 'usr_other',
            displayName: 'Other',
            bio: 'Other profile bio'
        };

        expect(
            mergeUserDialogLocalSnapshot({ seedData, knownTargetUser })
        ).toBe(seedData);
    });
});

describe('secondary account friend profile', () => {
    // 副账号好友的种子：合并名册合成的行（带 $secondaryRosterRow 标记）。
    const secondarySeed = {
        id: 'usr_target',
        displayName: 'Target',
        $secondaryRosterRow: true,
        status: 'join me',
        statusDescription: '落库签名',
        iconFrame: 'invt_frame',
        nameplateEffect: 'invt_plate',
        profileEffect: 'invt_effect',
        bannerUrl: 'https://example.test/banner.png',
        badges: [{ id: 'bdg_1' }],
        $presence: { kind: 'offline' }
    };

    beforeEach(() => {
        mocks.getFriendStatus.mockReset();
        mocks.getFriendStatus.mockResolvedValue({
            incomingRequest: false,
            isFriend: false,
            outgoingRequest: false
        });
        mocks.getUserAppearanceProfile.mockReset();
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target'
        });
        mocks.getUserProfile.mockReset();
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target'
        });
    });

    it('shows the row profile immediately as the initial value', () => {
        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isFriend: false,
                isTargetCurrentUser: false,
                localSnapshot: secondarySeed,
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        // 远端还没回来：签名 / 装扮 / 横幅 / 徽章先用副账号行里的值渲染。
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                statusDescription: '落库签名',
                iconFrame: 'invt_frame',
                nameplateEffect: 'invt_plate',
                profileEffect: 'invt_effect',
                bannerUrl: 'https://example.test/banner.png',
                badges: [{ id: 'bdg_1' }]
            })
        );
    });

    it('lets the fetched profile own the signature while keeping row decorations', async () => {
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target',
            status: 'active',
            statusDescription: '远端签名'
        });

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isFriend: false,
                isTargetCurrentUser: false,
                localSnapshot: secondarySeed,
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        // 落库快照可能比远端旧：签名 / 状态以按需拉到的远端为准。
        expect(result.current.profile?.statusDescription).toBe('远端签名');
        expect(result.current.profile?.status).toBe('active');
        // 远端没带的装扮字段仍由行里的值兜底。
        expect(result.current.profile?.iconFrame).toBe('invt_frame');
        expect(result.current.profile?.bannerUrl).toBe(
            'https://example.test/banner.png'
        );
        // 在场仍跟列表行一致（合流视图显示的那一份）。
        expect(result.current.profile?.$presence).toEqual({ kind: 'offline' });
    });

    it('keeps the row profile when the fetch fails', async () => {
        mocks.getUserProfile.mockRejectedValue(new Error('offline'));

        const { result } = renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                isFriend: false,
                isTargetCurrentUser: false,
                localSnapshot: secondarySeed,
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        expect(result.current.detail).toBe('offline');
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                statusDescription: '落库签名',
                iconFrame: 'invt_frame'
            })
        );
    });
});

describe('merged roster friend presence', () => {
    const ONLINE_SINCE_MS = 1_700_000_000_000;

    function accountRecord(userId: string): AccountRecord {
        return {
            userId,
            displayName: userId,
            username: userId,
            avatarUrl: null,
            session: 'offline',
            friendCount: 1,
            feedCount: 1,
            unreadNotificationCount: 0
        };
    }

    function seedRegistry(userIds: string[]) {
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: userIds.map(accountRecord),
            identities: [],
            order: userIds
        });
    }

    /** 主账号（活跃名册）里的目标好友行。 */
    function mainFriendRow(
        presence: PresenceView,
        status = 'join me'
    ): FriendRecord {
        return {
            id: 'usr_target',
            displayName: 'Target',
            username: 'target',
            tags: [],
            developerType: '',
            last_platform: 'standalonewindows',
            status,
            $presence: presence,
            $trustLevel: '',
            $friendNumber: 1,
            $trustClass: '',
            $trustSortNum: 0,
            $isModerator: false,
            $isTroll: false,
            $isProbableTroll: false,
            $platform: 'standalonewindows'
        };
    }

    function seedActiveRoster(friendsById: FriendRosterById) {
        const ids = Object.keys(friendsById);
        useFriendRosterStore.setState({
            currentUserId: 'usr_self',
            loadStatus: 'ready',
            friendsById,
            onlineIds: ids,
            activeIds: [],
            offlineIds: [],
            orderedFriendIds: ids
        });
    }

    function resetStores() {
        useFriendRosterStore.getState().resetRoster();
        useAccountRegistryStore.getState().resetAccountRegistry();
        useAccountScopeStore.getState().restoreMergedView();
        useSecondaryFriendRosterStore.getState().resetSecondaryRosters();
        useAccountRealtimeStore.getState().resetAccountRealtime();
        useMultiAccountStore.getState().resetMultiAccountSettings();
    }

    function renderTargetDialog(
        overrides: {
            currentUserSnapshot?: Record<string, unknown> | null;
            isFriend?: boolean;
            isTargetCurrentUser?: boolean;
            localSnapshot?: unknown;
        } = {}
    ) {
        const {
            currentUserSnapshot = null,
            isFriend = false,
            isTargetCurrentUser = false,
            localSnapshot = { id: 'usr_target', displayName: 'Target' }
        } = overrides;
        return renderHook(() =>
            useUserDialogProfileResource({
                currentEndpoint: 'https://api.vrchat.cloud/api/1',
                currentUserSnapshot,
                isFriend,
                isTargetCurrentUser,
                localSnapshot,
                normalizedUserId: 'usr_target',
                updateEntityDialogMetadata: vi.fn()
            })
        );
    }

    function presenceOf(profile: unknown): PresenceView | undefined {
        return (profile as { $presence?: PresenceView } | null)?.$presence;
    }

    beforeEach(() => {
        resetStores();
        mocks.getFriendStatus.mockReset();
        mocks.getFriendStatus.mockResolvedValue({
            incomingRequest: false,
            isFriend: false,
            outgoingRequest: false
        });
        mocks.getUserAppearanceProfile.mockReset();
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target'
        });
        mocks.getUserProfile.mockReset();
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target'
        });
    });

    afterEach(() => {
        cleanup();
        resetStores();
    });

    it('gives a friend only a secondary account owns the merged row presence and online start', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        // 副账号通道的实时补丁：主账号名册里根本没有这一行。
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_target',
                    record: { displayName: 'Target' },
                    presence: {
                        rev: 1,
                        view: onlinePresence(
                            'wrld_other:12345',
                            'standalonewindows',
                            ONLINE_SINCE_MS
                        )
                    }
                }
            ],
            1
        );

        const { result } = renderTargetDialog();

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        const presence = presenceOf(result.current.profile);
        expect(presence?.kind).toBe('online');
        expect(
            presence?.kind === 'online' ? presence.onlineSinceMs : null
        ).toBe(ONLINE_SINCE_MS);
        expect(
            presence?.kind === 'online' ? presence.place.location.worldId : null
        ).toBe('wrld_other');
    });

    it('takes the merged row for a friend both accounts own', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        // 主账号这一行已经离线；副账号这一行在线且带本次上线起点。
        seedActiveRoster({
            usr_target: mainFriendRow(offlinePresence, 'join me')
        });
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_target',
                        displayName: 'Target',
                        state: 'online',
                        location: 'wrld_other:12345',
                        onlineSinceMs: ONLINE_SINCE_MS
                    }
                ]
            }
        ]);

        const { result } = renderTargetDialog({ isFriend: true });

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        const presence = presenceOf(result.current.profile);
        // 合流名册按在场档位决胜：在线的那一行（连同起点）透到资料卡。
        expect(presence?.kind).toBe('online');
        expect(
            presence?.kind === 'online' ? presence.onlineSinceMs : null
        ).toBe(ONLINE_SINCE_MS);
    });

    it('keeps the active roster row for a main-account friend', async () => {
        seedRegistry(['usr_self']);
        const row = mainFriendRow(
            onlinePresence('wrld_main:12345', 'standalonewindows', 42),
            'join me'
        );
        seedActiveRoster({ usr_target: row });
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target',
            status: 'active'
        });

        const { result } = renderTargetDialog({ isFriend: true });

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        // 主账号好友与今天一致：在场与状态都来自实时名册。
        expect(presenceOf(result.current.profile)).toEqual(row.$presence);
        expect(result.current.profile?.status).toBe('join me');
    });

    it('keeps the profile background under the roster presence overlay', async () => {
        seedRegistry(['usr_self']);
        const row = mainFriendRow(
            onlinePresence('wrld_main:12345', 'standalonewindows', 42),
            'join me'
        );
        seedActiveRoster({ usr_target: row });
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target',
            status: 'active'
        });
        mocks.getUserAppearanceProfile.mockResolvedValue({
            id: 'usr_target',
            backgroundType: 'texture',
            backgroundTextureId: 'moonlight'
        });

        const { result } = renderTargetDialog({ isFriend: true });

        await waitFor(() => {
            expect(result.current.profile?.backgroundType).toBe('texture');
        });
        // 名册行在场盖在档案上（$presence / status），背景字段不能被它冲掉。
        expect(presenceOf(result.current.profile)).toEqual(row.$presence);
        expect(result.current.profile?.status).toBe('join me');
        expect(result.current.profile).toEqual(
            expect.objectContaining({
                backgroundType: 'texture',
                backgroundTextureId: 'moonlight'
            })
        );
    });

    it('does not let a merged roster row override the current user presence', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().applyPatches(
            'usr_other',
            [
                {
                    userId: 'usr_target',
                    record: { displayName: 'Target' },
                    presence: {
                        rev: 1,
                        view: onlinePresence(
                            'wrld_other:12345',
                            'standalonewindows',
                            ONLINE_SINCE_MS
                        )
                    }
                }
            ],
            1
        );

        const { result } = renderTargetDialog({
            currentUserSnapshot: {
                id: 'usr_target',
                displayName: 'Target',
                $presence: offlinePresence
            },
            isTargetCurrentUser: true
        });

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        // 自账号走它自己的 current-user presence：名册行不盖它。
        expect(presenceOf(result.current.profile)).toEqual(offlinePresence);
    });

    it('leaves presence unknown for someone who is in no roster', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);

        const { result } = renderTargetDialog();

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        // 合并名册与主名册都没有这一行：保持未知，不硬造在场。
        expect(presenceOf(result.current.profile)).toBeUndefined();
    });

    it('lets the fetched profile own the status of a secondary row', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_target',
                        displayName: 'Target',
                        state: 'online',
                        location: 'wrld_other:12345',
                        status: 'join me'
                    }
                ]
            }
        ]);
        mocks.getUserProfile.mockResolvedValue({
            id: 'usr_target',
            displayName: 'Target',
            status: 'active'
        });

        const { result } = renderTargetDialog();

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        // 副账号行的在场盖上去（与列表一致），状态仍以按需拉到的远端为准。
        expect(presenceOf(result.current.profile)?.kind).toBe('online');
        expect(result.current.profile?.status).toBe('active');
    });

    it('keeps the active roster row while another account is focused', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        const row = mainFriendRow(
            onlinePresence('wrld_main:12345', 'standalonewindows', 42),
            'join me'
        );
        seedActiveRoster({ usr_target: row });
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [{ userId: 'usr_b', displayName: 'B' }]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderTargetDialog({ isFriend: true });

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        // 聚焦副账号时合并名册只有它自己的行：主账号好友不能因此丢在场。
        expect(presenceOf(result.current.profile)).toEqual(row.$presence);
        expect(result.current.profile?.status).toBe('join me');
    });

    it('takes the focused account row when it owns the friend', async () => {
        seedRegistry(['usr_self', 'usr_other']);
        seedActiveRoster({
            usr_target: mainFriendRow(offlinePresence, 'join me')
        });
        useSecondaryFriendRosterStore.getState().hydrateRosters([
            {
                ownerUserId: 'usr_other',
                friends: [
                    {
                        userId: 'usr_target',
                        displayName: 'Target',
                        state: 'online',
                        location: 'wrld_other:12345',
                        onlineSinceMs: ONLINE_SINCE_MS
                    }
                ]
            }
        ]);
        useAccountScopeStore.getState().setFocusedUserId('usr_other');

        const { result } = renderTargetDialog({ isFriend: true });

        await waitFor(() => {
            expect(result.current.loadStatus).toBe('ready');
        });
        const presence = presenceOf(result.current.profile);
        // 聚焦视角跟侧栏一致：显示的是该账号名册里那一行。
        expect(presence?.kind).toBe('online');
        expect(
            presence?.kind === 'online' ? presence.onlineSinceMs : null
        ).toBe(ONLINE_SINCE_MS);
    });
});
