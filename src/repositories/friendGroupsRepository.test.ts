import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    snapshotGet: vi.fn(),
    snapshotSave: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFriendGroupsSnapshotGet: mocks.snapshotGet,
        appFriendGroupsSnapshotSave: mocks.snapshotSave
    }
}));

import friendGroupsRepository from './friendGroupsRepository';

describe('friendGroupsRepository', () => {
    beforeEach(() => {
        mocks.snapshotGet.mockReset();
        mocks.snapshotSave.mockReset();
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('reads snapshots through the bindings command', async () => {
        mocks.snapshotGet.mockResolvedValue([
            {
                userId: ' usr_a ',
                groups: [
                    { id: 'grp_1', name: ' Group One ' },
                    { groupId: 'grp_2', name: 'Group Two' },
                    { id: 'grp_1', name: 'Duplicate' },
                    { id: '   ' },
                    'grp_3',
                    null
                ],
                updatedAt: '2026-01-01T00:00:00.000Z'
            },
            { groups: [] },
            'nope'
        ]);

        await expect(friendGroupsRepository.getSnapshots()).resolves.toEqual([
            {
                userId: 'usr_a',
                groups: [
                    { id: 'grp_1', name: 'Group One' },
                    { id: 'grp_2', name: 'Group Two' },
                    { id: 'grp_3', name: '' }
                ],
                updatedAt: '2026-01-01T00:00:00.000Z'
            }
        ]);
        expect(mocks.snapshotGet).toHaveBeenCalledWith(null);
    });

    it('accepts the id-only snapshot shape', async () => {
        mocks.snapshotGet.mockResolvedValue([
            { userId: 'usr_a', groupIds: ['grp_1', 'grp_1', 'grp_2'] }
        ]);

        const rows = await friendGroupsRepository.getSnapshots();

        expect(rows[0].groups).toEqual([
            { id: 'grp_1', name: '' },
            { id: 'grp_2', name: '' }
        ]);
        expect(rows[0].updatedAt).toBe('');
    });

    it('returns an empty list when the command answers with a non-array', async () => {
        mocks.snapshotGet.mockResolvedValue(null);

        await expect(friendGroupsRepository.getSnapshots()).resolves.toEqual(
            []
        );
    });

    it('propagates command failures so the caller can degrade', async () => {
        mocks.snapshotGet.mockRejectedValue(new Error('command not found'));

        await expect(friendGroupsRepository.getSnapshots()).rejects.toThrow(
            'command not found'
        );
    });

    it('saves a normalized snapshot payload', async () => {
        mocks.snapshotGet.mockResolvedValue(null);

        await friendGroupsRepository.saveSnapshot({
            userId: ' usr_a ',
            groups: [
                { id: ' grp_1 ', name: ' Group One ' },
                { id: 'grp_1', name: 'Duplicate' },
                { id: '', name: 'Empty' }
            ]
        });

        expect(mocks.snapshotSave).toHaveBeenCalledWith(
            {
                userId: 'usr_a',
                groups: [{ id: 'grp_1', name: 'Group One' }]
            },
            // 聚合态/单账号没有单一归属账号 → 缺省（活跃会话）。
            null
        );
    });

    it('skips saving without a user id', async () => {
        await friendGroupsRepository.saveSnapshot({
            userId: '  ',
            groups: [{ id: 'grp_1', name: 'Group One' }]
        });

        expect(mocks.snapshotSave).not.toHaveBeenCalled();
    });

    describe('owner data scope', () => {
        beforeEach(() => {
            mocks.snapshotGet.mockResolvedValue([]);
        });

        it('passes no owner argument for single-account users', async () => {
            seedOwnerScopeAccounts(['usr_self']);

            await friendGroupsRepository.getSnapshots();

            expect(mocks.snapshotGet).toHaveBeenCalledWith(null);
        });

        it('passes every account for the merged view', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);

            await friendGroupsRepository.getSnapshots();

            expect(mocks.snapshotGet).toHaveBeenCalledWith([
                'usr_self',
                'usr_other'
            ]);
        });

        it('passes only the focused account', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            focusOwnerScopeAccount('usr_other');

            await friendGroupsRepository.getSnapshots();

            expect(mocks.snapshotGet).toHaveBeenCalledWith(['usr_other']);
        });

        it('never sends an owner scope when the master toggle is off', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            useMultiAccountStore.getState().setEnabled(false);

            await friendGroupsRepository.getSnapshots();

            expect(mocks.snapshotGet).toHaveBeenCalledWith(null);
        });

        it('keeps the save command single-account', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);

            await friendGroupsRepository.saveSnapshot({
                userId: 'usr_a',
                groups: [{ id: 'grp_1', name: 'Group One' }]
            });

            expect(mocks.snapshotSave).toHaveBeenCalledWith(
                {
                    userId: 'usr_a',
                    groups: [{ id: 'grp_1', name: 'Group One' }]
                },
                // 聚合态没有单一归属账号 → 缺省（活跃会话）。
                null
            );
        });
    });
});
