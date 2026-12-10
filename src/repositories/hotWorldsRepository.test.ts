import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    hotWorldsGet: vi.fn(),
    hotWorldFriendDetail: vi.fn(),
    worldSummariesGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appHotWorldsGet: mocks.hotWorldsGet,
        appHotWorldFriendDetail: mocks.hotWorldFriendDetail,
        appWorldSummariesGet: mocks.worldSummariesGet
    }
}));

import hotWorldsRepository, {
    applyResolvedWorldNames,
    isWorldIdLikeName,
    needsWorldNameResolution
} from './hotWorldsRepository';

describe('hotWorldsRepository', () => {
    beforeEach(() => {
        mocks.hotWorldsGet.mockReset();
        mocks.hotWorldFriendDetail.mockReset();
        mocks.worldSummariesGet.mockReset();
        mocks.hotWorldsGet.mockResolvedValue([]);
        mocks.hotWorldFriendDetail.mockResolvedValue([]);
        mocks.worldSummariesGet.mockResolvedValue({});
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('normalizes ranking rows', async () => {
        mocks.hotWorldsGet.mockResolvedValue([
            {
                worldId: ' wrld_hot ',
                worldName: ' Hot ',
                visitCount: '4',
                uniqueFriends: 2,
                lastVisited: '2026-01-01T00:00:00.000Z',
                trend: 'cooling'
            },
            { worldId: '   ' },
            null
        ]);

        await expect(hotWorldsRepository.getHotWorlds(30)).resolves.toEqual([
            {
                worldId: 'wrld_hot',
                worldName: 'Hot',
                worldNameIsId: false,
                visitCount: 4,
                uniqueFriends: 2,
                lastVisited: '2026-01-01T00:00:00.000Z',
                trend: 'cooling'
            }
        ]);
    });

    it('flags rows whose stored name is the world id itself', async () => {
        // 历史数据：world_name 存的就是 ID，或干脆为空 —— 都要标记成待解析。
        mocks.hotWorldsGet.mockResolvedValue([
            { worldId: 'wrld_a', worldName: 'wrld_a' },
            { worldId: 'wrld_b', worldName: ' WRLD_B ' },
            { worldId: 'wrld_c', worldName: '' },
            { worldId: 'wrld_d', worldName: '   ' },
            { worldId: 'wrld_e', worldName: null },
            { worldId: 'wrld_f', worldName: 'Real World' }
        ]);

        const rows = await hotWorldsRepository.getHotWorlds(30);

        expect(
            rows.map((row) => [row.worldId, row.worldName, row.worldNameIsId])
        ).toEqual([
            ['wrld_a', 'wrld_a', true],
            ['wrld_b', 'WRLD_B', true],
            // 空名仍按旧口径回落成 ID，榜单口径不变。
            ['wrld_c', 'wrld_c', true],
            ['wrld_d', 'wrld_d', true],
            ['wrld_e', 'wrld_e', true],
            ['wrld_f', 'Real World', false]
        ]);
    });

    describe('world id detection', () => {
        it('detects id-shaped names case-insensitively', () => {
            expect(isWorldIdLikeName('wrld_abc')).toBe(true);
            expect(isWorldIdLikeName(' WRLD_ABC ')).toBe(true);
            expect(isWorldIdLikeName('Wrld_abc')).toBe(true);
            expect(isWorldIdLikeName('wrld_')).toBe(true);
            expect(isWorldIdLikeName('My wrld_abc')).toBe(false);
            expect(isWorldIdLikeName('World wrld_abc')).toBe(false);
            expect(isWorldIdLikeName('The World')).toBe(false);
            expect(isWorldIdLikeName('')).toBe(false);
            expect(isWorldIdLikeName('   ')).toBe(false);
            expect(isWorldIdLikeName(null)).toBe(false);
            expect(isWorldIdLikeName(42)).toBe(false);
        });

        it('treats empty names as missing too', () => {
            expect(needsWorldNameResolution('wrld_abc')).toBe(true);
            expect(needsWorldNameResolution('')).toBe(true);
            expect(needsWorldNameResolution('  ')).toBe(true);
            expect(needsWorldNameResolution(undefined)).toBe(true);
            expect(needsWorldNameResolution('Real World')).toBe(false);
        });
    });

    describe('resolveWorldNames', () => {
        it('resolves every pending world with one batched call', async () => {
            mocks.worldSummariesGet.mockResolvedValue({
                wrld_a: { id: 'wrld_a', name: 'World A' },
                wrld_b: { id: 'wrld_b', name: ' World B ' },
                wrld_c: { id: 'wrld_c', name: 'World C' }
            });

            const names = await hotWorldsRepository.resolveWorldNames([
                'wrld_a',
                ' wrld_b ',
                'wrld_a',
                'wrld_c'
            ]);

            expect(mocks.worldSummariesGet).toHaveBeenCalledTimes(1);
            expect(mocks.worldSummariesGet).toHaveBeenCalledWith(
                ['wrld_a', 'wrld_b', 'wrld_c'],
                null
            );
            expect([...names]).toEqual([
                ['wrld_a', 'World A'],
                ['wrld_b', 'World B'],
                ['wrld_c', 'World C']
            ]);
        });

        it('skips the command when nothing needs resolving', async () => {
            await expect(
                hotWorldsRepository.resolveWorldNames([])
            ).resolves.toEqual(new Map());
            await expect(
                hotWorldsRepository.resolveWorldNames(['   '])
            ).resolves.toEqual(new Map());

            expect(mocks.worldSummariesGet).not.toHaveBeenCalled();
        });

        it('keeps unresolvable worlds out of the result', async () => {
            // 缺摘要 / 空名 / 缓存里名字还是 ID 形态：一律当作没解析到。
            mocks.worldSummariesGet.mockResolvedValue({
                wrld_ok: { id: 'wrld_ok', name: 'Resolved' },
                wrld_empty: { id: 'wrld_empty', name: '  ' },
                wrld_still_id: { id: 'wrld_still_id', name: 'wrld_still_id' }
            });

            const names = await hotWorldsRepository.resolveWorldNames([
                'wrld_ok',
                'wrld_empty',
                'wrld_still_id',
                'wrld_missing'
            ]);

            expect([...names]).toEqual([['wrld_ok', 'Resolved']]);
        });

        it('falls back to an empty result when the command fails', async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            mocks.worldSummariesGet.mockRejectedValue(new Error('db locked'));

            await expect(
                hotWorldsRepository.resolveWorldNames(['wrld_a'])
            ).resolves.toEqual(new Map());
            expect(warn).toHaveBeenCalled();

            warn.mockRestore();
        });
    });

    describe('applyResolvedWorldNames', () => {
        const row = (
            worldId: string,
            worldName: string,
            worldNameIsId?: boolean
        ) => ({
            worldId,
            worldName,
            worldNameIsId,
            visitCount: 1,
            uniqueFriends: 1,
            lastVisited: '2026-01-01T00:00:00.000Z',
            trend: 'stable' as const
        });

        it('patches only the rows that got a real name', () => {
            const rows = [
                row('wrld_a', 'wrld_a', true),
                row('wrld_b', 'wrld_b', true)
            ];
            const names = new Map([['wrld_a', 'World A']]);

            const next = applyResolvedWorldNames(rows, names);

            expect(next[0]).toEqual(row('wrld_a', 'World A', false));
            // 解析不到的保持原对象：继续显示 ID + 提示。
            expect(next[1]).toBe(rows[1]);
        });

        it('returns the same array when nothing was resolved', () => {
            const rows = [row('wrld_a', 'wrld_a', true)];

            expect(applyResolvedWorldNames(rows, new Map())).toBe(rows);
        });

        it('leaves already-named rows untouched', () => {
            const rows = [row('wrld_a', 'World A', false)];
            const names = new Map([['wrld_a', 'World A']]);

            const next = applyResolvedWorldNames(rows, names);

            expect(next[0]).toBe(rows[0]);
        });
    });

    it('skips the friend detail query without a world id', async () => {
        await expect(
            hotWorldsRepository.getHotWorldFriendDetail('   ', 30)
        ).resolves.toEqual([]);
        expect(mocks.hotWorldFriendDetail).not.toHaveBeenCalled();
    });

    it('keeps the owner of each friend detail row', async () => {
        // 聚合态按「账号 × 好友」成行，同一好友会出现多次，owner 不能丢。
        mocks.hotWorldFriendDetail.mockResolvedValue([
            {
                userId: 'usr_alice',
                displayName: 'Alice',
                visitCount: 2,
                lastVisit: '2026-01-01T00:00:00.000Z',
                ownerUserId: ' usr_self '
            },
            {
                userId: 'usr_alice',
                displayName: 'Alice',
                visitCount: 1,
                lastVisit: '2026-01-02T00:00:00.000Z',
                ownerUserId: 'usr_other'
            },
            {
                userId: 'usr_bob',
                displayName: 'Bob',
                visitCount: 1,
                lastVisit: '2026-01-02T00:00:00.000Z'
            }
        ]);

        const rows = await hotWorldsRepository.getHotWorldFriendDetail(
            'wrld_hot',
            30
        );

        expect(rows.map((row) => row.ownerUserId)).toEqual([
            'usr_self',
            'usr_other',
            undefined
        ]);
    });

    describe('owner data scope', () => {
        it('passes no owner argument for single-account users', async () => {
            seedOwnerScopeAccounts(['usr_self']);

            await hotWorldsRepository.getHotWorlds(30);
            await hotWorldsRepository.getHotWorldFriendDetail('wrld_hot', 30);
            await hotWorldsRepository.resolveWorldNames(['wrld_hot']);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(30, null);
            expect(mocks.hotWorldFriendDetail).toHaveBeenCalledWith(
                'wrld_hot',
                30,
                null
            );
            expect(mocks.worldSummariesGet).toHaveBeenCalledWith(
                ['wrld_hot'],
                null
            );
        });

        it('appends every account for the merged view', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);

            await hotWorldsRepository.getHotWorlds(7);
            await hotWorldsRepository.getHotWorldFriendDetail(' wrld_hot ', 7);
            await hotWorldsRepository.resolveWorldNames([
                'wrld_hot',
                'wrld_other'
            ]);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(7, [
                'usr_self',
                'usr_other'
            ]);
            expect(mocks.hotWorldFriendDetail).toHaveBeenCalledWith(
                'wrld_hot',
                7,
                ['usr_self', 'usr_other']
            );
            expect(mocks.worldSummariesGet).toHaveBeenCalledWith(
                ['wrld_hot', 'wrld_other'],
                ['usr_self', 'usr_other']
            );
        });

        it('appends only the focused account', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            focusOwnerScopeAccount('usr_self');

            await hotWorldsRepository.getHotWorlds(90);
            await hotWorldsRepository.resolveWorldNames(['wrld_hot']);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(90, ['usr_self']);
            expect(mocks.worldSummariesGet).toHaveBeenCalledWith(
                ['wrld_hot'],
                ['usr_self']
            );
        });

        it('never sends an owner scope when the master toggle is off', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            useMultiAccountStore.getState().setEnabled(false);

            await hotWorldsRepository.getHotWorlds(30);
            await hotWorldsRepository.resolveWorldNames(['wrld_hot']);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(30, null);
            expect(mocks.worldSummariesGet).toHaveBeenCalledWith(
                ['wrld_hot'],
                null
            );
        });
    });
});
