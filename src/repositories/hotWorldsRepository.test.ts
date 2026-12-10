import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    hotWorldsGet: vi.fn(),
    hotWorldFriendDetail: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appHotWorldsGet: mocks.hotWorldsGet,
        appHotWorldFriendDetail: mocks.hotWorldFriendDetail
    }
}));

import hotWorldsRepository from './hotWorldsRepository';

describe('hotWorldsRepository', () => {
    beforeEach(() => {
        mocks.hotWorldsGet.mockReset();
        mocks.hotWorldFriendDetail.mockReset();
        mocks.hotWorldsGet.mockResolvedValue([]);
        mocks.hotWorldFriendDetail.mockResolvedValue([]);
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
                visitCount: 4,
                uniqueFriends: 2,
                lastVisited: '2026-01-01T00:00:00.000Z',
                trend: 'cooling'
            }
        ]);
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

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(30, null);
            expect(mocks.hotWorldFriendDetail).toHaveBeenCalledWith(
                'wrld_hot',
                30,
                null
            );
        });

        it('appends every account for the merged view', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);

            await hotWorldsRepository.getHotWorlds(7);
            await hotWorldsRepository.getHotWorldFriendDetail(' wrld_hot ', 7);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(7, [
                'usr_self',
                'usr_other'
            ]);
            expect(mocks.hotWorldFriendDetail).toHaveBeenCalledWith(
                'wrld_hot',
                7,
                ['usr_self', 'usr_other']
            );
        });

        it('appends only the focused account', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            focusOwnerScopeAccount('usr_self');

            await hotWorldsRepository.getHotWorlds(90);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(90, ['usr_self']);
        });

        it('never sends an owner scope when the master toggle is off', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            useMultiAccountStore.getState().setEnabled(false);

            await hotWorldsRepository.getHotWorlds(30);

            expect(mocks.hotWorldsGet).toHaveBeenCalledWith(30, null);
        });
    });
});
