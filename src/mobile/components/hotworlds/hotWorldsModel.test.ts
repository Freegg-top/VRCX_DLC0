import { describe, expect, it } from 'vitest';

import {
    applyMobileResolvedWorldNames,
    buildMobileHotWorldStats,
    isWorldIdLikeName,
    mobileHotWorldBarWidth,
    mobileHotWorldFriendRowKey,
    normalizeMobileHotWorldDays,
    normalizeMobileHotWorldFriendRows,
    normalizeMobileHotWorldRows,
    type MobileHotWorldRow
} from './hotWorldsModel';

/** 纯逻辑：行归一化（ID 形态的世界名 / 脏行）、周期档位、统计与条形、世界名并回。 */

function row(overrides: Partial<MobileHotWorldRow> = {}): MobileHotWorldRow {
    return {
        worldId: 'wrld_a',
        worldName: 'World A',
        worldNameIsId: false,
        visitCount: 3,
        uniqueFriends: 2,
        lastVisited: '2026-12-01T10:00:00.000Z',
        trend: 'stable',
        ...overrides
    };
}

describe('hotWorldsModel', () => {
    it('周期档位：只认 7 / 30 / 90，其它一律拒绝', () => {
        expect(normalizeMobileHotWorldDays(7)).toBe(7);
        expect(normalizeMobileHotWorldDays(30)).toBe(30);
        expect(normalizeMobileHotWorldDays('90')).toBe(90);
        expect(normalizeMobileHotWorldDays(14)).toBeNull();
        expect(normalizeMobileHotWorldDays(Number.NaN)).toBeNull();
        expect(normalizeMobileHotWorldDays(undefined)).toBeNull();
    });

    it('榜单行归一化：缺名回落成 ID、ID 形态的名字标记待解析、脏行丢弃', () => {
        const rows = normalizeMobileHotWorldRows([
            {
                worldId: 'wrld_a',
                worldName: 'World A',
                visitCount: '4',
                uniqueFriends: 2.9,
                lastVisited: '2026-12-01T10:00:00.000Z',
                trend: 'rising'
            },
            { worldId: 'wrld_b', worldName: 'wrld_b', visitCount: -1 },
            { worldId: 'wrld_c', worldName: '   ', visitCount: 1 },
            { worldId: '  ', worldName: 'No id' },
            null,
            'nope'
        ]);

        expect(rows).toHaveLength(3);
        expect(rows[0]).toEqual({
            worldId: 'wrld_a',
            worldName: 'World A',
            worldNameIsId: false,
            visitCount: 4,
            uniqueFriends: 2,
            lastVisited: '2026-12-01T10:00:00.000Z',
            trend: 'rising'
        });
        // 名字其实存的是世界 ID：照常显示 ID，并标记「名称未缓存」。
        expect(rows[1].worldName).toBe('wrld_b');
        expect(rows[1].worldNameIsId).toBe(true);
        // 后端没给名字：回落成 ID，同样标记待解析。
        expect(rows[2].worldName).toBe('wrld_c');
        expect(rows[2].worldNameIsId).toBe(true);
        // 计数只取正整数。
        expect(rows[1].visitCount).toBe(0);
        expect(rows[1].trend).toBe('stable');
    });

    it('榜单行归一化：非数组输入按空榜单处理', () => {
        expect(normalizeMobileHotWorldRows(null)).toEqual([]);
        expect(normalizeMobileHotWorldRows({ rows: [] })).toEqual([]);
    });

    it('好友行归一化：缺展示名回落成 userId，owner 缺失记空串', () => {
        const rows = normalizeMobileHotWorldFriendRows([
            {
                ownerUserId: 'usr_self',
                userId: 'usr_alice',
                displayName: ' Alice ',
                visitCount: 2,
                lastVisit: '2026-12-01T10:00:00.000Z'
            },
            { userId: 'usr_bob', displayName: '', visitCount: 0 },
            { userId: '   ' }
        ]);

        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual({
            userId: 'usr_alice',
            displayName: 'Alice',
            visitCount: 2,
            lastVisit: '2026-12-01T10:00:00.000Z',
            ownerUserId: 'usr_self'
        });
        expect(rows[1].displayName).toBe('usr_bob');
        expect(rows[1].ownerUserId).toBe('');
    });

    it('好友行 key 带 owner（聚合态同一好友多账号各占一行）', () => {
        expect(
            mobileHotWorldFriendRowKey({
                userId: 'usr_alice',
                displayName: 'Alice',
                visitCount: 1,
                lastVisit: '',
                ownerUserId: 'usr_other'
            })
        ).toBe('usr_other:usr_alice');
    });

    it('世界名并回：只改解析到的行，解析不到的行保持 ID 与提示', () => {
        const rows = [
            row({
                worldId: 'wrld_a',
                worldName: 'wrld_a',
                worldNameIsId: true
            }),
            row({ worldId: 'wrld_b', worldName: 'World B' })
        ];
        const names = new Map([['wrld_a', 'Resolved A']]);

        const next = applyMobileResolvedWorldNames(rows, names);

        expect(next[0].worldName).toBe('Resolved A');
        expect(next[0].worldNameIsId).toBe(false);
        // 没解析到的行原引用透传。
        expect(next[1]).toBe(rows[1]);
    });

    it('世界名并回：没有可并入的名字时返回同一个数组引用', () => {
        const rows = [row()];
        expect(applyMobileResolvedWorldNames(rows, new Map())).toBe(rows);
    });

    it('世界名形态判定', () => {
        expect(isWorldIdLikeName('wrld_abc')).toBe(true);
        expect(isWorldIdLikeName(' WRLD_ABC ')).toBe(true);
        expect(isWorldIdLikeName('World A')).toBe(false);
        expect(isWorldIdLikeName('')).toBe(false);
        expect(isWorldIdLikeName(undefined)).toBe(false);
    });

    it('统计：总访问次数 + 上升 / 下降世界数 + 条形基准取榜首', () => {
        const stats = buildMobileHotWorldStats([
            row({
                worldId: 'wrld_a',
                uniqueFriends: 5,
                visitCount: 9,
                trend: 'rising'
            }),
            row({
                worldId: 'wrld_b',
                uniqueFriends: 3,
                visitCount: 4,
                trend: 'cooling'
            }),
            row({
                worldId: 'wrld_c',
                uniqueFriends: 1,
                visitCount: 1,
                trend: 'stable'
            })
        ]);

        expect(stats).toEqual({
            totalVisits: 14,
            risingCount: 1,
            coolingCount: 1,
            maxFriends: 5
        });
        expect(buildMobileHotWorldStats([]).maxFriends).toBe(1);
        expect(
            buildMobileHotWorldStats([row({ uniqueFriends: 0 })]).maxFriends
        ).toBe(1);
    });

    it('条形宽度：按唯一好友数占比，最小 4%', () => {
        expect(mobileHotWorldBarWidth(5, 5)).toBe('100%');
        expect(mobileHotWorldBarWidth(1, 4)).toBe('25%');
        expect(mobileHotWorldBarWidth(0, 4)).toBe('4%');
    });
});
