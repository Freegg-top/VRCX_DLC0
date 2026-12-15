// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appFileMetadataGet: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFileMetadataGet: mocks.appFileMetadataGet
    }
}));

import { UserDialogProfileBackgroundProvider } from './UserDialogInfoCard';
import {
    UserDialogCurrentAvatarCard,
    UserDialogRepresentedGroupCard
} from './UserDialogRailCards';

afterEach(cleanup);

describe('UserDialogCurrentAvatarCard', () => {
    it('infers the avatar from the profile icon and opens the preview', async () => {
        mocks.appFileMetadataGet.mockResolvedValue({
            avatarName: 'Cool Avatar',
            ownerId: 'usr_owner'
        });
        const onOpenImagePreview = vi.fn();

        render(
            <UserDialogCurrentAvatarCard
                profile={{
                    id: 'usr_target',
                    iconUrl: 'https://api.vrchat.cloud/api/1/file/file_icon/1',
                    currentAvatarTags: ['content_avatar', 'content_pet']
                }}
                currentAvatarDisplayName=""
                isCurrentUser={false}
                onOpenImagePreview={onOpenImagePreview}
            />
        );

        expect(await screen.findByText('Cool Avatar')).toBeTruthy();
        expect(screen.getByText('avatar, pet')).toBeTruthy();
        expect(
            screen.queryByText('dialog.user.info.icon_hides_avatar')
        ).toBeNull();

        fireEvent.click(screen.getAllByRole('button')[1]);
        expect(onOpenImagePreview).toHaveBeenCalledOnce();
    });

    it('shows a dash with the inference hint when no avatar image resolves', () => {
        render(
            <UserDialogCurrentAvatarCard
                profile={{ id: 'usr_target' }}
                currentAvatarDisplayName=""
                isCurrentUser={false}
                onOpenImagePreview={vi.fn()}
            />
        );

        expect(screen.getByText('—')).toBeTruthy();
        expect(screen.getByText('dialog.user.info.avatar_info')).toBeTruthy();
        expect(mocks.appFileMetadataGet).not.toHaveBeenCalled();
    });

    it('uses the current avatar of the signed-in user', () => {
        render(
            <UserDialogCurrentAvatarCard
                profile={{
                    id: 'usr_self',
                    currentAvatarImageUrl:
                        'https://api.vrchat.cloud/api/1/file/file_self/1',
                    currentAvatarTags: ['content_avatar']
                }}
                currentAvatarDisplayName="My Avatar"
                isCurrentUser
                onOpenImagePreview={vi.fn()}
            />
        );

        expect(screen.getByText('My Avatar')).toBeTruthy();
        expect(mocks.appFileMetadataGet).not.toHaveBeenCalled();
    });
});

describe('UserDialogRepresentedGroupCard', () => {
    it('shows a dash when no group is represented', () => {
        render(
            <UserDialogRepresentedGroupCard
                profileId="usr_target"
                representedGroup={null}
                representedGroupStatus="ready"
                openGroupDialog={vi.fn()}
                onOpenImagePreview={vi.fn()}
            />
        );

        expect(
            screen.getByText('dialog.user.info.represented_group')
        ).toBeTruthy();
        expect(screen.getByText('—')).toBeTruthy();
    });

    it('lists the represented group and opens the group dialog', () => {
        const openGroupDialog = vi.fn();
        render(
            <UserDialogRepresentedGroupCard
                profileId="usr_target"
                representedGroup={{
                    groupId: 'grp_1',
                    name: 'Group One',
                    ownerId: 'usr_target',
                    memberCount: 42,
                    isRepresenting: true
                }}
                representedGroupStatus="ready"
                openGroupDialog={openGroupDialog}
                onOpenImagePreview={vi.fn()}
            />
        );

        expect(screen.getByText('Group One')).toBeTruthy();
        expect(screen.getByText('(42)')).toBeTruthy();
        expect(screen.getByRole('img')).toBeTruthy();

        fireEvent.click(screen.getByText('Group One'));
        expect(openGroupDialog).toHaveBeenCalledWith(
            expect.objectContaining({ groupId: 'grp_1' })
        );
    });
});

describe('左栏卡片底色', () => {
    function renderAvatarCard() {
        return render(
            <UserDialogCurrentAvatarCard
                profile={{ id: 'usr_target' }}
                currentAvatarDisplayName=""
                isCurrentUser={false}
                onOpenImagePreview={vi.fn()}
            />
        );
    }

    function cardClassName(container: HTMLElement) {
        return (
            container.querySelector<HTMLElement>('[data-slot="card"]')
                ?.className || ''
        );
    }

    it('keeps the 40% card surface without a profile background', () => {
        const { container } = renderAvatarCard();

        expect(cardClassName(container)).toContain('bg-card/40');
    });

    it('uses the 80% card surface while a profile background is active', () => {
        const { container } = render(
            <UserDialogProfileBackgroundProvider active>
                <UserDialogCurrentAvatarCard
                    profile={{ id: 'usr_target' }}
                    currentAvatarDisplayName=""
                    isCurrentUser={false}
                    onOpenImagePreview={vi.fn()}
                />
            </UserDialogProfileBackgroundProvider>
        );

        expect(cardClassName(container)).toContain('bg-card/80');
    });
});
