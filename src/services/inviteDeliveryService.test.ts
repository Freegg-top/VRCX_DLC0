import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appInstanceInviteBatch: vi.fn(),
    appNotificationInstanceInviteSend: vi.fn(),
    sendRequestInvite: vi.fn(),
    sendRequestInvitePhoto: vi.fn(),
    sendBoop: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appInstanceInviteBatch: mocks.appInstanceInviteBatch,
        appNotificationInstanceInviteSend:
            mocks.appNotificationInstanceInviteSend
    }
}));

vi.mock('@/repositories/notificationPersistenceRepository', () => ({
    default: {
        sendRequestInvite: mocks.sendRequestInvite,
        sendRequestInvitePhoto: mocks.sendRequestInvitePhoto,
        sendBoop: mocks.sendBoop
    }
}));

import {
    sendBoopToUser,
    sendInviteToLocation,
    sendInvitesToLocation,
    sendRequestInviteToUser
} from './inviteDeliveryService';

describe('inviteDeliveryService', () => {
    beforeEach(() => {
        mocks.appInstanceInviteBatch.mockReset();
        mocks.appNotificationInstanceInviteSend.mockReset();
        mocks.sendRequestInvite.mockReset();
        mocks.sendRequestInvitePhoto.mockReset();
        mocks.sendBoop.mockReset();
    });

    it('normalizes and sends one backend batch request', async () => {
        const result = {
            total: 2,
            succeeded: 1,
            failed: 1,
            items: []
        };
        mocks.appInstanceInviteBatch.mockResolvedValue(result);

        await expect(
            sendInvitesToLocation({
                receiverUserIds: [' usr_a ', '', 'usr_b'],
                location: ' wrld_test:12345 ',
                shortName: ' token ',
                worldName: ' Test World '
            })
        ).resolves.toBe(result);

        expect(mocks.appInstanceInviteBatch).toHaveBeenCalledOnce();
        expect(mocks.appInstanceInviteBatch).toHaveBeenCalledWith({
            receiverUserIds: ['usr_a', 'usr_b'],
            location: 'wrld_test:12345',
            shortName: 'token',
            worldName: 'Test World'
        });
    });

    it('delegates single-invite world resolution and optional fields to the backend', async () => {
        const result = {
            status: 'applied',
            expiredIds: [],
            sentPhoto: false,
            remoteError: null,
            localError: null
        };
        mocks.appNotificationInstanceInviteSend.mockResolvedValue(result);

        await expect(
            sendInviteToLocation({
                receiverUserId: ' usr_receiver ',
                instanceId: ' wrld_test:12345 ',
                worldId: ' wrld_test ',
                messageSlot: 3,
                rsvp: true
            })
        ).resolves.toBe(result);

        expect(mocks.appNotificationInstanceInviteSend).toHaveBeenCalledWith({
            receiverUserId: 'usr_receiver',
            instanceId: 'wrld_test:12345',
            worldId: 'wrld_test',
            worldName: '',
            messageSlot: 3,
            imageData: '',
            rsvp: true
        });
    });

    // —— 动作身份透传（actingUserId）——
    it('omits actingUserId by default so the main session path is unchanged', async () => {
        mocks.appNotificationInstanceInviteSend.mockResolvedValue({
            status: 'applied',
            expiredIds: [],
            sentPhoto: false,
            remoteError: null,
            localError: null
        });

        await sendInviteToLocation({
            receiverUserId: 'usr_receiver',
            instanceId: 'wrld_test:12345',
            worldId: 'wrld_test',
            rsvp: true
        });
        await sendRequestInviteToUser({ receiverUserId: 'usr_receiver' });
        await sendBoopToUser({ userId: 'usr_receiver' });

        expect(
            mocks.appNotificationInstanceInviteSend.mock.calls[0]?.[0]
        ).not.toHaveProperty('actingUserId');
        expect(mocks.sendRequestInvite).toHaveBeenCalledWith({
            receiverUserId: 'usr_receiver',
            params: {}
        });
        expect(mocks.sendBoop).toHaveBeenCalledWith({
            userId: 'usr_receiver',
            emojiId: '',
            inventoryItemId: ''
        });
    });

    it('passes actingUserId through to every action wrapper', async () => {
        mocks.appNotificationInstanceInviteSend.mockResolvedValue({
            status: 'applied',
            expiredIds: [],
            sentPhoto: false,
            remoteError: null,
            localError: null
        });

        await sendInviteToLocation({
            receiverUserId: 'usr_receiver',
            instanceId: 'wrld_test:12345',
            worldId: 'wrld_test',
            rsvp: true,
            actingUserId: 'usr_other'
        });
        await sendRequestInviteToUser({
            receiverUserId: 'usr_receiver',
            requestSlot: 2,
            actingUserId: 'usr_other'
        });
        await sendRequestInviteToUser({
            receiverUserId: 'usr_receiver',
            imageData: ' data:image/png;base64,xxx ',
            actingUserId: 'usr_other'
        });
        await sendBoopToUser({
            userId: 'usr_receiver',
            actingUserId: 'usr_other'
        });

        expect(mocks.appNotificationInstanceInviteSend).toHaveBeenCalledWith(
            expect.objectContaining({ actingUserId: 'usr_other' })
        );
        expect(mocks.sendRequestInvite).toHaveBeenCalledWith({
            receiverUserId: 'usr_receiver',
            params: { requestSlot: 2 },
            actingUserId: 'usr_other'
        });
        expect(mocks.sendRequestInvitePhoto).toHaveBeenCalledWith({
            receiverUserId: 'usr_receiver',
            params: {},
            imageData: 'data:image/png;base64,xxx',
            actingUserId: 'usr_other'
        });
        expect(mocks.sendBoop).toHaveBeenCalledWith({
            userId: 'usr_receiver',
            emojiId: '',
            inventoryItemId: '',
            actingUserId: 'usr_other'
        });
    });
});
