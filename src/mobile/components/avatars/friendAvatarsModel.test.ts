import { describe, expect, it } from 'vitest';

import type { FriendAvatarUsageRow } from '../../bindings';
import type { MobileAvatarRecord } from './avatarRecord';
import {
    buildMobileFriendAvatarOptions,
    buildMobileFriendAvatarRows,
    countMobileFriendAvatarVisibility,
    filterMobileFriendAvatarRows,
    mobileFriendAvatarRowKey,
    normalizeMobileFriendAvatarFilter,
    resolveMobileFriendCurrentAvatarFileId,
    searchMobileFriendAvatarRows,
    searchMobileFriendPublicRows
} from './friendAvatarsModel';

function usageRow(
    overrides: Partial<FriendAvatarUsageRow> = {}
): FriendAvatarUsageRow {
    return {
        userId: 'usr_friend',
        displayName: 'Alpha',
        ownerId: 'usr_owner',
        avatarName: 'Avatar A',
        thumbnailUrl: 'https://api.test/image/file_aaa-1/4/256',
        imageUrl: '',
        firstSeenAt: '2026-12-01T00:00:00.000Z',
        lastSeenAt: '2026-12-05T00:00:00.000Z',
        useCount: 1,
        ...overrides
    };
}

function publicRecord(
    overrides: Partial<MobileAvatarRecord> = {}
): MobileAvatarRecord {
    return {
        id: 'avtr_a',
        name: 'Alpha',
        description: '',
        authorId: 'usr_friend',
        authorName: 'Alpha',
        releaseStatus: 'public',
        thumbnailImageUrl: '',
        imageUrl: '',
        version: 1,
        updatedAt: '2026-12-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
        unityPackages: [],
        tags: [],
        timeSpent: 0,
        ...overrides
    };
}

describe('friendAvatarsModel', () => {
    it('聚合行键：userId + ownerId + avatarName', () => {
        expect(mobileFriendAvatarRowKey('usr_a', 'usr_b', 'Name')).toBe(
            'usr_a\nusr_b\nName'
        );
    });

    it('当前置顶 → 未删除按最近使用倒序 → 已删除垫底', () => {
        const rows = buildMobileFriendAvatarRows(
            [
                usageRow({
                    avatarName: 'Old',
                    thumbnailUrl: 'https://api.test/image/file_old-1/4/256',
                    lastSeenAt: '2026-12-01T00:00:00.000Z'
                }),
                usageRow({
                    avatarName: 'Current',
                    thumbnailUrl: 'https://api.test/image/file_cur-1/4/256',
                    lastSeenAt: '2026-11-01T00:00:00.000Z'
                }),
                usageRow({
                    avatarName: 'Deleted',
                    thumbnailUrl: 'https://api.test/image/file_del-1/4/256',
                    lastSeenAt: '2026-12-09T00:00:00.000Z'
                }),
                usageRow({
                    avatarName: 'Newest',
                    thumbnailUrl: 'https://api.test/image/file_new-1/4/256',
                    lastSeenAt: '2026-12-08T00:00:00.000Z'
                })
            ],
            'file_cur-1',
            new Set(['file_del-1'])
        );

        expect(rows.map((row) => row.avatarName)).toEqual([
            'Current',
            'Newest',
            'Old',
            'Deleted'
        ]);
        expect(rows[0]?.isCurrent).toBe(true);
        expect(rows[3]?.isDeleted).toBe(true);
        expect(rows[3]?.deletedProbeKey).toBe('file_del-1');
    });

    it('分类：穿着别人的模型必然公开，自己的模型按私模处理', () => {
        const rows = buildMobileFriendAvatarRows(
            [
                usageRow({ ownerId: 'usr_other', avatarName: 'Worn' }),
                usageRow({ ownerId: 'usr_friend', avatarName: 'Own' })
            ],
            '',
            new Set()
        );
        expect(rows.find((row) => row.avatarName === 'Worn')?.visibility).toBe(
            'public'
        );
        expect(rows.find((row) => row.avatarName === 'Own')?.visibility).toBe(
            'private'
        );
    });

    it('封面 fileId 取缩略图优先，缺失时用原图', () => {
        const rows = buildMobileFriendAvatarRows(
            [
                usageRow({
                    thumbnailUrl: '',
                    imageUrl: 'https://api.test/image/file_img-9/4/1024'
                })
            ],
            '',
            new Set()
        );
        expect(rows[0]?.fileId).toBe('file_img-9');
    });

    it('筛选 / 搜索 / 计数', () => {
        const rows = buildMobileFriendAvatarRows(
            [
                usageRow({
                    ownerId: 'usr_other',
                    avatarName: 'Public One',
                    displayName: 'Alpha'
                }),
                usageRow({
                    ownerId: 'usr_friend',
                    avatarName: 'Private One',
                    displayName: 'Alpha'
                })
            ],
            '',
            new Set()
        );

        expect(filterMobileFriendAvatarRows(rows, 'all')).toHaveLength(2);
        expect(
            filterMobileFriendAvatarRows(rows, 'public').map(
                (row) => row.avatarName
            )
        ).toEqual(['Public One']);
        expect(
            searchMobileFriendAvatarRows(rows, 'private').map(
                (row) => row.avatarName
            )
        ).toEqual(['Private One']);
        expect(searchMobileFriendAvatarRows(rows, 'ALPHA')).toHaveLength(2);
        expect(searchMobileFriendAvatarRows(rows, '   ')).toHaveLength(2);
        expect(countMobileFriendAvatarVisibility(rows)).toEqual({
            publicCount: 1,
            privateCount: 1,
            deletedCount: 0
        });
        expect(normalizeMobileFriendAvatarFilter('public')).toBe('public');
        expect(normalizeMobileFriendAvatarFilter('nope')).toBe('all');
    });

    it('公开模型行的搜索：名称 / 作者 / 描述', () => {
        const rows = [
            publicRecord({ id: 'avtr_a', name: 'Alpha', authorName: 'Ann' }),
            publicRecord({
                id: 'avtr_b',
                name: 'Beta',
                authorName: 'Bob',
                description: 'a quest avatar'
            })
        ];
        expect(
            searchMobileFriendPublicRows(rows, 'bob').map((row) => row.id)
        ).toEqual(['avtr_b']);
        expect(
            searchMobileFriendPublicRows(rows, 'QUEST').map((row) => row.id)
        ).toEqual(['avtr_b']);
        expect(searchMobileFriendPublicRows(rows, '')).toHaveLength(2);
    });

    it('好友当前模型封面 fileId：名册行优先，兜底 userFacts', () => {
        expect(
            resolveMobileFriendCurrentAvatarFileId(
                {
                    currentAvatarImageUrl:
                        'https://api.test/image/file_roster-1/4/1024'
                },
                {
                    currentAvatarImageUrl:
                        'https://api.test/image/file_fact-1/4/1024'
                }
            )
        ).toBe('file_roster-1');
        expect(
            resolveMobileFriendCurrentAvatarFileId(null, {
                currentAvatarThumbnailImageUrl:
                    'https://api.test/image/file_fact-1/4/1024'
            })
        ).toBe('file_fact-1');
        expect(resolveMobileFriendCurrentAvatarFileId(null, undefined)).toBe(
            ''
        );
    });

    it('好友选项：按展示名排序，只保留有 id 与展示名的行', () => {
        const options = buildMobileFriendAvatarOptions({
            usr_b: {
                id: 'usr_b',
                displayName: 'Beta',
                iconUrl: '',
                tags: [],
                $presence: {} as never
            },
            usr_a: {
                id: 'usr_a',
                displayName: 'Alpha',
                iconUrl: '',
                tags: [],
                $presence: {} as never
            },
            usr_c: {
                id: 'usr_c',
                displayName: '',
                iconUrl: '',
                tags: [],
                $presence: {} as never
            }
        } as never);

        expect(options.map((option) => option.label)).toEqual([
            'Alpha',
            'Beta'
        ]);
        expect(options[0]?.userId).toBe('usr_a');
    });
});
