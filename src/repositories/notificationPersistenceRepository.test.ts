import { beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appNotificationListQuery: vi.fn()
}));

const configMocks = vi.hoisted(() => ({
    getInt: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));
vi.mock('./configRepository', () => ({ default: configMocks }));

import notificationPersistenceRepository from './notificationPersistenceRepository';

describe('notificationPersistenceRepository', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        configMocks.getInt.mockImplementation(
            async (key: string, fallback: number) =>
                key === 'maxTableSize_v2' ? 250 : fallback
        );
        commandMocks.appNotificationListQuery.mockResolvedValue({
            items: [],
            nextCursor: null,
            hasMore: false
        });
    });

    it('loads a fixed default page that ignores the table limit setting', async () => {
        commandMocks.appNotificationListQuery.mockResolvedValueOnce({
            items: [
                {
                    id: 'notification_1',
                    details: null,
                    data: 'invalid',
                    responses: [{ type: 'accept' }, null, 'invalid']
                }
            ],
            nextCursor: null,
            hasMore: false
        });

        await expect(
            notificationPersistenceRepository.queryNotifications({
                userId: ' usr_1 '
            })
        ).resolves.toEqual([
            {
                id: 'notification_1',
                details: {},
                data: {},
                responses: [{ type: 'accept' }]
            }
        ]);
        expect(commandMocks.appNotificationListQuery).toHaveBeenCalledWith({
            userId: 'usr_1',
            search: '',
            filters: [],
            perTableLimit: 1000,
            limit: 500,
            includeUnseen: true,
            cursor: null
        });
        expect(configMocks.getInt).not.toHaveBeenCalled();
    });

    it('continues after a cursor without expanding unseen rows', async () => {
        const cursor = { createdAt: '2026-09-01T00:00:00Z', id: 'not_1' };

        await notificationPersistenceRepository.queryNotifications({
            userId: 'usr_1',
            cursor,
            limit: 100
        });

        expect(commandMocks.appNotificationListQuery).toHaveBeenCalledWith({
            userId: 'usr_1',
            search: '',
            filters: [],
            perTableLimit: 200,
            limit: 100,
            includeUnseen: false,
            cursor
        });
    });

    it('uses the search limit and disables unseen expansion for filtered queries', async () => {
        configMocks.getInt.mockImplementation(async (key: string) =>
            key === 'searchLimit' ? 1200 : 250
        );

        await notificationPersistenceRepository.queryNotifications({
            userId: 'usr_1',
            search: ' sender ',
            filters: [' invite ', '']
        });

        expect(commandMocks.appNotificationListQuery).toHaveBeenCalledWith({
            userId: 'usr_1',
            search: 'sender',
            filters: ['invite'],
            perTableLimit: 1200,
            limit: 1200,
            includeUnseen: false,
            cursor: null
        });
    });

    it('skips list IPC when no current user id is available', async () => {
        await expect(
            notificationPersistenceRepository.queryNotifications({
                userId: ' '
            })
        ).resolves.toEqual([]);
        await expect(
            notificationPersistenceRepository.queryNotificationsPage({
                userId: ' '
            })
        ).resolves.toEqual({ items: [], nextCursor: null, hasMore: false });
        expect(configMocks.getInt).not.toHaveBeenCalled();
        expect(commandMocks.appNotificationListQuery).not.toHaveBeenCalled();
    });

    it('returns the backend page with the cursor kept verbatim', async () => {
        const nextCursor = {
            createdAt: '2026-09-01T00:00:00Z',
            id: 'not_1',
            ownerUserId: 'usr_other'
        };
        commandMocks.appNotificationListQuery.mockResolvedValueOnce({
            items: [
                {
                    id: 'notification_1',
                    details: null,
                    data: null,
                    responses: null,
                    ownerUserId: 'usr_other'
                }
            ],
            nextCursor,
            hasMore: true
        });

        await expect(
            notificationPersistenceRepository.queryNotificationsPage({
                userId: 'usr_1',
                ownerUserIds: [' usr_1 ', 'usr_other', ''],
                limit: 100
            })
        ).resolves.toEqual({
            items: [
                {
                    id: 'notification_1',
                    details: {},
                    data: {},
                    responses: [],
                    ownerUserId: 'usr_other'
                }
            ],
            // 游标原样带回（含 ownerUserId），翻页时原样回传。
            nextCursor,
            hasMore: true
        });
        expect(commandMocks.appNotificationListQuery).toHaveBeenCalledWith({
            userId: 'usr_1',
            search: '',
            filters: [],
            perTableLimit: 200,
            limit: 100,
            includeUnseen: true,
            cursor: null,
            ownerUserIds: ['usr_1', 'usr_other']
        });
    });

    it('omits the account scope for a single-account query', async () => {
        await notificationPersistenceRepository.queryNotificationsPage({
            userId: 'usr_1',
            ownerUserIds: [],
            limit: 500
        });

        expect(
            commandMocks.appNotificationListQuery.mock.calls[0]?.[0]
        ).not.toHaveProperty('ownerUserIds');
    });
});
