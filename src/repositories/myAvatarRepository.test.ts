import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appMyAvatarsGet: vi.fn(),
    appMyAvatarByIdGet: vi.fn(),
    appVrchatAvatarStylesGet: vi.fn(),
    appAvatarTagsPatch: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({ commands: commandMocks }));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import myAvatarRepository from './myAvatarRepository';

describe('myAvatarRepository reads', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        commandMocks.appMyAvatarsGet.mockResolvedValue([
            { id: 'avtr_1' },
            null
        ]);
        commandMocks.appMyAvatarByIdGet.mockResolvedValue({ id: 'avtr_1' });
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('reads own avatars through the main session without an acting field', async () => {
        await expect(
            myAvatarRepository.getMyAvatars({
                currentAvatarId: 'avtr_current',
                previousAvatarSwapTime: 20
            })
        ).resolves.toEqual([{ id: 'avtr_1' }]);

        expect(commandMocks.appMyAvatarsGet).toHaveBeenCalledWith({
            currentAvatarId: 'avtr_current',
            previousAvatarSwapTime: 20
        });
    });

    it('reads own avatars as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await myAvatarRepository.getMyAvatars({
            currentAvatarId: '',
            previousAvatarSwapTime: 0
        });

        expect(commandMocks.appMyAvatarsGet).toHaveBeenCalledWith({
            currentAvatarId: '',
            previousAvatarSwapTime: 0,
            actingUserId: 'usr_other'
        });
    });

    it('reads a single own avatar as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await expect(
            myAvatarRepository.getMyAvatarById({ avatarId: ' avtr_1 ' })
        ).resolves.toEqual({ id: 'avtr_1' });

        expect(commandMocks.appMyAvatarByIdGet).toHaveBeenCalledWith({
            avatarId: 'avtr_1',
            actingUserId: 'usr_other'
        });
    });

    it('still rejects a blank avatar id before invoking the command', async () => {
        await expect(
            myAvatarRepository.getMyAvatarById({ avatarId: '  ' })
        ).rejects.toThrow('requires an avatar id');
        expect(commandMocks.appMyAvatarByIdGet).not.toHaveBeenCalled();
    });
});
