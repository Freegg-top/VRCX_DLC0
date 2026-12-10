import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

const commandMocks = vi.hoisted(() => ({
    appVrchatSearchWorldsGet: vi.fn(),
    appVrchatSearchUsersGet: vi.fn(),
    appVrchatSearchGroupsGet: vi.fn(),
    appVrchatSearchGroupsStrictGet: vi.fn(),
    appVrchatSearchInstanceShortNameGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

import vrchatSearchRepository from './vrchatSearchRepository';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

describe('vrchatSearchRepository acting identity', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        for (const command of Object.values(commandMocks)) {
            command.mockResolvedValue(okResponse([]));
        }
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.example.test/api/1'
            }
        }));
    });

    it('omits actingUserId for single-account users', async () => {
        await vrchatSearchRepository.getUsers({ search: 'maple' });
        await vrchatSearchRepository.getGroups({ query: 'maple' });
        await vrchatSearchRepository.getGroupsStrictSearch({ query: 'maple' });
        await vrchatSearchRepository.getWorlds({ search: 'maple' }, 'active');
        await vrchatSearchRepository.getWorldById('wrld_a');

        expect(commandMocks.appVrchatSearchUsersGet).toHaveBeenCalledWith({
            params: { search: 'maple' }
        });
        expect(commandMocks.appVrchatSearchGroupsGet).toHaveBeenCalledWith({
            params: { query: 'maple' }
        });
        expect(
            commandMocks.appVrchatSearchGroupsStrictGet
        ).toHaveBeenCalledWith({
            params: { query: 'maple' }
        });
        expect(commandMocks.appVrchatSearchWorldsGet).toHaveBeenNthCalledWith(
            1,
            { params: { search: 'maple' }, option: 'active' }
        );
        expect(commandMocks.appVrchatSearchWorldsGet).toHaveBeenNthCalledWith(
            2,
            { params: {}, option: 'wrld_a' }
        );
    });

    it('omits actingUserId when the focused account is the session account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');

        await vrchatSearchRepository.getUsers({ search: 'maple' });

        expect(commandMocks.appVrchatSearchUsersGet).toHaveBeenCalledWith({
            params: { search: 'maple' }
        });
    });

    it('searches as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        await vrchatSearchRepository.getUsers({ search: 'maple' });
        await vrchatSearchRepository.getGroups({ query: 'maple' });
        await vrchatSearchRepository.getGroupsStrictSearch({ query: 'maple' });
        await vrchatSearchRepository.getWorlds({ search: 'maple' }, 'active');
        await vrchatSearchRepository.getWorldById('wrld_a');

        expect(commandMocks.appVrchatSearchUsersGet).toHaveBeenCalledWith({
            params: { search: 'maple' },
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatSearchGroupsGet).toHaveBeenCalledWith({
            params: { query: 'maple' },
            actingUserId: 'usr_other'
        });
        expect(
            commandMocks.appVrchatSearchGroupsStrictGet
        ).toHaveBeenCalledWith({
            params: { query: 'maple' },
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatSearchWorldsGet).toHaveBeenNthCalledWith(
            1,
            {
                params: { search: 'maple' },
                option: 'active',
                actingUserId: 'usr_other'
            }
        );
        expect(commandMocks.appVrchatSearchWorldsGet).toHaveBeenNthCalledWith(
            2,
            { params: {}, option: 'wrld_a', actingUserId: 'usr_other' }
        );
    });
});
