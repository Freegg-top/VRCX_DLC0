import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getUserIdFromDisplayName: vi.fn(),
    searchGameLogDatabase: vi.fn(),
    getUsers: vi.fn(),
    friendsById: {} as Record<string, unknown>,
    currentUserId: 'usr_self'
}));

vi.mock('@/repositories/gameLogRepository', () => ({
    default: {
        getUserIdFromDisplayName: mocks.getUserIdFromDisplayName,
        searchGameLogDatabase: mocks.searchGameLogDatabase
    }
}));

vi.mock('@/repositories/vrchatSearchRepository', () => ({
    default: {
        getUsers: mocks.getUsers
    }
}));

vi.mock('@/services/entityMediaService', () => ({
    userImage: (user: { iconUrl?: string } | null | undefined) =>
        user?.iconUrl || ''
}));

vi.mock('@/state/friendRosterStore', () => ({
    useFriendRosterStore: {
        getState: () => ({ friendsById: mocks.friendsById })
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => ({ auth: { currentUserId: mocks.currentUserId } })
    }
}));

import {
    classifyPlayerInput,
    extractUsrId,
    mergePlayerCandidates,
    resolveLocalCandidates,
    resolvePlayerInput,
    searchVrcCandidates,
    VrcSearchUnavailableError
} from './dlcxResolve';

const ALICE_ID = 'usr_11111111-1111-4111-8111-111111111111';
const BOB_ID = 'usr_22222222-2222-4222-8222-222222222222';

describe('classifyPlayerInput', () => {
    it('detects ids, links and names', () => {
        expect(classifyPlayerInput(ALICE_ID)).toEqual({
            type: 'usrId',
            value: ALICE_ID
        });
        expect(
            classifyPlayerInput(`https://vrchat.com/home/user/${ALICE_ID}`)
        ).toEqual({ type: 'urlWithUsr', value: ALICE_ID });
        expect(classifyPlayerInput('  Alice  ')).toEqual({
            type: 'name',
            value: 'Alice'
        });
    });

    it('accepts the v-next id shape for bare tokens', () => {
        expect(classifyPlayerInput('usr_short')).toEqual({
            type: 'usrId',
            value: 'usr_short'
        });
        expect(extractUsrId('nope usr_x nope')).toBe('');
    });
});

describe('mergePlayerCandidates', () => {
    it('dedupes by id, prefers exact names and keeps the best source', () => {
        const merged = mergePlayerCandidates(
            [
                {
                    usrId: BOB_ID,
                    displayName: 'Bob',
                    source: 'local',
                    lastSeen: '2026-01-01T00:00:00Z'
                },
                {
                    usrId: BOB_ID,
                    displayName: 'Bob',
                    source: 'friend',
                    avatar: 'https://example.test/bob.png'
                },
                {
                    usrId: ALICE_ID,
                    displayName: 'Alice',
                    source: 'vrc'
                }
            ],
            'Bob'
        );

        expect(merged.map((candidate) => candidate.usrId)).toEqual([
            BOB_ID,
            ALICE_ID
        ]);
        expect(merged[0]?.source).toBe('friend');
        expect(merged[0]?.avatar).toBe('https://example.test/bob.png');
        expect(merged[0]?.lastSeen).toBe('2026-01-01T00:00:00Z');
    });

    it('drops entries whose id is not a bare user id and honours the limit', () => {
        expect(
            mergePlayerCandidates(
                [{ usrId: 'not-an-id', displayName: 'X', source: 'local' }],
                'X'
            )
        ).toEqual([]);
        expect(
            mergePlayerCandidates(
                [
                    { usrId: ALICE_ID, displayName: 'Alice', source: 'local' },
                    { usrId: BOB_ID, displayName: 'Bob', source: 'local' }
                ],
                '',
                1
            )
        ).toHaveLength(1);
    });
});

describe('resolveLocalCandidates', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.friendsById = {};
        mocks.currentUserId = 'usr_self';
        mocks.getUserIdFromDisplayName.mockResolvedValue('');
        mocks.searchGameLogDatabase.mockResolvedValue([]);
    });

    it('combines exact, fuzzy and friend matches', async () => {
        mocks.getUserIdFromDisplayName.mockResolvedValue(ALICE_ID);
        mocks.searchGameLogDatabase.mockResolvedValue([
            {
                userId: BOB_ID,
                displayName: 'Bobby',
                created_at: '2026-02-02T00:00:00Z'
            },
            { userId: null, displayName: 'Ghost' }
        ]);
        mocks.friendsById = {
            [ALICE_ID]: { id: ALICE_ID, displayName: 'Alice', iconUrl: 'i' },
            [BOB_ID]: { id: BOB_ID, displayName: 'Unrelated' }
        };

        const candidates = await resolveLocalCandidates('Bob');

        expect(candidates.map((candidate) => candidate.usrId)).toContain(
            ALICE_ID
        );
        expect(
            candidates.find((candidate) => candidate.usrId === BOB_ID)?.source
        ).toBe('local');
        expect(mocks.searchGameLogDatabase).toHaveBeenCalledWith(
            'Bob',
            ['OnPlayerJoined', 'OnPlayerLeft'],
            [],
            5
        );
    });

    it('still returns friend candidates when the log queries fail', async () => {
        mocks.getUserIdFromDisplayName.mockRejectedValue(new Error('db'));
        mocks.searchGameLogDatabase.mockRejectedValue(new Error('db'));
        mocks.friendsById = {
            [ALICE_ID]: { id: ALICE_ID, displayName: 'Alice' }
        };

        const candidates = await resolveLocalCandidates('Ali');

        expect(candidates).toHaveLength(1);
        expect(candidates[0]?.source).toBe('friend');
    });
});

describe('searchVrcCandidates', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.currentUserId = 'usr_self';
        mocks.getUsers.mockResolvedValue({ json: [] });
    });

    it('throws when no VRChat session is active', async () => {
        mocks.currentUserId = '';
        await expect(searchVrcCandidates('Alice')).rejects.toBeInstanceOf(
            VrcSearchUnavailableError
        );
        expect(mocks.getUsers).not.toHaveBeenCalled();
    });

    it('maps search rows and wraps failures', async () => {
        mocks.getUsers.mockResolvedValue({
            json: [{ id: ALICE_ID, displayName: 'Alice', iconUrl: 'a' }]
        });

        const candidates = await searchVrcCandidates('Alice');
        expect(candidates).toEqual([
            {
                usrId: ALICE_ID,
                displayName: 'Alice',
                source: 'vrc',
                avatar: 'a',
                lastSeen: ''
            }
        ]);

        mocks.getUsers.mockRejectedValue(new Error('offline'));
        await expect(searchVrcCandidates('Alice')).rejects.toMatchObject({
            reason: 'error'
        });
    });
});

describe('resolvePlayerInput', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.friendsById = {};
        mocks.currentUserId = 'usr_self';
        mocks.getUserIdFromDisplayName.mockResolvedValue('');
        mocks.searchGameLogDatabase.mockResolvedValue([]);
        mocks.getUsers.mockResolvedValue({ json: [] });
    });

    it('resolves direct ids without touching the databases', async () => {
        const resolution = await resolvePlayerInput(ALICE_ID);

        expect(resolution.status).toBe('selected');
        expect(resolution.candidate?.usrId).toBe(ALICE_ID);
        expect(mocks.getUserIdFromDisplayName).not.toHaveBeenCalled();
        expect(mocks.getUsers).not.toHaveBeenCalled();
    });

    it('selects a single local match without calling VRChat search', async () => {
        const resolution = await resolvePlayerInput('Alice', {
            resolveLocal: async () => [
                { usrId: ALICE_ID, displayName: 'Alice', source: 'local' }
            ]
        });

        expect(resolution.status).toBe('selected');
        expect(mocks.getUsers).not.toHaveBeenCalled();
    });

    it('returns multiple candidates when several players match', async () => {
        const resolution = await resolvePlayerInput('Al', {
            resolveLocal: async () => [],
            searchVrc: async () => [
                { usrId: ALICE_ID, displayName: 'Alice', source: 'vrc' },
                { usrId: BOB_ID, displayName: 'Alan', source: 'vrc' }
            ]
        });

        expect(resolution.status).toBe('multiple');
        expect(resolution.candidates).toHaveLength(2);
    });

    it('reports notFound and keeps the VRChat failure reason', async () => {
        const resolution = await resolvePlayerInput('Nobody', {
            resolveLocal: async () => [],
            searchVrc: async () => {
                throw new VrcSearchUnavailableError('loggedOut');
            }
        });

        expect(resolution.status).toBe('notFound');
        expect(resolution.vrcUnavailable).toBe(true);
        expect(resolution.vrcReason).toBe('loggedOut');
    });

    it('returns empty for blank input', async () => {
        expect((await resolvePlayerInput('   ')).status).toBe('empty');
    });
});
