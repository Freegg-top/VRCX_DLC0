import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatWorldTagsSet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    buildWorldTagsUpdateInput,
    createWorldTagsDraft
} from './setWorldTagsModel';
import { saveWorldTags } from './setWorldTagsService';

function createInput(worldId = 'wrld_test') {
    return buildWorldTagsUpdateInput({
        worldId,
        draft: createWorldTagsDraft(['author_tag_alpha'], []),
        existingTags: ['author_tag_alpha'],
        existingDisabledPropAbilities: []
    });
}

describe('setWorldTagsService', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.appVrchatWorldTagsSet.mockResolvedValue({
            tags: ['author_tag_alpha'],
            disabledPropAbilities: [],
            response: { status: 200, data: '{}' }
        });
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('sends the form on the main session and returns the written tags', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        const input = createInput();

        const result = await saveWorldTags(input);

        expect(commandMocks.appVrchatWorldTagsSet).toHaveBeenCalledWith(
            input,
            null
        );
        expect(result).toEqual({
            tags: ['author_tag_alpha'],
            disabledPropAbilities: []
        });
    });

    it('writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await saveWorldTags(createInput());

        expect(commandMocks.appVrchatWorldTagsSet).toHaveBeenCalledWith(
            expect.anything(),
            'usr_other'
        );
    });

    it('never writes while the aggregate view is locked', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(saveWorldTags(createInput())).rejects.toThrow(
            'accounts.aggregate.actions_locked'
        );
        expect(commandMocks.appVrchatWorldTagsSet).not.toHaveBeenCalled();
    });

    it('rejects a missing world id before touching the command', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await expect(saveWorldTags(createInput('   '))).rejects.toThrow(
            'World tags require a world id.'
        );
        expect(commandMocks.appVrchatWorldTagsSet).not.toHaveBeenCalled();
    });

    it('surfaces the backend error text for a non-2xx response', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatWorldTagsSet.mockResolvedValue({
            tags: [],
            disabledPropAbilities: [],
            response: {
                status: 403,
                data: JSON.stringify({
                    error: { message: 'You do not own this world' }
                })
            }
        });

        await expect(saveWorldTags(createInput())).rejects.toThrow(
            'You do not own this world'
        );
    });
});
