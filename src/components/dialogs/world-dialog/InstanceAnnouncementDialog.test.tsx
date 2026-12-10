// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatInstanceAnnounce: vi.fn()
}));

const mocks = vi.hoisted(() => ({
    getFileList: vi.fn(),
    uploadGalleryImage: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/repositories/vrchatMediaRepository', () => ({
    default: {
        getFileList: mocks.getFileList,
        uploadGalleryImage: mocks.uploadGalleryImage
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd }
}));

vi.mock('@/services/entityMediaService', () => ({
    convertFileUrlToImageUrl: (url: string) => url,
    userImage: () => ''
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T,>(
        selector: (state: { auth: { currentUserSnapshot: null } }) => T
    ): T => selector({ auth: { currentUserSnapshot: null } })
}));

import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { InstanceAnnouncementDialog } from './InstanceAnnouncementDialog';

const LOCATION = 'wrld_a:12345~region(us)~group(grp_a)';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function renderDialog(
    overrides: Partial<
        React.ComponentProps<typeof InstanceAnnouncementDialog>
    > = {}
) {
    const onOpenChange = vi.fn();
    const onSent = vi.fn();
    render(
        <InstanceAnnouncementDialog
            open
            location={LOCATION}
            onOpenChange={onOpenChange}
            onSent={onSent}
            {...overrides}
        />
    );
    return { onOpenChange, onSent };
}

describe('InstanceAnnouncementDialog', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        seedOwnerScopeAccounts(['usr_self']);
        commandMocks.appVrchatInstanceAnnounce.mockResolvedValue(
            okResponse({ success: true })
        );
        mocks.getFileList.mockResolvedValue({ json: [] });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('keeps the send button disabled until the message is filled in', async () => {
        const user = userEvent.setup();
        renderDialog();

        const submit = screen.getByTestId('instance-announcement-submit');
        expect(submit).toHaveProperty('disabled', true);

        const message = screen.getByLabelText(
            'dialog.instance_announcement.message'
        );
        await user.type(message, '   ');
        expect(submit).toHaveProperty('disabled', true);

        await user.type(message, 'hello');
        expect(submit).toHaveProperty('disabled', false);
        expect(commandMocks.appVrchatInstanceAnnounce).not.toHaveBeenCalled();
    });

    it('sends the trimmed message and omits the default title', async () => {
        const user = userEvent.setup();
        const { onOpenChange, onSent } = renderDialog();

        await user.type(
            screen.getByLabelText('dialog.instance_announcement.message'),
            '  hello room  '
        );
        await user.click(screen.getByTestId('instance-announcement-submit'));

        await waitFor(() => {
            expect(commandMocks.appVrchatInstanceAnnounce).toHaveBeenCalledWith(
                { location: LOCATION, params: { message: 'hello room' } },
                null
            );
        });
        expect(mocks.toastAdd).toHaveBeenCalledWith({
            type: 'success',
            title: 'message.instance.announcement_sent'
        });
        expect(onSent).toHaveBeenCalledTimes(1);
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('sends the title when the user typed one', async () => {
        const user = userEvent.setup();
        renderDialog();

        await user.type(
            screen.getByLabelText('dialog.instance_announcement.title'),
            '  Party time '
        );
        await user.type(
            screen.getByLabelText('dialog.instance_announcement.message'),
            'hello'
        );
        await user.click(screen.getByTestId('instance-announcement-submit'));

        await waitFor(() => {
            expect(commandMocks.appVrchatInstanceAnnounce).toHaveBeenCalledWith(
                {
                    location: LOCATION,
                    params: { title: 'Party time', message: 'hello' }
                },
                null
            );
        });
    });

    it('attaches the gallery image picked by the user', async () => {
        const user = userEvent.setup();
        mocks.getFileList.mockResolvedValue({
            json: [
                {
                    id: 'file_1',
                    name: 'Poster',
                    versions: [
                        { version: 1, file: { url: 'https://x/1' } },
                        { version: 4, file: { url: 'https://x/4' } }
                    ]
                }
            ]
        });
        renderDialog();

        await user.click(
            screen.getByRole('button', {
                name: 'dialog.instance_announcement.select_image'
            })
        );
        await waitFor(() => {
            expect(mocks.getFileList).toHaveBeenCalledWith({
                n: 100,
                tag: 'gallery'
            });
        });
        await user.click(await screen.findByRole('button', { name: 'Poster' }));

        await user.type(
            screen.getByLabelText('dialog.instance_announcement.message'),
            'hello'
        );
        await user.click(screen.getByTestId('instance-announcement-submit'));

        await waitFor(() => {
            expect(commandMocks.appVrchatInstanceAnnounce).toHaveBeenCalledWith(
                {
                    location: LOCATION,
                    params: {
                        message: 'hello',
                        imageId: 'file_1',
                        imageVersion: 4
                    }
                },
                null
            );
        });
    });

    it('locks sending in the aggregate view', async () => {
        const user = userEvent.setup();
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        renderDialog();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        expect(
            screen.getByTestId('instance-announcement-submit')
        ).toHaveProperty('disabled', true);

        await user.type(
            screen.getByLabelText('dialog.instance_announcement.message'),
            'hello'
        );
        expect(
            screen.getByTestId('instance-announcement-submit')
        ).toHaveProperty('disabled', true);
        expect(commandMocks.appVrchatInstanceAnnounce).not.toHaveBeenCalled();
    });

    it('sends as the focused account', async () => {
        const user = userEvent.setup();
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');
        renderDialog();

        await user.type(
            screen.getByLabelText('dialog.instance_announcement.message'),
            'hello'
        );
        await user.click(screen.getByTestId('instance-announcement-submit'));

        await waitFor(() => {
            expect(commandMocks.appVrchatInstanceAnnounce).toHaveBeenCalledWith(
                { location: LOCATION, params: { message: 'hello' } },
                'usr_other'
            );
        });
    });

    it('shows the backend error text when sending fails', async () => {
        const user = userEvent.setup();
        commandMocks.appVrchatInstanceAnnounce.mockResolvedValue({
            status: 403,
            data: JSON.stringify({
                error: { message: 'You are not in this instance' }
            })
        });
        const { onSent } = renderDialog();

        await user.type(
            screen.getByLabelText('dialog.instance_announcement.message'),
            'hello'
        );
        await user.click(screen.getByTestId('instance-announcement-submit'));

        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledWith({
                type: 'error',
                title: 'You are not in this instance'
            });
        });
        expect(onSent).not.toHaveBeenCalled();
    });
});
