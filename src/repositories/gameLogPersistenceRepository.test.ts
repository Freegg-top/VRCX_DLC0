import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const tauriMock = vi.hoisted(() => ({
    commands: {
        appGameLogQuery: vi.fn(),
        appGameLogPreviousInstancesByGroupId: vi.fn(),
        appGameLogPreviousInstancesByWorldId: vi.fn(),
        appInstanceHistoryQuery: vi.fn(),
        appGameLogEntryDelete: vi.fn(),
        appGameLogInstanceDelete: vi.fn(),
        appGameLogInstanceDeleteByLocation: vi.fn()
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: tauriMock.commands
}));

import gameLogRepository from './gameLogPersistenceRepository';

describe('gameLogPersistenceRepository', () => {
    beforeEach(() => {
        tauriMock.commands.appGameLogQuery.mockReset();
        tauriMock.commands.appGameLogQuery.mockResolvedValue({
            kind: 'lookupRows',
            value: []
        });
        tauriMock.commands.appGameLogPreviousInstancesByGroupId.mockReset();
        tauriMock.commands.appGameLogPreviousInstancesByGroupId.mockResolvedValue(
            []
        );
        tauriMock.commands.appGameLogPreviousInstancesByWorldId.mockReset();
        tauriMock.commands.appGameLogPreviousInstancesByWorldId.mockResolvedValue(
            []
        );
        tauriMock.commands.appInstanceHistoryQuery.mockReset();
        tauriMock.commands.appInstanceHistoryQuery.mockResolvedValue([]);
    });

    it('keeps previous instance user queries unbounded by default', async () => {
        await gameLogRepository.getPreviousInstancesByUserId({
            id: ' usr_target '
        });

        expect(tauriMock.commands.appInstanceHistoryQuery).toHaveBeenCalledWith(
            {
                userId: 'usr_target',
                dateFrom: '',
                dateTo: '',
                limit: 0
            },
            null
        );
    });

    it('passes optional previous instance date windows to persistence', async () => {
        await gameLogRepository.getPreviousInstancesByUserId(
            { id: ' usr_self ' },
            {
                dateFrom: ' 2026-06-03T12:00:00.000Z ',
                dateTo: ' 2026-07-03T12:00:00.000Z '
            }
        );

        expect(tauriMock.commands.appInstanceHistoryQuery).toHaveBeenCalledWith(
            {
                userId: 'usr_self',
                dateFrom: '2026-06-03T12:00:00.000Z',
                dateTo: '2026-07-03T12:00:00.000Z',
                limit: 0
            },
            null
        );
    });

    it('passes a bounded recent-history limit to the typed query', async () => {
        await gameLogRepository.getPreviousInstancesByUserId(
            { id: 'usr_target' },
            { limit: 50 }
        );

        expect(tauriMock.commands.appInstanceHistoryQuery).toHaveBeenCalledWith(
            {
                userId: 'usr_target',
                dateFrom: '',
                dateTo: '',
                limit: 50
            },
            null
        );
    });

    it('uses the typed previous-instance commands for group and world history', async () => {
        tauriMock.commands.appGameLogPreviousInstancesByGroupId.mockResolvedValueOnce(
            [
                {
                    created_at: '2026-07-01T00:00:00Z',
                    groupName: 'Group',
                    location: 'wrld_group:1~group(grp_target)',
                    time: 60_000,
                    worldName: 'Group World'
                }
            ]
        );
        tauriMock.commands.appGameLogPreviousInstancesByWorldId.mockResolvedValueOnce(
            [
                {
                    created_at: '2026-07-02T00:00:00Z',
                    groupName: '',
                    id: 2,
                    location: 'wrld_target:2',
                    time: 120_000,
                    worldName: 'Target World'
                }
            ]
        );

        const groupRows =
            await gameLogRepository.getPreviousInstancesByGroupId(
                ' grp_target '
            );
        const worldRows = await gameLogRepository.getPreviousInstancesByWorldId(
            { id: ' wrld_target ' }
        );

        expect(
            tauriMock.commands.appGameLogPreviousInstancesByGroupId
        ).toHaveBeenCalledWith('grp_target', null);
        expect(
            tauriMock.commands.appGameLogPreviousInstancesByWorldId
        ).toHaveBeenCalledWith('wrld_target', null);
        expect(Array.from(groupRows.values())).toEqual([
            expect.objectContaining({
                location: 'wrld_group:1~group(grp_target)'
            })
        ]);
        expect(worldRows).toEqual([
            expect.objectContaining({ location: 'wrld_target:2' })
        ]);
    });

    it('keeps the first join time and tracks the last leave time for instance players', async () => {
        tauriMock.commands.appGameLogQuery.mockResolvedValueOnce({
            kind: 'playersFromInstanceRows',
            value: [
                {
                    rowId: 1,
                    created_at: '2026-01-01T12:00:00.000Z',
                    displayName: 'Ava',
                    userId: 'usr_ava',
                    time: 0,
                    type: 'OnPlayerJoined'
                },
                {
                    rowId: 2,
                    created_at: '2026-01-01T12:07:00.000Z',
                    displayName: 'Ava',
                    userId: 'usr_ava',
                    time: 420_000,
                    type: 'OnPlayerLeft'
                },
                {
                    rowId: 3,
                    created_at: '2026-01-01T12:10:00.000Z',
                    displayName: 'Ava',
                    userId: 'usr_ava',
                    time: 0,
                    type: 'OnPlayerJoined'
                },
                {
                    rowId: 4,
                    created_at: '2026-01-01T12:12:00.000Z',
                    displayName: 'Ava',
                    userId: 'usr_ava',
                    time: 120_000,
                    type: 'OnPlayerLeft'
                }
            ]
        });

        const players =
            await gameLogRepository.getPlayersFromInstance('wrld_test:12345');

        expect(tauriMock.commands.appGameLogQuery).toHaveBeenCalledWith(
            {
                kind: 'playersFromInstanceRows',
                params: {
                    location: 'wrld_test:12345'
                }
            },
            null
        );
        expect(players.get('usr_ava')).toMatchObject({
            created_at: '2026-01-01T12:00:00.000Z',
            left_at: '2026-01-01T12:12:00.000Z',
            time: 540_000,
            count: 2
        });
    });

    describe('owner data scope', () => {
        afterEach(() => {
            resetOwnerScopeStores();
        });

        it('passes no owner argument for single-account users', async () => {
            seedOwnerScopeAccounts(['usr_self']);

            await gameLogRepository.getGamelogDatabase(10);
            await gameLogRepository.getPreviousInstancesByGroupId('grp_a');
            await gameLogRepository.getPreviousInstancesByWorldId({
                id: 'wrld_a'
            });
            await gameLogRepository.getPreviousInstancesByUserId({
                id: 'usr_a'
            });

            expect(tauriMock.commands.appGameLogQuery).toHaveBeenCalledWith(
                {
                    kind: 'recentDatabase',
                    params: {
                        dateOffset: expect.any(String),
                        maxTableSize: 10
                    }
                },
                null
            );
            expect(
                tauriMock.commands.appGameLogPreviousInstancesByGroupId
            ).toHaveBeenCalledWith('grp_a', null);
            expect(
                tauriMock.commands.appGameLogPreviousInstancesByWorldId
            ).toHaveBeenCalledWith('wrld_a', null);
            expect(
                tauriMock.commands.appInstanceHistoryQuery
            ).toHaveBeenCalledWith(
                {
                    userId: 'usr_a',
                    dateFrom: '',
                    dateTo: '',
                    limit: 0
                },
                null
            );
        });

        it('appends every account for the merged view', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);

            await gameLogRepository.getGamelogDatabase(10);
            await gameLogRepository.getPreviousInstancesByGroupId('grp_a');
            await gameLogRepository.getPreviousInstancesByWorldId({
                id: 'wrld_a'
            });
            await gameLogRepository.getPreviousInstancesByUserId({
                id: 'usr_a'
            });

            const merged = ['usr_self', 'usr_other'];
            expect(tauriMock.commands.appGameLogQuery).toHaveBeenCalledWith(
                {
                    kind: 'recentDatabase',
                    params: {
                        dateOffset: expect.any(String),
                        maxTableSize: 10
                    }
                },
                merged
            );
            expect(
                tauriMock.commands.appGameLogPreviousInstancesByGroupId
            ).toHaveBeenCalledWith('grp_a', merged);
            expect(
                tauriMock.commands.appGameLogPreviousInstancesByWorldId
            ).toHaveBeenCalledWith('wrld_a', merged);
            expect(
                tauriMock.commands.appInstanceHistoryQuery
            ).toHaveBeenCalledWith(
                {
                    userId: 'usr_a',
                    dateFrom: '',
                    dateTo: '',
                    limit: 0
                },
                merged
            );
        });

        it('appends only the focused account', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            focusOwnerScopeAccount('usr_other');

            await gameLogRepository.getPreviousInstancesByWorldId({
                id: 'wrld_a'
            });

            expect(
                tauriMock.commands.appGameLogPreviousInstancesByWorldId
            ).toHaveBeenCalledWith('wrld_a', ['usr_other']);
        });

        it('never sends an owner scope when the master toggle is off', async () => {
            seedOwnerScopeAccounts(['usr_self', 'usr_other']);
            useMultiAccountStore.getState().setEnabled(false);

            await gameLogRepository.getPreviousInstancesByWorldId({
                id: 'wrld_a'
            });

            expect(
                tauriMock.commands.appGameLogPreviousInstancesByWorldId
            ).toHaveBeenCalledWith('wrld_a', null);
        });
    });
});

describe('gameLogPersistenceRepository delete guard', () => {
    beforeEach(() => {
        tauriMock.commands.appGameLogEntryDelete.mockReset();
        tauriMock.commands.appGameLogEntryDelete.mockResolvedValue(undefined);
        tauriMock.commands.appGameLogInstanceDelete.mockReset();
        tauriMock.commands.appGameLogInstanceDelete.mockResolvedValue(
            undefined
        );
        tauriMock.commands.appGameLogInstanceDeleteByLocation.mockReset();
        tauriMock.commands.appGameLogInstanceDeleteByLocation.mockResolvedValue(
            undefined
        );
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('deletes for single-account users', async () => {
        await gameLogRepository.deleteGameLogEntry({
            type: 'VideoPlay',
            rowId: 1
        } as never);

        expect(tauriMock.commands.appGameLogEntryDelete).toHaveBeenCalled();
    });

    it('deletes when an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        await gameLogRepository.deleteGameLogEntry({
            type: 'VideoPlay',
            rowId: 1
        } as never);

        expect(tauriMock.commands.appGameLogEntryDelete).toHaveBeenCalled();
    });

    it('refuses to delete in aggregate mode', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            gameLogRepository.deleteGameLogEntry({
                type: 'VideoPlay',
                rowId: 1
            } as never)
        ).rejects.toThrow();
        expect(() =>
            gameLogRepository.deleteGameLogInstance({
                location: 'wrld_x:1',
                events: [1, 2]
            } as never)
        ).toThrow();
        expect(() =>
            gameLogRepository.deleteGameLogInstanceByInstanceId({
                location: 'wrld_x:1'
            } as never)
        ).toThrow();

        expect(tauriMock.commands.appGameLogEntryDelete).not.toHaveBeenCalled();
        expect(
            tauriMock.commands.appGameLogInstanceDelete
        ).not.toHaveBeenCalled();
        expect(
            tauriMock.commands.appGameLogInstanceDeleteByLocation
        ).not.toHaveBeenCalled();
    });
});
