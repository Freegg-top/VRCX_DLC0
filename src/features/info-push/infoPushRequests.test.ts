import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatInfoPushGet: vi.fn()
}));

const actingIdentityMocks = vi.hoisted(() => ({
    resolveActingUserId: vi.fn<() => string | undefined>()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));
vi.mock('@/services/actingIdentityService', () => actingIdentityMocks);

import { fetchInfoPushList } from './infoPushRequests';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

describe('fetchInfoPushList', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        actingIdentityMocks.resolveActingUserId.mockReturnValue(undefined);
        commandMocks.appVrchatInfoPushGet.mockResolvedValue(
            okResponse([
                {
                    id: 'ip_old',
                    tags: ['help-article'],
                    data: {},
                    isEnabled: true,
                    startDate: '2026-01-01T00:00:00.000Z'
                },
                {
                    id: 'ip_new',
                    tags: ['help-article'],
                    data: {},
                    isEnabled: true,
                    startDate: '2026-03-01T00:00:00.000Z'
                }
            ])
        );
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    it('sends the legacy require/include query and a null acting user by default', async () => {
        const rows = await fetchInfoPushList();

        expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledWith(
            {
                params: {
                    require: ['user-all'],
                    include: [
                        'help-article',
                        'quick-menu-banner',
                        'loading-screen-banners'
                    ]
                }
            },
            null
        );
        expect(rows.map((row) => row.id)).toEqual(['ip_new', 'ip_old']);
    });

    it('passes the focused account as the trailing acting user', async () => {
        actingIdentityMocks.resolveActingUserId.mockReturnValue('usr_other');

        await fetchInfoPushList();

        expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledWith(
            expect.anything(),
            'usr_other'
        );
    });

    it('keeps an explicit acting user when the caller passes one', async () => {
        await fetchInfoPushList('usr_explicit');

        expect(commandMocks.appVrchatInfoPushGet).toHaveBeenCalledWith(
            expect.anything(),
            'usr_explicit'
        );
    });

    it('rejects on a failed envelope', async () => {
        commandMocks.appVrchatInfoPushGet.mockResolvedValue({
            status: 401,
            data: JSON.stringify({ error: { message: 'expired' } })
        });

        await expect(fetchInfoPushList()).rejects.toThrow('expired');
    });

    it('returns an empty list for an empty payload', async () => {
        commandMocks.appVrchatInfoPushGet.mockResolvedValue(okResponse(null));

        await expect(fetchInfoPushList()).resolves.toEqual([]);
    });
});
