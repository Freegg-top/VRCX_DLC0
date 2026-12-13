import { describe, expect, it } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';

import type { MutualGraphSnapshotOutput } from '../../bindings';
import {
    buildMobileMutualFriendsCoverage,
    buildMobileMutualFriendsSnapshot,
    isMobileMutualGraphFetchActive,
    mobileMutualFriendCount,
    mobileMutualFriendMeta,
    mobileMutualFriendRows
} from './mutualFriendsModel';

const EMPTY_ID = 'usr_00000000-0000-0000-0000-000000000000';

function snapshot(
    overrides: Partial<MutualGraphSnapshotOutput> = {}
): MutualGraphSnapshotOutput {
    return {
        friendIds: [],
        links: [],
        meta: [],
        ...overrides
    };
}

describe('buildMobileMutualFriendsSnapshot', () => {
    it('空快照给出空模型', () => {
        const model = buildMobileMutualFriendsSnapshot(null);
        expect(model.friendIds).toEqual([]);
        expect(model.neighborsById.size).toBe(0);
        expect(model.metaById.size).toBe(0);
    });

    it('好友 id 去重、丢空', () => {
        const model = buildMobileMutualFriendsSnapshot(
            snapshot({ friendIds: ['usr_a', 'usr_a', '  ', 'usr_b'] })
        );
        expect(model.friendIds).toEqual(['usr_a', 'usr_b']);
    });

    it('边按无向合并：A 的共同好友里有 B 时，B 的列表里也有 A', () => {
        const model = buildMobileMutualFriendsSnapshot(
            snapshot({
                links: [{ friendId: 'usr_a', mutualId: 'usr_b' }]
            })
        );
        expect(model.neighborsById.get('usr_a')).toEqual(['usr_b']);
        expect(model.neighborsById.get('usr_b')).toEqual(['usr_a']);
    });

    it('两个方向的同一条边只算一次', () => {
        const model = buildMobileMutualFriendsSnapshot(
            snapshot({
                links: [
                    { friendId: 'usr_a', mutualId: 'usr_b' },
                    { friendId: 'usr_b', mutualId: 'usr_a' },
                    { friendId: 'usr_a', mutualId: 'usr_b' }
                ]
            })
        );
        expect(model.neighborsById.get('usr_a')).toEqual(['usr_b']);
        expect(model.neighborsById.get('usr_b')).toEqual(['usr_a']);
    });

    it('自环、空 id 与占位 id 一律丢弃', () => {
        const model = buildMobileMutualFriendsSnapshot(
            snapshot({
                links: [
                    { friendId: 'usr_a', mutualId: 'usr_a' },
                    { friendId: '', mutualId: 'usr_b' },
                    { friendId: 'usr_a', mutualId: '' },
                    { friendId: 'usr_a', mutualId: EMPTY_ID },
                    { friendId: 'usr_a', mutualId: 'usr_b' }
                ]
            })
        );
        expect(model.neighborsById.get('usr_a')).toEqual(['usr_b']);
        expect(model.neighborsById.get(EMPTY_ID)).toBeUndefined();
    });

    it('meta 归一：空时间 → null，totalCount 非数字 → null', () => {
        const model = buildMobileMutualFriendsSnapshot(
            snapshot({
                meta: [
                    {
                        friendId: 'usr_a',
                        lastFetchedAt: '',
                        optedOut: true,
                        totalCount: null
                    },
                    {
                        friendId: 'usr_b',
                        lastFetchedAt: '2026-12-10T00:00:00.000Z',
                        optedOut: false,
                        totalCount: 7
                    },
                    {
                        friendId: '  ',
                        lastFetchedAt: 'x',
                        optedOut: false,
                        totalCount: 1
                    }
                ]
            })
        );
        expect(model.metaById.get('usr_a')).toEqual({
            lastFetchedAt: null,
            optedOut: true,
            totalCount: null
        });
        expect(model.metaById.get('usr_b')).toEqual({
            lastFetchedAt: '2026-12-10T00:00:00.000Z',
            optedOut: false,
            totalCount: 7
        });
        expect(model.metaById.size).toBe(2);
    });
});

describe('mobileMutualFriendCount / Meta', () => {
    const model = buildMobileMutualFriendsSnapshot(
        snapshot({
            links: [
                { friendId: 'usr_a', mutualId: 'usr_b' },
                { friendId: 'usr_a', mutualId: 'usr_c' }
            ],
            meta: [
                {
                    friendId: 'usr_a',
                    lastFetchedAt: '2026-12-10T00:00:00.000Z',
                    optedOut: false,
                    totalCount: 9
                },
                {
                    friendId: 'usr_b',
                    lastFetchedAt: '2026-12-10T00:00:00.000Z',
                    optedOut: false,
                    totalCount: null
                }
            ]
        })
    );

    it('远端总数优先，缺失才数边', () => {
        expect(mobileMutualFriendCount(model, 'usr_a')).toBe(9);
        expect(mobileMutualFriendCount(model, 'usr_b')).toBe(1);
    });

    it('缓存里没有的人：0 / null', () => {
        expect(mobileMutualFriendCount(model, 'usr_zzz')).toBe(0);
        expect(mobileMutualFriendCount(model, '')).toBe(0);
        expect(mobileMutualFriendMeta(model, 'usr_zzz')).toBeNull();
    });
});

describe('mobileMutualFriendRows', () => {
    const model = buildMobileMutualFriendsSnapshot(
        snapshot({
            links: [
                { friendId: 'usr_a', mutualId: 'usr_c' },
                { friendId: 'usr_a', mutualId: 'usr_b' },
                { friendId: 'usr_a', mutualId: 'usr_unknown' }
            ]
        })
    );
    const friendsById = {
        usr_b: { id: 'usr_b', displayName: 'Beta', iconUrl: 'b.png' },
        usr_c: { id: 'usr_c', displayName: '', username: 'gamma' }
    } as unknown as FriendRosterById;

    it('名字来自当前视角名册，缺失回退 id，按展示名排序', () => {
        expect(mobileMutualFriendRows(model, 'usr_a', friendsById)).toEqual([
            { userId: 'usr_b', label: 'Beta', iconUrl: 'b.png' },
            { userId: 'usr_c', label: 'gamma', iconUrl: '' },
            { userId: 'usr_unknown', label: 'usr_unknown', iconUrl: '' }
        ]);
    });

    it('没有选中好友时是空列表', () => {
        expect(mobileMutualFriendRows(model, '', friendsById)).toEqual([]);
    });
});

describe('buildMobileMutualFriendsCoverage', () => {
    it('按名册逐个好友统计已抓 / 关闭展示 / 最近时间', () => {
        const model = buildMobileMutualFriendsSnapshot(
            snapshot({
                meta: [
                    {
                        friendId: 'usr_a',
                        lastFetchedAt: '2026-12-10T00:00:00.000Z',
                        optedOut: false,
                        totalCount: 1
                    },
                    {
                        friendId: 'usr_b',
                        lastFetchedAt: '2026-12-12T00:00:00.000Z',
                        optedOut: true,
                        totalCount: null
                    },
                    {
                        friendId: 'usr_c',
                        lastFetchedAt: '',
                        optedOut: false,
                        totalCount: null
                    }
                ]
            })
        );
        expect(
            buildMobileMutualFriendsCoverage(model, [
                'usr_a',
                'usr_b',
                'usr_c',
                'usr_never',
                '',
                EMPTY_ID
            ])
        ).toEqual({
            friendCount: 4,
            fetchedCount: 2,
            unavailableCount: 1,
            lastFetchedAt: '2026-12-12T00:00:00.000Z'
        });
    });
});

describe('isMobileMutualGraphFetchActive', () => {
    it('只有 running / cancelling 算在跑', () => {
        expect(isMobileMutualGraphFetchActive('running')).toBe(true);
        expect(isMobileMutualGraphFetchActive('cancelling')).toBe(true);
        expect(isMobileMutualGraphFetchActive('completed')).toBe(false);
        expect(isMobileMutualGraphFetchActive('cancelled')).toBe(false);
        expect(isMobileMutualGraphFetchActive('error')).toBe(false);
        expect(isMobileMutualGraphFetchActive('idle')).toBe(false);
        expect(isMobileMutualGraphFetchActive(null)).toBe(false);
    });
});
