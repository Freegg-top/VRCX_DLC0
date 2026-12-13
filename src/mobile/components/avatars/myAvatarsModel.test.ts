import { describe, expect, it } from 'vitest';

import {
    canSelectMobileFallbackAvatar,
    extractMobileAvatarFileId,
    formatMobileAvatarSeenDate,
    normalizeMobileAvatarRecord,
    normalizeMobileAvatarRecords,
    normalizeMobileAvatarTags,
    resolveMobileAvatarActionDisabled,
    type MobileAvatarRecord
} from './avatarRecord';
import {
    collectMobileMyAvatarTags,
    countActiveMobileMyAvatarsFilters,
    filterMobileMyAvatars,
    MOBILE_MY_AVATARS_DEFAULT_SORT_ID,
    normalizeMobileMyAvatarsSort,
    sortMobileMyAvatars,
    toggleMobileMyAvatarsTagFilter
} from './myAvatarsModel';

function record(
    overrides: Partial<MobileAvatarRecord> = {}
): MobileAvatarRecord {
    return {
        id: 'avtr_a',
        name: 'Alpha',
        description: '',
        authorId: 'usr_self',
        authorName: 'Self',
        releaseStatus: 'private',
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

describe('avatarRecord', () => {
    it('归一化：没有 id / 不是对象的行直接丢掉', () => {
        expect(normalizeMobileAvatarRecord(null)).toBeNull();
        expect(normalizeMobileAvatarRecord('nope')).toBeNull();
        expect(normalizeMobileAvatarRecord({ name: 'no id' })).toBeNull();
        expect(
            normalizeMobileAvatarRecords([{ id: 'avtr_a' }, 1, { id: '  ' }])
        ).toHaveLength(1);
    });

    it('归一化：派生键 $tags / $timeSpent 与基础字段', () => {
        const row = normalizeMobileAvatarRecord({
            id: ' avtr_a ',
            name: ' Alpha ',
            description: 'desc',
            releaseStatus: 'public',
            thumbnailImageUrl: 'https://img.test/thumb.png',
            version: '3',
            updated_at: '2026-12-01T00:00:00.000Z',
            unityPackages: [{ platform: 'android' }],
            $tags: [
                { tag: ' favorite ', color: 'blue' },
                { tag: 'favorite' },
                { tag: '' },
                'plain'
            ],
            $timeSpent: 120
        });

        expect(row?.id).toBe('avtr_a');
        expect(row?.name).toBe('Alpha');
        expect(row?.version).toBe(3);
        expect(row?.timeSpent).toBe(120);
        expect(row?.tags).toEqual([
            { tag: 'favorite', color: 'blue' },
            { tag: 'plain', color: null }
        ]);
    });

    it('本地标签：去空白 / 去重 / 颜色非字符串按未指定处理', () => {
        expect(
            normalizeMobileAvatarTags([
                { tag: 'a', color: 5 },
                { tag: ' a ' },
                { tag: 'b', color: ' red ' }
            ])
        ).toEqual([
            { tag: 'a', color: null },
            { tag: 'b', color: 'red' }
        ]);
    });

    it('备用模型：只有带 Android / iOS 包的模型可用', () => {
        expect(
            canSelectMobileFallbackAvatar(
                record({ unityPackages: [{ platform: 'standalonewindows' }] })
            )
        ).toBe(false);
        expect(
            canSelectMobileFallbackAvatar(
                record({ unityPackages: [{ platform: 'android' }] })
            )
        ).toBe(true);
        expect(
            canSelectMobileFallbackAvatar(
                record({ id: '', unityPackages: [{ platform: 'ios' }] })
            )
        ).toBe(false);
    });

    it('动作禁用：行正在写 / 没有 id', () => {
        expect(resolveMobileAvatarActionDisabled(record(), false)).toBe(false);
        expect(resolveMobileAvatarActionDisabled(record(), true)).toBe(true);
        expect(resolveMobileAvatarActionDisabled({ id: '' }, false)).toBe(true);
    });

    it('封面 fileId 与使用日期', () => {
        expect(
            extractMobileAvatarFileId(
                'https://api.test/file/file_abc-123/4/file'
            )
        ).toBe('file_abc-123');
        expect(extractMobileAvatarFileId('https://api.test/none')).toBe('');
        expect(formatMobileAvatarSeenDate('2026-12-09T10:00:00.000Z')).toMatch(
            /^\d{4}-\d{2}-\d{2}$/
        );
        expect(formatMobileAvatarSeenDate('')).toBe('-');
    });
});

describe('myAvatarsModel', () => {
    const rows = [
        record({
            id: 'avtr_a',
            name: 'Alpha',
            description: 'first avatar',
            releaseStatus: 'public',
            unityPackages: [{ platform: 'standalonewindows' }],
            tags: [{ tag: 'daily', color: null }],
            timeSpent: 10,
            updatedAt: '2026-12-01T00:00:00.000Z',
            createdAt: '2026-01-01T00:00:00.000Z'
        }),
        record({
            id: 'avtr_b',
            name: 'Beta',
            description: 'second',
            releaseStatus: 'private',
            unityPackages: [{ platform: 'android' }],
            tags: [{ tag: 'quest', color: null }],
            timeSpent: 300,
            updatedAt: '2026-12-05T00:00:00.000Z',
            createdAt: '2026-02-01T00:00:00.000Z'
        }),
        record({
            id: 'avtr_c',
            name: 'Gamma',
            description: '',
            releaseStatus: 'public',
            unityPackages: [{ platform: 'ios' }],
            tags: [],
            timeSpent: 200,
            updatedAt: '2026-12-03T00:00:00.000Z',
            createdAt: '2026-03-01T00:00:00.000Z'
        })
    ];

    it('搜索：模型名 / 描述 / 本地标签的子串匹配（大小写不敏感）', () => {
        expect(
            filterMobileMyAvatars({
                rows,
                searchQuery: 'alp',
                platformFilter: 'all',
                releaseStatusFilter: 'all'
            }).map((row) => row.id)
        ).toEqual(['avtr_a']);
        expect(
            filterMobileMyAvatars({
                rows,
                searchQuery: 'SECOND',
                platformFilter: 'all',
                releaseStatusFilter: 'all'
            }).map((row) => row.id)
        ).toEqual(['avtr_b']);
        expect(
            filterMobileMyAvatars({
                rows,
                searchQuery: 'quest',
                platformFilter: 'all',
                releaseStatusFilter: 'all'
            }).map((row) => row.id)
        ).toEqual(['avtr_b']);
    });

    it('可见性 / 平台筛选按桌面口径', () => {
        expect(
            filterMobileMyAvatars({
                rows,
                platformFilter: 'all',
                releaseStatusFilter: 'public'
            }).map((row) => row.id)
        ).toEqual(['avtr_a', 'avtr_c']);
        expect(
            filterMobileMyAvatars({
                rows,
                platformFilter: 'android',
                releaseStatusFilter: 'all'
            }).map((row) => row.id)
        ).toEqual(['avtr_b']);
        expect(
            filterMobileMyAvatars({
                rows,
                platformFilter: 'ios',
                releaseStatusFilter: 'all'
            }).map((row) => row.id)
        ).toEqual(['avtr_c']);
    });

    it('标签筛选：多选命中任意一个即保留', () => {
        expect(
            filterMobileMyAvatars({
                rows,
                platformFilter: 'all',
                releaseStatusFilter: 'all',
                tagFilters: new Set(['daily', 'quest'])
            }).map((row) => row.id)
        ).toEqual(['avtr_a', 'avtr_b']);
        expect(
            filterMobileMyAvatars({
                rows,
                platformFilter: 'all',
                releaseStatusFilter: 'all',
                tagFilters: new Set(['missing'])
            })
        ).toEqual([]);
    });

    it('标签集合与筛选计数', () => {
        expect(collectMobileMyAvatarTags(rows)).toEqual(['daily', 'quest']);
        expect(
            toggleMobileMyAvatarsTagFilter(new Set(['daily']), 'quest')
        ).toEqual(new Set(['daily', 'quest']));
        expect(
            toggleMobileMyAvatarsTagFilter(new Set(['daily']), 'daily')
        ).toEqual(new Set());
        expect(
            countActiveMobileMyAvatarsFilters({
                releaseStatusFilter: 'public',
                platformFilter: 'all',
                tagFilters: new Set(['daily'])
            })
        ).toBe(2);
        expect(
            countActiveMobileMyAvatarsFilters({
                releaseStatusFilter: 'all',
                platformFilter: 'all',
                tagFilters: new Set()
            })
        ).toBe(0);
    });

    it('排序：桌面网格排序下拉的四档方向', () => {
        expect(MOBILE_MY_AVATARS_DEFAULT_SORT_ID).toBe('updated_at');
        expect(normalizeMobileMyAvatarsSort('nope')).toBe('updated_at');
        expect(normalizeMobileMyAvatarsSort('name')).toBe('name');

        expect(sortMobileMyAvatars(rows, 'name').map((row) => row.id)).toEqual([
            'avtr_a',
            'avtr_b',
            'avtr_c'
        ]);
        expect(
            sortMobileMyAvatars(rows, 'timeSpent').map((row) => row.id)
        ).toEqual(['avtr_b', 'avtr_c', 'avtr_a']);
        expect(
            sortMobileMyAvatars(rows, 'updated_at').map((row) => row.id)
        ).toEqual(['avtr_b', 'avtr_c', 'avtr_a']);
        expect(
            sortMobileMyAvatars(rows, 'created_at').map((row) => row.id)
        ).toEqual(['avtr_c', 'avtr_b', 'avtr_a']);
    });

    it('排序不改入参', () => {
        const input = [...rows];
        sortMobileMyAvatars(input, 'name');
        expect(input.map((row) => row.id)).toEqual([
            'avtr_a',
            'avtr_b',
            'avtr_c'
        ]);
    });
});
