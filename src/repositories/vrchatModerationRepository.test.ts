import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useAccountScopeStore } from '@/state/accountScopeStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';

const mocks = vi.hoisted(() => ({
    appLocalModerationGet: vi.fn(),
    appLocalModerationList: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appLocalModerationGet: mocks.appLocalModerationGet,
        appLocalModerationList: mocks.appLocalModerationList
    }
}));

import vrchatModerationRepository from './vrchatModerationRepository';

function seedAccounts(focusedUserId: string | null) {
    useMultiAccountStore.setState({ enabled: true });
    useAccountRegistryStore.setState({
        accounts: [{ userId: 'usr_self' }, { userId: 'usr_other' }] as never,
        order: ['usr_self', 'usr_other']
    });
    useAccountScopeStore.setState({ focusedUserId });
}

describe('vrchatModerationRepository single-row query', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.appLocalModerationGet.mockResolvedValue({
            userId: 'usr_target',
            block: true,
            mute: false,
            updatedAt: '',
            displayName: 'Target'
        });
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.setState({ accounts: [], order: [] });
        useAccountScopeStore.setState({ focusedUserId: null });
    });

    it('reads the focused account row when an account is focused', async () => {
        seedAccounts('usr_other');

        await vrchatModerationRepository.getLocalModeration({
            ownerUserId: 'usr_self',
            userId: 'usr_target'
        });

        expect(mocks.appLocalModerationGet).toHaveBeenCalledWith(
            'usr_other',
            'usr_target'
        );
    });

    it('keeps the given owner for single-account users', async () => {
        await vrchatModerationRepository.getLocalModeration({
            ownerUserId: 'usr_self',
            userId: 'usr_target'
        });

        expect(mocks.appLocalModerationGet).toHaveBeenCalledWith(
            'usr_self',
            'usr_target'
        );
    });

    it('keeps the given owner in aggregate mode', async () => {
        seedAccounts(null);

        await vrchatModerationRepository.getLocalModeration({
            ownerUserId: 'usr_self',
            userId: 'usr_target'
        });

        expect(mocks.appLocalModerationGet).toHaveBeenCalledWith(
            'usr_self',
            'usr_target'
        );
    });
});
