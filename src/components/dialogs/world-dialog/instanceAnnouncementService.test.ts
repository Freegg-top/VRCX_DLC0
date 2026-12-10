import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatInstanceAnnounce: vi.fn()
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

import { sendInstanceAnnouncement } from './instanceAnnouncementService';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

describe('instanceAnnouncementService', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        commandMocks.appVrchatInstanceAnnounce.mockResolvedValue(
            okResponse({ success: true })
        );
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('sends the announcement on the main session', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await sendInstanceAnnouncement({
            location: 'wrld_a:12345~region(us)',
            params: { message: 'hello' }
        });

        expect(commandMocks.appVrchatInstanceAnnounce).toHaveBeenCalledWith(
            {
                location: 'wrld_a:12345~region(us)',
                params: { message: 'hello' }
            },
            null
        );
    });

    it('sends the announcement as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await sendInstanceAnnouncement({
            location: 'wrld_a:12345',
            params: {
                title: 'Party',
                message: 'hello',
                imageId: 'file_1',
                imageVersion: 2
            }
        });

        expect(commandMocks.appVrchatInstanceAnnounce).toHaveBeenCalledWith(
            {
                location: 'wrld_a:12345',
                params: {
                    title: 'Party',
                    message: 'hello',
                    imageId: 'file_1',
                    imageVersion: 2
                }
            },
            'usr_other'
        );
    });

    it('never sends while the aggregate view is locked', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        await expect(
            sendInstanceAnnouncement({
                location: 'wrld_a:12345',
                params: { message: 'hello' }
            })
        ).rejects.toThrow('accounts.aggregate.actions_locked');
        expect(commandMocks.appVrchatInstanceAnnounce).not.toHaveBeenCalled();
    });

    it('rejects an empty location before touching the command', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await expect(
            sendInstanceAnnouncement({
                location: '   ',
                params: { message: 'hello' }
            })
        ).rejects.toThrow('Instance announcement requires a location.');
        expect(commandMocks.appVrchatInstanceAnnounce).not.toHaveBeenCalled();
    });

    it('surfaces the backend error text', async () => {
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatInstanceAnnounce.mockResolvedValue({
            status: 400,
            data: JSON.stringify({
                error: { message: 'message is required' }
            })
        });

        await expect(
            sendInstanceAnnouncement({
                location: 'wrld_a:12345',
                params: { message: '' }
            })
        ).rejects.toThrow('message is required');
    });
});
