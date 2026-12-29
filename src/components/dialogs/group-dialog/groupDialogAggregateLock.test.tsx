// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appSavedGroupFavoritesGet: vi.fn(),
    appVrchatGroupInviteSend: vi.fn(),
    appVrchatGroupRepresentationSet: vi.fn(),
    appVrchatGroupMemberPropsSet: vi.fn(),
    appVrchatGroupJoin: vi.fn(),
    appVrchatGroupLeave: vi.fn(),
    appVrchatGroupRequestCancel: vi.fn(),
    appVrchatGroupBlock: vi.fn(),
    appVrchatGroupUnblock: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: vi.fn() }
}));

vi.mock('@/components/dialogs/group-dialog/GroupGalleryImageField', () => ({
    GroupGalleryImageField: () => null
}));

vi.mock('@/components/translation/TranslatableText', () => ({
    TranslatableText: ({
        children,
        source
    }: {
        children: (render: Record<string, unknown>) => ReactNode;
        source: string;
    }) =>
        children({
            action: null,
            meta: null,
            error: null,
            text: source,
            isTranslated: false
        })
}));

vi.mock(
    '@/components/dialogs/user-dialog/useUserDialogGroupInviteGroups',
    () => ({
        useUserDialogGroupInviteGroups: () => ({
            groups: [
                {
                    groupId: 'grp_a',
                    name: 'Group A',
                    shortCode: 'GA',
                    iconUrl: ''
                }
            ],
            loading: false,
            permissionsDegraded: false,
            reload: vi.fn()
        })
    })
);

import { UserDialogGroupInviteDialog } from '@/components/dialogs/user-dialog/components/UserDialogGroupInviteDialog';
import { GroupEventRow } from '@/components/group-event/GroupEventRow';
import groupProfileRepository from '@/repositories/groupProfileRepository';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { GroupDialogHeaderSection } from './GroupDialogHeaderSection';
import { GroupEventEditorDialog } from './GroupEventEditorDialog';
import { GroupPostEditorDialog } from './GroupPostEditorDialog';
import { GroupProfileEditDialog } from './GroupProfileEditDialog';
import { RowList } from './GroupRowList';

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

const group = {
    id: 'grp_a',
    name: 'Group A',
    shortCode: 'GA',
    discriminator: '1234',
    ownerId: 'usr_self',
    privacy: 'default',
    joinState: 'open',
    description: '',
    rules: '',
    languages: [],
    links: [],
    memberCount: 10,
    onlineMemberCount: 2,
    roles: []
} as never;

function headerProps() {
    return {
        headerModel: {
            actionStatus: 'idle',
            canDelete: false,
            canInviteToGroup: true,
            canEditProfile: true,
            canJoin: true,
            canLeave: true,
            canManageCalendar: true,
            canManagePosts: true,
            canManageRoles: true,
            canModerateGroup: false,
            canSetVisibility: true,
            detail: '',
            group,
            groupTitle: 'Group A',
            groupUrl: 'https://vrchat.com/home/group/grp_a',
            iconUrl: '',
            isBlocked: false,
            isMember: true,
            isPrivateGroup: false,
            isRepresenting: false,
            isSubscribedToAnnouncements: false,
            languageRows: [],
            joinState: 'open',
            memberStatus: 'member',
            memberVisibility: 'visible',
            ownerLinkLabel: 'You',
            postsLoading: false
        } as never,
        headerCommands: {
            onBlockToggle: vi.fn(),
            onCancelRequest: vi.fn(),
            onCopyGroupId: vi.fn(),
            onCopyGroupName: vi.fn(),
            onCopyGroupUrl: vi.fn(),
            onCreateGroupEvent: vi.fn(),
            onOpenRoles: vi.fn(),
            onCreateGroupPost: vi.fn(),
            onDelete: vi.fn(),
            onEditProfile: vi.fn(),
            onEditProfileMedia: vi.fn(),
            onJoin: vi.fn(),
            onLeave: vi.fn(),
            onOpenGroupPage: vi.fn(),
            onOpenLink: vi.fn(),
            onCopyLink: vi.fn(),
            onOpenModeration: vi.fn(),
            onOpenOwner: vi.fn(),
            onPreviewIcon: vi.fn(),
            onRefresh: vi.fn(),
            onRepresentToggle: vi.fn(),
            onSubscribeToggle: vi.fn(),
            onInviteUserToGroup: vi.fn(),
            onVisibilityChange: vi.fn()
        } as never
    };
}

async function openMenu(triggerIndex = 0) {
    const triggers = document.querySelectorAll(
        '[data-slot="dropdown-menu-trigger"]'
    );
    const trigger = triggers.item(
        triggerIndex < 0 ? triggers.length + triggerIndex : triggerIndex
    );
    if (!(trigger instanceof HTMLElement)) {
        throw new Error('Missing dropdown trigger');
    }
    await userEvent.click(trigger);
    await waitFor(() => {
        expect(
            document.querySelectorAll('[role="menuitem"]').length
        ).toBeGreaterThan(0);
    });
}

async function openFirstMenu() {
    await openMenu(0);
}

/** 群组弹窗 header 里最后一个下拉是「更多操作」（前面还有收藏按钮的下拉）。 */
async function openHeaderActionsMenu() {
    await openMenu(-1);
}

function menuItem(label: string) {
    // 同名文案可能同时出现在主按钮与菜单项里（例如「代表群组」），取菜单项那个。
    const item = screen
        .queryAllByText(label)
        .map((element) => element.closest('[role="menuitem"]'))
        .find(
            (element): element is HTMLElement => element instanceof HTMLElement
        );
    if (!item) {
        throw new Error(`Missing menu item: ${label}`);
    }
    return item;
}

function isMenuItemDisabled(label: string) {
    return menuItem(label).getAttribute('aria-disabled') === 'true';
}

const postForm = {
    mode: 'create' as const,
    post: null,
    title: 'Hello',
    text: 'World',
    sendNotification: false,
    visibility: 'group' as const,
    roleIds: [],
    imageId: ''
};

const eventRecord = {
    id: 'gevt_1',
    title: 'Event One',
    startsAt: '2026-12-20T10:00:00.000Z',
    endsAt: '2026-12-20T12:00:00.000Z'
} as never;

describe('group dialog aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        for (const command of Object.values(commandMocks)) {
            command.mockResolvedValue(okResponse({}));
        }
        commandMocks.appSavedGroupFavoritesGet.mockResolvedValue({
            collections: []
        });
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('runs group dialog writes as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        await groupProfileRepository.sendGroupInvite({
            groupId: 'grp_a',
            userId: 'usr_target'
        });
        await groupProfileRepository.setGroupRepresentation({
            groupId: 'grp_a',
            isRepresenting: true
        });
        await groupProfileRepository.setGroupMemberProps({
            groupId: 'grp_a',
            userId: 'usr_self',
            params: { visibility: 'hidden' } as never
        });
        await groupProfileRepository.joinGroup({ groupId: 'grp_a' });
        await groupProfileRepository.leaveGroup({ groupId: 'grp_a' });
        await groupProfileRepository.blockGroup({ groupId: 'grp_a' });
        await groupProfileRepository.cancelGroupRequest({ groupId: 'grp_a' });

        expect(commandMocks.appVrchatGroupInviteSend).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_target',
            actingUserId: 'usr_other'
        });
        expect(
            commandMocks.appVrchatGroupRepresentationSet
        ).toHaveBeenCalledWith({
            groupId: 'grp_a',
            isRepresenting: true,
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatGroupMemberPropsSet).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_self',
            params: { visibility: 'hidden' },
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatGroupJoin).toHaveBeenCalledWith({
            groupId: 'grp_a',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatGroupLeave).toHaveBeenCalledWith({
            groupId: 'grp_a',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatGroupBlock).toHaveBeenCalledWith({
            groupId: 'grp_a',
            actingUserId: 'usr_other'
        });
        expect(commandMocks.appVrchatGroupRequestCancel).toHaveBeenCalledWith({
            groupId: 'grp_a',
            actingUserId: 'usr_other'
        });
    });

    it('omits the acting account for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        await groupProfileRepository.sendGroupInvite({
            groupId: 'grp_a',
            userId: 'usr_target'
        });
        await groupProfileRepository.setGroupRepresentation({
            groupId: 'grp_a',
            isRepresenting: true
        });

        expect(commandMocks.appVrchatGroupInviteSend).toHaveBeenCalledWith({
            groupId: 'grp_a',
            userId: 'usr_target'
        });
        expect(
            commandMocks.appVrchatGroupRepresentationSet
        ).toHaveBeenCalledWith({
            groupId: 'grp_a',
            isRepresenting: true
        });
    });

    it('disables header write entries but keeps browsing in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const props = headerProps();
        render(
            <GroupDialogHeaderSection
                headerModel={props.headerModel}
                headerCommands={props.headerCommands}
            />
        );

        expect(
            screen.getByRole('button', {
                name: 'dialog.group.actions.represent_tooltip'
            })
        ).toHaveProperty('disabled', true);

        await openHeaderActionsMenu();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).not.toBeNull();
        for (const label of [
            'dialog.group.actions.represent_tooltip',
            'dialog.group.actions.subscribe',
            'dialog.group.actions.edit_profile',
            'dialog.group.actions.edit_profile_media',
            'dialog.group.actions.invite_to_group',
            'dialog.group.actions.create_post',
            'dialog.group.actions.create_event',
            'dialog.group.actions.manage_roles',
            'dialog.group.actions.leave'
        ]) {
            expect(isMenuItemDisabled(label)).toBe(true);
        }
        // 纯浏览不锁：刷新 / 分享 / 复制 ID。
        expect(isMenuItemDisabled('common.actions.refresh')).toBe(false);
        expect(isMenuItemDisabled('dialog.group.actions.share')).toBe(false);
        expect(isMenuItemDisabled('dialog.group.info.id_tooltip')).toBe(false);
    });

    it('re-enables header write entries while an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        const props = headerProps();
        render(
            <GroupDialogHeaderSection
                headerModel={props.headerModel}
                headerCommands={props.headerCommands}
            />
        );

        expect(
            screen.getByRole('button', {
                name: 'dialog.group.actions.represent_tooltip'
            })
        ).toHaveProperty('disabled', false);

        await openHeaderActionsMenu();

        expect(
            document.querySelector('[data-account-bound-actions-hint]')
        ).toBeNull();
        expect(isMenuItemDisabled('dialog.group.actions.invite_to_group')).toBe(
            false
        );
        expect(isMenuItemDisabled('dialog.group.actions.create_post')).toBe(
            false
        );
    });

    it('disables the post editor submit in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { unmount } = render(
            <GroupPostEditorDialog
                open
                onOpenChange={vi.fn()}
                form={postForm}
                onFormChange={vi.fn()}
                group={group}
                submitting={false}
                onSubmit={vi.fn()}
            />
        );
        expect(
            screen.getByRole('button', {
                name: 'dialog.group_post_edit.create_post'
            })
        ).toHaveProperty('disabled', true);
        unmount();

        focusOwnerScopeAccount('usr_other');
        render(
            <GroupPostEditorDialog
                open
                onOpenChange={vi.fn()}
                form={postForm}
                onFormChange={vi.fn()}
                group={group}
                submitting={false}
                onSubmit={vi.fn()}
            />
        );
        expect(
            screen.getByRole('button', {
                name: 'dialog.group_post_edit.create_post'
            })
        ).toHaveProperty('disabled', false);
    });

    it('disables post edit and delete entries in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { unmount } = render(
            <RowList
                kind="posts"
                rows={[{ id: 'gpost_1', title: 'Post', text: 'Body' } as never]}
                group={group}
                canManagePosts
                onEditPost={vi.fn()}
                onDeletePost={vi.fn()}
            />
        );
        const editButtons = screen.getAllByRole('button', {
            name: 'common.actions.edit'
        });
        const deleteButtons = screen.getAllByRole('button', {
            name: 'common.actions.delete'
        });
        expect(editButtons.length).toBeGreaterThan(0);
        for (const button of [...editButtons, ...deleteButtons]) {
            expect(button).toHaveProperty('disabled', true);
        }
        unmount();

        focusOwnerScopeAccount('usr_other');
        render(
            <RowList
                kind="posts"
                rows={[{ id: 'gpost_1', title: 'Post', text: 'Body' } as never]}
                group={group}
                canManagePosts
                onEditPost={vi.fn()}
                onDeletePost={vi.fn()}
            />
        );
        for (const button of screen.getAllByRole('button', {
            name: 'common.actions.edit'
        })) {
            expect(button).toHaveProperty('disabled', false);
        }
    });

    it('disables event follow and edit entries in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { container, unmount } = render(
            <GroupEventRow
                events={[eventRecord]}
                groupName="Group A"
                groupProfile={null}
                followingIds={new Set<string>()}
                variant="series"
                onToggleFollow={vi.fn()}
                onEdit={vi.fn()}
                onDelete={vi.fn()}
            />
        );
        const followButton = container.querySelector('button[aria-pressed]');
        expect(followButton).toHaveProperty('disabled', true);

        await openFirstMenu();
        expect(isMenuItemDisabled('dialog.group_event_edit.edit_header')).toBe(
            true
        );
        expect(isMenuItemDisabled('dialog.group_event_edit.delete')).toBe(true);
        // 复制活动链接 / 导出日历是纯浏览。
        expect(isMenuItemDisabled('dialog.tools.action.copy_event_link')).toBe(
            false
        );
        unmount();

        focusOwnerScopeAccount('usr_other');
        const focused = render(
            <GroupEventRow
                events={[eventRecord]}
                groupName="Group A"
                groupProfile={null}
                followingIds={new Set<string>()}
                variant="series"
                onToggleFollow={vi.fn()}
                onEdit={vi.fn()}
                onDelete={vi.fn()}
            />
        );
        expect(
            focused.container.querySelector('button[aria-pressed]')
        ).toHaveProperty('disabled', false);
    });

    it('disables the event editor submit and delete in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(
            <GroupEventEditorDialog
                open
                initialForm={
                    {
                        mode: 'edit',
                        eventId: 'gevt_1',
                        title: 'Event One',
                        description: '',
                        category: 'hangout',
                        startsAt: '2026-12-20T10:00',
                        endsAt: '2026-12-20T12:00',
                        minutes: 0,
                        platforms: [],
                        languages: [],
                        tags: [],
                        imageId: '',
                        repeat: null
                    } as never
                }
                group={group}
                saving={false}
                onOpenChange={vi.fn()}
                onSubmit={vi.fn()}
                onDelete={vi.fn()}
            />
        );

        expect(
            screen.getByRole('button', { name: 'dialog.group_event_edit.save' })
        ).toHaveProperty('disabled', true);
        expect(
            screen.getByRole('button', {
                name: 'dialog.group_event_edit.delete'
            })
        ).toHaveProperty('disabled', true);
    });

    it('disables the group profile save in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        render(
            <GroupProfileEditDialog
                open
                onOpenChange={vi.fn()}
                group={group}
                saving={false}
                onSave={vi.fn()}
            />
        );

        expect(
            screen.getByRole('button', { name: 'common.actions.save' })
        ).toHaveProperty('disabled', true);
    });

    it('locks the user dialog group invite in the aggregate view', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        const { unmount } = render(
            <UserDialogGroupInviteDialog
                open
                endpoint="https://api.vrchat.cloud/api/1"
                currentUserId="usr_self"
                targetUserId="usr_target"
                onOpenChange={vi.fn()}
            />
        );
        const inviteButton = screen.getByRole('button', {
            name: 'dialog.user.actions.invite'
        });
        expect(inviteButton).toHaveProperty('disabled', true);
        expect(inviteButton.getAttribute('title')).toBe(
            'accounts.aggregate.actions_locked'
        );
        unmount();

        focusOwnerScopeAccount('usr_other');
        render(
            <UserDialogGroupInviteDialog
                open
                endpoint="https://api.vrchat.cloud/api/1"
                currentUserId="usr_self"
                targetUserId="usr_target"
                onOpenChange={vi.fn()}
            />
        );
        const focusedInvite = screen.getByRole('button', {
            name: 'dialog.user.actions.invite'
        });
        expect(focusedInvite.getAttribute('title')).toBeNull();
    });
});
