import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    metUsersGet: vi.fn(),
    analysisGet: vi.fn(),
    analysisSave: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFriendNetworkMetUsersGet: mocks.metUsersGet,
        appFriendNetworkAnalysisGet: mocks.analysisGet,
        appFriendNetworkAnalysisSave: mocks.analysisSave
    }
}));

import friendNetworkRepository from './friendNetworkRepository';

describe('friendNetworkRepository', () => {
    beforeEach(() => {
        mocks.metUsersGet.mockReset();
        mocks.analysisGet.mockReset();
        mocks.analysisSave.mockReset();
        mocks.metUsersGet.mockResolvedValue([]);
        mocks.analysisGet.mockResolvedValue([]);
        mocks.analysisSave.mockResolvedValue(null);
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('normalizes met user rows', async () => {
        mocks.metUsersGet.mockResolvedValue([
            {
                userId: ' usr_met ',
                displayName: ' Met ',
                joinCount: '3',
                lastSeen: '2026-01-01T00:00:00.000Z'
            },
            { userId: '   ' },
            'nope'
        ]);

        await expect(friendNetworkRepository.getMetUsers()).resolves.toEqual([
            {
                userId: 'usr_met',
                displayName: 'Met',
                joinCount: 3,
                lastSeen: '2026-01-01T00:00:00.000Z'
            }
        ]);
    });

    it('normalizes analysis rows', async () => {
        mocks.analysisGet.mockResolvedValue([
            {
                userId: 'usr_met',
                friendIds: ['usr_a', ' usr_a ', '', 'usr_b'],
                lastFetchedAt: '2026-01-01T00:00:00.000Z',
                optedOut: true
            }
        ]);

        await expect(friendNetworkRepository.getAnalysis()).resolves.toEqual([
            {
                userId: 'usr_met',
                friendIds: ['usr_a', 'usr_b'],
                lastFetchedAt: '2026-01-01T00:00:00.000Z',
                optedOut: true
            }
        ]);
    });

    describe('owner data scope', () => {
        it('passes no owner argument for single-account users', async () => {
            seedOwnerScopeAccounts(['usr_self']);

            await friendNetworkRepository.getMetUsers();
            await friendNetworkRepository.getAnalysis();

            expect(mocks.metUsersGet).toHaveBeenCalledWith(null);
            expect(mocks.analysisGet).toHaveBeenCalledWith(null);
        });

        it('passes every account for the merged view', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);

            await friendNetworkRepository.getMetUsers();
            await friendNetworkRepository.getAnalysis();

            expect(mocks.metUsersGet).toHaveBeenCalledWith([
                'usr_self',
                'usr_other'
            ]);
            expect(mocks.analysisGet).toHaveBeenCalledWith([
                'usr_self',
                'usr_other'
            ]);
        });

        it('passes only the focused account', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            focusOwnerScopeAccount('usr_other');

            await friendNetworkRepository.getMetUsers();

            expect(mocks.metUsersGet).toHaveBeenCalledWith(['usr_other']);
        });

        it('never sends an owner scope when the master toggle is off', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            useMultiAccountStore.getState().setEnabled(false);

            await friendNetworkRepository.getMetUsers();

            expect(mocks.metUsersGet).toHaveBeenCalledWith(null);
        });
    });

    it('saves analysis without an owner scope (single-account write)', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await friendNetworkRepository.saveAnalysis({
            userId: ' usr_met ',
            friendIds: ['usr_a'],
            optedOut: false
        });

        expect(mocks.analysisSave).toHaveBeenCalledWith(
            {
                userId: 'usr_met',
                friendIds: ['usr_a'],
                optedOut: false
            },
            // 聚合态没有单一归属账号 → 缺省（活跃会话）。
            null
        );
    });
});
