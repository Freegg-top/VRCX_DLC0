import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    bumpRevision: vi.fn(),
    markOwnerPending: vi.fn(),
    syncShellNotificationDot: vi.fn(),
    friendLogNotificationDot: true,
    currentUserId: 'usr_self'
}));

vi.mock('@/state/friendLogStore', () => ({
    normalizeFriendLogOwnerUserId: (value: unknown) =>
        typeof value === 'string' ? value.trim() : '',
    useFriendLogStore: {
        getState: () => ({
            bumpRevision: mocks.bumpRevision,
            markOwnerPending: mocks.markOwnerPending
        })
    }
}));

vi.mock('@/state/preferencesStore', () => ({
    usePreferencesStore: {
        getState: () => ({
            friendLogNotificationDot: mocks.friendLogNotificationDot
        })
    }
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: {
        getState: () => ({
            auth: { currentUserId: mocks.currentUserId }
        })
    }
}));

vi.mock('@/services/shellNotificationDotService', () => ({
    syncShellNotificationDot: mocks.syncShellNotificationDot
}));

import { signalFriendLogChanged } from './friendLogMutationService';

describe('signalFriendLogChanged', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.friendLogNotificationDot = true;
        mocks.currentUserId = 'usr_self';
    });

    it('records the pending account the signal carries and shows the dot by default', () => {
        signalFriendLogChanged('usr_other');

        expect(mocks.bumpRevision).toHaveBeenCalledOnce();
        expect(mocks.markOwnerPending).toHaveBeenCalledWith('usr_other');
        expect(mocks.syncShellNotificationDot).toHaveBeenCalledOnce();
    });

    it('falls back to the active account when the signal carries no owner', () => {
        signalFriendLogChanged();

        expect(mocks.bumpRevision).toHaveBeenCalledOnce();
        expect(mocks.markOwnerPending).toHaveBeenCalledWith('usr_self');
    });

    it('keeps the Friend Log fresh without recording a dot when disabled', () => {
        mocks.friendLogNotificationDot = false;

        signalFriendLogChanged('usr_other');

        expect(mocks.bumpRevision).toHaveBeenCalledOnce();
        expect(mocks.markOwnerPending).not.toHaveBeenCalled();
        expect(mocks.syncShellNotificationDot).not.toHaveBeenCalled();
    });

    it('bumps the revision without recording an unattributable change', () => {
        mocks.currentUserId = '';

        signalFriendLogChanged('   ');

        expect(mocks.bumpRevision).toHaveBeenCalledOnce();
        expect(mocks.markOwnerPending).not.toHaveBeenCalled();
    });
});
