import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useMobileSearchStore } from '../state/mobileSearchStore';

const appVrchatSearchUsersGet = vi.fn();
const appVrchatSearchWorldsGet = vi.fn();
const appVrchatSearchGroupsGet = vi.fn();

vi.mock('../bindings', () => ({
    commands: {
        appVrchatSearchUsersGet: (...args: unknown[]) =>
            appVrchatSearchUsersGet(...args),
        appVrchatSearchWorldsGet: (...args: unknown[]) =>
            appVrchatSearchWorldsGet(...args),
        appVrchatSearchGroupsGet: (...args: unknown[]) =>
            appVrchatSearchGroupsGet(...args)
    }
}));

const { loadMoreMobileSearchResults, runMobileSearch, setMobileSearchTab } =
    await import('./searchController');

function ok(data: unknown) {
    return { status: 200, data: JSON.stringify(data) };
}

describe('searchController', () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        appVrchatSearchUsersGet.mockReset();
        appVrchatSearchWorldsGet.mockReset();
        appVrchatSearchGroupsGet.mockReset();
        useMobileSearchStore.getState().reset();
    });

    it('does not call the backend for a too short query', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        await runMobileSearch('a');
        expect(useMobileSearchStore.getState().status).toBe('idle');
        expect(appVrchatSearchUsersGet).not.toHaveBeenCalled();
    });

    it('falls back to the host-unavailable state without a Tauri host', async () => {
        await runMobileSearch('alice');
        expect(useMobileSearchStore.getState().status).toBe('host-unavailable');
        expect(appVrchatSearchUsersGet).not.toHaveBeenCalled();
    });

    it('searches users and normalizes the rows', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appVrchatSearchUsersGet.mockResolvedValue(
            ok([{ id: 'usr_a', displayName: 'Alice', username: 'alice' }])
        );

        await runMobileSearch('alice');

        expect(appVrchatSearchUsersGet).toHaveBeenCalledWith({
            params: expect.objectContaining({
                search: 'alice',
                n: 20,
                offset: 0,
                customFields: 'displayName',
                sort: 'relevance'
            })
        });
        const state = useMobileSearchStore.getState();
        expect(state.status).toBe('ready');
        expect(state.results).toHaveLength(1);
        expect(state.results[0]).toMatchObject({ kind: 'user', id: 'usr_a' });
        expect(state.hasMore).toBe(false);
    });

    it('re-runs the same query when the tab changes', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appVrchatSearchUsersGet.mockResolvedValue(ok([]));
        appVrchatSearchWorldsGet.mockResolvedValue(
            ok([{ id: 'wrld_a', name: 'World' }])
        );

        await runMobileSearch('alice');
        setMobileSearchTab('world');
        await vi.waitFor(() => {
            expect(appVrchatSearchWorldsGet).toHaveBeenCalled();
            expect(useMobileSearchStore.getState().results[0]?.kind).toBe(
                'world'
            );
        });

        expect(appVrchatSearchWorldsGet).toHaveBeenCalledWith({
            params: expect.objectContaining({
                search: 'alice',
                sort: 'relevance',
                tag: 'system_approved'
            }),
            option: null
        });
        expect(useMobileSearchStore.getState().results[0]?.kind).toBe('world');
    });

    it('pages with offset and skips duplicate ids', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appVrchatSearchUsersGet.mockResolvedValueOnce(
            ok(
                Array.from({ length: 20 }, (_, index) => ({
                    id: `usr_${index}`,
                    displayName: `User ${index}`
                }))
            )
        );
        await runMobileSearch('alice');
        expect(useMobileSearchStore.getState().hasMore).toBe(true);

        appVrchatSearchUsersGet.mockResolvedValueOnce(
            ok([
                { id: 'usr_19', displayName: 'User 19' },
                { id: 'usr_20', displayName: 'User 20' }
            ])
        );
        await loadMoreMobileSearchResults();

        expect(appVrchatSearchUsersGet).toHaveBeenLastCalledWith({
            params: expect.objectContaining({ offset: 20 })
        });
        const state = useMobileSearchStore.getState();
        expect(state.results).toHaveLength(21);
        expect(state.hasMore).toBe(false);
    });

    it('surfaces VRChat errors', async () => {
        vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
        appVrchatSearchUsersGet.mockResolvedValue({
            status: 429,
            data: JSON.stringify({ error: { message: 'slow down' } })
        });

        await runMobileSearch('alice');

        const state = useMobileSearchStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('slow down');
    });
});
