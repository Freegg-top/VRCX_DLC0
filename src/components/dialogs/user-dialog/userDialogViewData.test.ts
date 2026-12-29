import { beforeEach, describe, expect, it } from 'vitest';

import { useShellStore } from '@/state/shellStore';
import { activePresence } from '@/test/presenceFixtures';

import type { UserDialogAvatarReleaseStatus } from './userDialogListOptions';
import {
    buildUserDialogListViewData,
    buildUserDialogGroupSummary,
    buildUserDialogProfileSummary,
    buildUserDialogTabs,
    formatUserDialogTabCount
} from './userDialogViewData';

describe('userDialogViewData', () => {
    beforeEach(() => {
        useShellStore.setState({
            dateCulture: 'en-gb',
            dateIsoFormat: true,
            dateHour12: false
        });
    });

    it('builds the tabs available for the viewed user', () => {
        const otherUserTabs = buildUserDialogTabs({
            isCurrentUser: false,
            currentUserHasSharedConnectionsOptOut: false
        });
        const currentUserTabs = buildUserDialogTabs({
            isCurrentUser: true,
            currentUserHasSharedConnectionsOptOut: false
        });

        expect(otherUserTabs.map((tab) => tab.value)).toEqual([
            'info',
            'bio-history',
            'instance-history',
            'feed',
            'mutual',
            'groups',
            'worlds',
            'favorite-worlds',
            'avatars',
            'activity',
            'json'
        ]);
        expect(currentUserTabs.map((tab) => tab.value)).toEqual([
            'info',
            'bio-history',
            'instance-history',
            'groups',
            'worlds',
            'avatars',
            'json'
        ]);
        // 详情页是隐藏页签：标签栏里不出现，只从信息页那一行进来。
        expect(
            [...otherUserTabs, ...currentUserTabs]
                .filter((tab) => tab.value === 'bio-history')
                .every((tab) => tab.hidden)
        ).toBe(true);
    });

    it('prepares visible list rows from remote data, search, and sort choices', () => {
        const viewData = buildUserDialogListViewData({
            loadedTabs: {},
            profile: {
                groups: [{ id: 'grp_profile', name: 'Profile Group' }],
                worlds: [
                    { id: 'wrld_tree', name: 'Treehouse' },
                    { id: 'wrld_club', name: 'Club' }
                ],
                favoriteWorlds: [
                    { id: 'wrld_profile_fav', name: 'Profile Favorite' }
                ],
                avatars: [{ id: 'avtr_profile', name: 'Profile Avatar' }],
                bioLinks: ['https://example.test/profile']
            },
            remoteData: {
                groups: [
                    { id: 'grp_beta', name: 'Beta Group', memberCount: 2 },
                    { id: 'grp_alpha', name: 'Alpha Group', memberCount: 3 }
                ],
                mutual: [
                    { id: 'usr_alice', displayName: 'Alice' },
                    { id: 'usr_bob', displayName: 'Bob' }
                ],
                favoriteWorlds: [
                    { id: 'wrld_remote_fav', name: 'Remote Favorite' },
                    { id: 'wrld_other', name: 'Other World' }
                ],
                avatars: [
                    { id: 'avtr_z', name: 'Zulu', releaseStatus: 'private' },
                    { id: 'avtr_a', name: 'Alpha', releaseStatus: 'public' },
                    { id: 'avtr_b', name: 'Beta', releaseStatus: 'public' }
                ]
            },
            remoteStatus: {
                groups: 'ready',
                mutual: 'ready',
                'favorite-worlds': 'ready',
                avatars: 'ready'
            },
            friendsById: {
                usr_alice: {
                    id: 'usr_alice',
                    displayName: 'Alice Cached',
                    $friendNumber: 2
                }
            },
            search: {
                mutual: 'alice',
                groups: 'beta',
                worlds: 'tree',
                favoriteWorlds: 'remote',
                avatars: ''
            },
            mutualSort: 'alphabetical',
            groupSort: 'inGame',
            isCurrentUser: false,
            inGameGroupOrder: ['grp_beta'],
            effectiveAvatarReleaseStatus: 'public',
            avatarSort: 'name',
            currentUserHasSharedConnectionsOptOut: false
        });

        expect(viewData.effectiveGroupSort).toBe('alphabetical');
        expect(viewData.sortedProfileGroups.map((group) => group.id)).toEqual([
            'grp_alpha',
            'grp_beta'
        ]);
        expect(viewData.filteredProfileGroups.map((group) => group.id)).toEqual(
            ['grp_beta']
        );
        expect(
            viewData.visibleMutualFriends.map((friend) => friend.displayName)
        ).toEqual(['Alice']);
        expect(viewData.filteredProfileWorlds.map((world) => world.id)).toEqual(
            ['wrld_tree']
        );
        expect(
            viewData.filteredFavoriteWorlds.map((world) => world.id)
        ).toEqual(['wrld_remote_fav']);
        expect(
            viewData.visibleProfileAvatars.map((avatar) => avatar.id)
        ).toEqual(['avtr_a', 'avtr_b']);
        expect(viewData.bioLinks).toEqual(['https://example.test/profile']);
        expect(viewData.groupSearchActive).toBe(true);
    });

    it('drops profile-embedded mutual friends when the acting identity is not the session account', () => {
        const base = {
            loadedTabs: {},
            remoteData: {},
            remoteStatus: {},
            friendsById: {},
            search: {
                mutual: '',
                groups: '',
                worlds: '',
                favoriteWorlds: '',
                avatars: ''
            },
            mutualSort: 'alphabetical' as const,
            groupSort: 'alphabetical' as const,
            isCurrentUser: false,
            inGameGroupOrder: [],
            effectiveAvatarReleaseStatus: 'all' as const,
            avatarSort: 'name' as const,
            currentUserHasSharedConnectionsOptOut: false
        };
        const profile = {
            mutualFriends: [{ id: 'usr_session_view_friend' }],
            $mutualFriends: [{ id: 'usr_session_view_friend' }]
        };

        const sessionView = buildUserDialogListViewData({
            ...base,
            profile
        });
        const actingView = buildUserDialogListViewData({
            ...base,
            profile,
            allowProfileMutualFallback: false
        });

        expect(sessionView.mutualFriends.map((friend) => friend.id)).toEqual([
            'usr_session_view_friend'
        ]);
        expect(actingView.mutualFriends).toEqual([]);
        // 详情未加载时 acting 路径不得混入会话账号的行，但页签本身仍要保留。
        expect(actingView.tabs.map((tab) => tab.value)).toContain('mutual');
    });

    it('keeps current-user avatar release filters predictable for all and private views', () => {
        const buildAvatarView = (
            effectiveAvatarReleaseStatus: UserDialogAvatarReleaseStatus
        ) =>
            buildUserDialogListViewData({
                loadedTabs: {},
                profile: {},
                remoteData: {
                    avatars: [
                        {
                            id: 'avtr_private',
                            name: 'Private Avatar',
                            releaseStatus: 'private'
                        },
                        {
                            id: 'avtr_public',
                            name: 'Public Avatar',
                            releaseStatus: 'public'
                        }
                    ]
                },
                remoteStatus: {
                    avatars: 'ready'
                },
                friendsById: {},
                search: {
                    mutual: '',
                    groups: '',
                    worlds: '',
                    favoriteWorlds: '',
                    avatars: ''
                },
                mutualSort: 'alphabetical',
                groupSort: 'inGame',
                isCurrentUser: true,
                inGameGroupOrder: [],
                effectiveAvatarReleaseStatus,
                avatarSort: 'name',
                currentUserHasSharedConnectionsOptOut: false
            });

        expect(
            buildAvatarView('all').visibleProfileAvatars.map(
                (avatar) => avatar.id
            )
        ).toEqual(['avtr_private', 'avtr_public']);
        expect(
            buildAvatarView('private').visibleProfileAvatars.map(
                (avatar) => avatar.id
            )
        ).toEqual(['avtr_private']);
    });

    it('summarizes profile stats, group sections, languages, and previous names for display', () => {
        const summary = buildUserDialogProfileSummary({
            profile: {
                id: 'usr_me',
                $presence: activePresence(),
                status: 'join me',
                previousDisplayNames: [{ displayName: 'Profile Name' }],
                tags: ['language_jpn'],
                $friendNumber: 42,
                mutualFriendCount: 4,
                last_activity: '2026-01-03T04:05:06',
                timeSpent: 2000,
                joinCount: 8
            },
            userStats: {
                timeSpent: 3000,
                lastSeen: '2026-01-02T03:04:05',
                joinCount: 9,
                previousDisplayNames: [
                    {
                        displayName: 'Old Name',
                        updated_at: '2026-01-02T03:04:05'
                    }
                ]
            },
            mutualFriends: [{ id: 'usr_one' }, { id: 'usr_two' }],
            isCurrentUser: true,
            vrchatConfigConstants: {
                GROUPS: {
                    MAX_OWNED: 3,
                    MAX_JOINED: 5,
                    MAX_JOINED_PLUS: 10
                }
            },
            currentUserSnapshot: {
                tags: ['system_supporter']
            }
        });

        expect(summary.previousDisplayNames).toEqual([
            { displayName: 'Old Name', updated_at: '2026-01-02T03:04:05' },
            { displayName: 'Profile Name', updated_at: '' }
        ]);
        expect(summary.previousDisplayNamesTitle).toBe(
            'Old Name - 2026-01-02 03:04:05\nProfile Name'
        );
        expect(summary.statusStateText).toBe('active / join me');
        expect(summary.userTimeSpent).toBe(3000);
        expect(summary.userJoinCount).toBe(9);
        expect(summary.lastSeen).toBe('2026-01-02T03:04:05');
        expect(summary.profileLanguages).toEqual([
            { key: 'jpn', value: '日本語' }
        ]);
        expect(summary.mutualFriendCount).toBe(4);
        expect(summary.friendNumber).toBe(42);
        expect(summary.presenceActivityAt).toBe('2026-01-03T04:05:06');
        expect(summary.relationshipHistory).toEqual([]);
    });

    it('computes offline duration from the offline transition, not last seen together', () => {
        const nowMs = Date.parse('2026-12-19T18:00:00Z');
        const summary = buildUserDialogProfileSummary({
            profile: {
                id: 'usr_target',
                $presence: { kind: 'offline' }
            },
            userStats: {
                lastSeen: '2026-12-07T12:00:00Z'
            },
            offlineSince: '2026-12-19T17:30:00Z',
            isCurrentUser: false,
            vrchatConfigConstants: {},
            currentUserSnapshot: null,
            nowMs
        });

        expect(summary.offlineDurationMs).toBe(30 * 60 * 1000);
        expect(summary.offlineSince).toBe('2026-12-19T17:30:00Z');
        expect(summary.lastSeen).toBe('2026-12-07T12:00:00Z');
    });

    it('keeps unknown and future offline starts empty and preserves online duration', () => {
        const nowMs = Date.parse('2026-12-19T18:00:00Z');
        const base = {
            userStats: { lastSeen: '2026-12-01T00:00:00Z' },
            isCurrentUser: false,
            vrchatConfigConstants: {},
            currentUserSnapshot: null,
            nowMs
        };
        expect(
            buildUserDialogProfileSummary({
                ...base,
                profile: { id: 'usr_target', $presence: { kind: 'offline' } },
                offlineSince: '2026-12-19T18:00:01Z'
            }).offlineDurationMs
        ).toBe(0);
        expect(
            buildUserDialogProfileSummary({
                ...base,
                profile: { id: 'usr_target', $presence: { kind: 'offline' } }
            }).offlineDurationMs
        ).toBe(0);

        const onlineSinceMs = Date.parse('2026-12-19T16:00:00Z');
        const online = buildUserDialogProfileSummary({
            ...base,
            profile: {
                id: 'usr_target',
                $presence: {
                    kind: 'online',
                    place: { location: {}, travelingTo: null },
                    platform: 'standalonewindows',
                    onlineSinceMs
                }
            },
            offlineSince: '2026-12-19T17:00:00Z'
        });
        expect(online.onlineDurationMs).toBe(2 * 60 * 60 * 1000);
        expect(online.offlineDurationMs).toBe(0);
    });

    it('splits own, mutual and remaining groups with their limits', () => {
        const groupSummary = buildUserDialogGroupSummary({
            profile: { id: 'usr_me' },
            sortedProfileGroups: [
                { id: 'grp_owned', name: 'Owned', ownerId: 'usr_me' },
                { id: 'grp_mutual', name: 'Mutual', mutualGroup: true },
                { id: 'grp_regular', name: 'Regular' }
            ],
            isCurrentUser: true,
            vrchatConfigConstants: {
                GROUPS: {
                    MAX_OWNED: 3,
                    MAX_JOINED: 5,
                    MAX_JOINED_PLUS: 10
                }
            },
            currentUserSnapshot: {
                tags: ['system_supporter']
            }
        });

        expect(
            groupSummary.userGroupSections.ownGroups.map((group) => group.id)
        ).toEqual(['grp_owned']);
        expect(groupSummary.userGroupSections.mutualGroups).toEqual([]);
        expect(
            groupSummary.userGroupSections.remainingGroups.map(
                (group) => group.id
            )
        ).toEqual(['grp_mutual', 'grp_regular']);
        expect(groupSummary.ownGroupCountText).toBe('1/3');
        expect(groupSummary.remainingGroupCountText).toBe('2/10');
    });

    it('keeps a known zero tab count and drops counts that could not be loaded', () => {
        expect(formatUserDialogTabCount('favorite-worlds', 0)).toEqual({
            text: '0',
            isZero: true
        });
        expect(formatUserDialogTabCount('groups', 73)).toEqual({
            text: '73',
            isZero: false
        });
        expect(formatUserDialogTabCount('avatars', undefined)).toBeNull();
        expect(formatUserDialogTabCount('groups', null)).toBeNull();
    });

    it('shows only plain group counts on another user profile', () => {
        const groupSummary = buildUserDialogGroupSummary({
            profile: { id: 'usr_other' },
            sortedProfileGroups: [
                { id: 'grp_owned', name: 'Owned', ownerId: 'usr_other' },
                { id: 'grp_regular', name: 'Regular' }
            ],
            isCurrentUser: false,
            vrchatConfigConstants: {
                GROUPS: {
                    MAX_OWNED: 5,
                    MAX_JOINED: 100,
                    MAX_JOINED_PLUS: 200
                }
            },
            currentUserSnapshot: null
        });

        expect(groupSummary.ownGroupCountText).toBe('1');
        expect(groupSummary.remainingGroupCountText).toBe('1');
    });

    it('merges current-user API history with locally observed names', () => {
        const summary = buildUserDialogProfileSummary({
            profile: {
                id: 'usr_me',
                displayName: 'Current Name'
            },
            userStats: {
                previousDisplayNames: [
                    {
                        displayName: 'API Recent Name',
                        updated_at: '2026-07-19T00:00:00.000Z'
                    }
                ]
            },
            isCurrentUser: true,
            vrchatConfigConstants: {},
            currentUserSnapshot: {
                pastDisplayNames: [
                    {
                        displayName: 'API Recent Name',
                        updated_at: '2026-07-20T15:02:17.251Z'
                    },
                    {
                        displayName: 'API Older Name',
                        updated_at: '2025-10-20T16:34:53.541Z'
                    },
                    {
                        displayName: 'Current Name',
                        updated_at: '2026-07-21T00:00:00.000Z'
                    }
                ]
            }
        });

        expect(summary.previousDisplayNames).toEqual([
            {
                displayName: 'API Recent Name',
                updated_at: '2026-07-20T15:02:17.251Z'
            },
            {
                displayName: 'API Older Name',
                updated_at: '2025-10-20T16:34:53.541Z'
            }
        ]);
    });
});

describe('userDialogViewData online start lower bound', () => {
    it('surfaces the lower-bound flag only while the profile is online', () => {
        const base = {
            userStats: {},
            isCurrentUser: false,
            vrchatConfigConstants: {},
            currentUserSnapshot: null,
            nowMs: Date.parse('2026-12-19T18:00:00Z')
        };
        const onlineSinceMs = Date.parse('2026-12-19T16:00:00Z');
        const onlinePresenceView = {
            kind: 'online',
            place: { location: {}, travelingTo: null },
            platform: 'standalonewindows',
            onlineSinceMs
        };

        const lowerBound = buildUserDialogProfileSummary({
            ...base,
            profile: {
                id: 'usr_target',
                $presence: {
                    ...onlinePresenceView,
                    onlineSinceLowerBound: true
                }
            }
        });
        const exact = buildUserDialogProfileSummary({
            ...base,
            profile: { id: 'usr_target', $presence: onlinePresenceView }
        });
        const offline = buildUserDialogProfileSummary({
            ...base,
            profile: { id: 'usr_target', $presence: { kind: 'offline' } }
        });

        expect(lowerBound.onlineSinceMs).toBe(onlineSinceMs);
        expect(lowerBound.onlineSinceLowerBound).toBe(true);
        expect(exact.onlineSinceLowerBound).toBe(false);
        expect(offline.onlineSinceLowerBound).toBe(false);
    });
});
