import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    commandMocks: new Map<string, ReturnType<typeof vi.fn>>()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy(
        {},
        {
            get(_target, key) {
                if (typeof key !== 'string' || key === 'then') {
                    return undefined;
                }
                let command = mocks.commandMocks.get(key);
                if (!command) {
                    command = vi.fn();
                    mocks.commandMocks.set(key, command);
                }
                return command;
            }
        }
    )
}));

import { commands } from '@/platform/tauri/bindings';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    applyFriendNumberLegacyRestore,
    FriendNumberLegacyRestoreError,
    normalizeLegacyRestorePreview,
    normalizeLegacyRestoreResult,
    previewFriendNumberLegacyRestore
} from './friendNumberLegacyRestoreService';

function command(name: string) {
    return (commands as unknown as Record<string, ReturnType<typeof vi.fn>>)[
        name
    ];
}

describe('friend number legacy restore service', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        seedOwnerScopeAccounts(['usr_self']);
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('passes the acting account to both commands', async () => {
        command('appFriendNumbersLegacyRestorePreview').mockResolvedValue({
            available: true,
            reason: null,
            legacyDbPath: 'C:\\legacy.sqlite3',
            matched: 3,
            toChange: 2,
            unchanged: 1,
            targetOnly: 1,
            legacyOnly: 0,
            invalidSource: 0,
            conflicts: 1,
            currentMax: 4,
            legacyMax: 6,
            historyMax: 9,
            counter: 7
        });
        command('appFriendNumbersLegacyRestoreApply').mockResolvedValue({
            total: 4,
            changed: 2,
            keptTargetOnly: 1,
            reassigned: 1,
            backupPath: 'C:\\backup.sqlite3'
        });

        await expect(
            previewFriendNumberLegacyRestore('usr_self')
        ).resolves.toMatchObject({
            available: true,
            toChange: 2,
            conflicts: 1,
            counter: 7
        });
        await expect(
            applyFriendNumberLegacyRestore('usr_self')
        ).resolves.toMatchObject({
            total: 4,
            changed: 2,
            keptTargetOnly: 1,
            reassigned: 1,
            backupPath: 'C:\\backup.sqlite3'
        });
        expect(
            command('appFriendNumbersLegacyRestorePreview')
        ).toHaveBeenCalledWith('usr_self');
        expect(
            command('appFriendNumbersLegacyRestoreApply')
        ).toHaveBeenCalledWith('usr_self');
    });

    it('rejects an empty acting account before touching the backend', async () => {
        await expect(
            previewFriendNumberLegacyRestore('   ')
        ).rejects.toMatchObject({ reason: 'no_account' });
        expect(
            command('appFriendNumbersLegacyRestorePreview')
        ).not.toHaveBeenCalled();
    });

    it('never sends a command in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount(null);

        await expect(
            applyFriendNumberLegacyRestore('usr_self')
        ).rejects.toThrow();
        expect(
            command('appFriendNumbersLegacyRestoreApply')
        ).not.toHaveBeenCalled();
    });

    it('rejects results that are not objects', async () => {
        command('appFriendNumbersLegacyRestorePreview').mockResolvedValue(null);
        command('appFriendNumbersLegacyRestoreApply').mockResolvedValue('ok');

        await expect(
            previewFriendNumberLegacyRestore('usr_self')
        ).rejects.toBeInstanceOf(FriendNumberLegacyRestoreError);
        await expect(
            applyFriendNumberLegacyRestore('usr_self')
        ).rejects.toMatchObject({ reason: 'invalid_result' });
    });
});

describe('legacy restore result normalization', () => {
    it('normalizes counts and keeps the unavailability reason', () => {
        expect(
            normalizeLegacyRestorePreview({
                available: false,
                reason: '  legacy database is locked  ',
                legacyDbPath: '   ',
                matched: '12',
                toChange: -3,
                unchanged: 2.9
            })
        ).toEqual({
            available: false,
            reason: 'legacy database is locked',
            legacyDbPath: null,
            matched: 12,
            toChange: 0,
            unchanged: 2,
            targetOnly: 0,
            legacyOnly: 0,
            invalidSource: 0,
            conflicts: 0,
            currentMax: 0,
            legacyMax: 0,
            historyMax: 0,
            counter: 0
        });
    });

    it('treats a missing availability flag as unavailable', () => {
        expect(normalizeLegacyRestorePreview({ toChange: 4 }).available).toBe(
            false
        );
    });

    it('keeps a null backup path as null', () => {
        expect(
            normalizeLegacyRestoreResult({
                total: 3,
                changed: 1,
                keptTargetOnly: 0,
                reassigned: 0,
                backupPath: null
            })
        ).toEqual({
            total: 3,
            changed: 1,
            keptTargetOnly: 0,
            reassigned: 0,
            backupPath: null
        });
    });
});
