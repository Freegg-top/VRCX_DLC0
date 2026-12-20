// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GroupProfileRecord } from '@/domain/entities/group';
import { createRequestError } from '@/repositories/vrchatRequest';

import type {
    GroupDialogControls,
    GroupDialogResource,
    GroupDialogTabCommands,
    GroupDialogTabModel,
    GroupDialogView
} from './groupDialogTypes';

const mocks = vi.hoisted(() => ({
    getFollowingGroupCalendars: vi.fn(),
    getGroupCalendar: vi.fn(),
    getAllGroupPosts: vi.fn(),
    navigate: vi.fn(),
    prompt: vi.fn(
        (): Promise<{ ok: boolean; reason: string; value?: string }> =>
            Promise.resolve({
                ok: true,
                reason: 'confirm',
                value: 'usr_target'
            })
    ),
    recordToolOpen: vi.fn(),
    sendGroupInvite: vi.fn(() => Promise.resolve()),
    toastAdd: vi.fn()
}));

vi.mock('react-router', () => ({
    useNavigate: () => mocks.navigate
}));

vi.mock('@/services/telemetry/telemetryToolUsage', () => ({
    recordToolOpen: mocks.recordToolOpen
}));

vi.mock('@/repositories/vrchatToolsRepository', () => ({
    default: {
        followGroupEvent: vi.fn(),
        getFollowingGroupCalendars: mocks.getFollowingGroupCalendars,
        getGroupCalendar: mocks.getGroupCalendar
    }
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getAllGroupPosts: mocks.getAllGroupPosts,
        sendGroupInvite: mocks.sendGroupInvite
    }
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: vi.fn()
}));

vi.mock('@/state/dialogStore', () => ({
    useDialogStore: <T,>(
        selector: (state: { closeDialog: () => void }) => T
    ): T => selector({ closeDialog: vi.fn() })
}));

vi.mock('../EntityDialogScaffold', () => ({
    EntityDialogScaffold: ({ children }: { children: ReactNode }) => (
        <div>{children}</div>
    ),
    EntityDialogTwoColumnLayout: ({
        children,
        rail
    }: {
        children: ReactNode;
        rail: ReactNode;
    }) => (
        <div>
            {rail}
            {children}
        </div>
    )
}));

vi.mock('./GroupDialogHeaderSection', () => ({
    GroupDialogHeaderSection: ({
        headerCommands,
        headerModel
    }: {
        headerCommands: {
            onEditProfile: () => void;
            onEditProfileMedia: () => void;
            onInviteUserToGroup: () => void;
            onOpenModeration: () => void;
        };
        headerModel: { canEditProfile: boolean };
    }) => (
        <div>
            <button type="button" onClick={headerCommands.onInviteUserToGroup}>
                Invite user to group
            </button>
            {headerModel.canEditProfile ? (
                <>
                    <button
                        type="button"
                        onClick={headerCommands.onEditProfile}
                    >
                        Edit details
                    </button>
                    <button
                        type="button"
                        onClick={headerCommands.onEditProfileMedia}
                    >
                        Edit banner and icon
                    </button>
                    <button
                        type="button"
                        onClick={headerCommands.onOpenModeration}
                    >
                        Open moderation
                    </button>
                </>
            ) : null}
        </div>
    )
}));

vi.mock('../ProfileMediaPanel', () => ({
    ProfileMediaPanel: ({
        onSetField
    }: {
        onSetField: (field: string, fileId: string) => void;
    }) => (
        <button type="button" onClick={() => onSetField('iconId', 'file_new')}>
            Pick new icon
        </button>
    )
}));

vi.mock('./GroupProfileEditDialog', () => ({
    GroupProfileEditDialog: ({ open }: { open: boolean }) =>
        open ? <div>Group details editor</div> : null
}));

vi.mock('./GroupDialogTabPanels', () => ({
    GroupDialogTabPanels: ({
        tabCommands,
        tabModel
    }: {
        tabCommands: GroupDialogTabCommands;
        tabModel: GroupDialogTabModel;
    }) => (
        <div>
            <span>{tabModel.activeTab}</span>
            <span>{tabModel.announcement?.title}</span>
            <span data-testid="posts-status">
                {tabModel.remoteStatus.posts}
            </span>
            <span data-testid="tab-values">
                {tabModel.tabs.map((tab) => tab.value).join(',')}
            </span>
            <button
                type="button"
                onClick={() => tabCommands.onChangeTab('events')}
            >
                Open events
            </button>
            <button
                type="button"
                onClick={() => tabCommands.onChangeTab('posts')}
            >
                Open posts
            </button>
            <button
                type="button"
                onClick={() => tabCommands.onChangeTab('channel')}
            >
                Open channel
            </button>
        </div>
    )
}));

vi.mock('./GroupPostEditorDialog', () => ({
    GroupPostEditorDialog: () => null
}));

vi.mock('./useGroupDialogLanguageRows', () => ({
    useGroupDialogLanguageRows: () => []
}));

vi.mock('./useGroupDialogPosts', () => ({
    useGroupDialogPosts: () => ({
        createGroupPost: vi.fn(),
        deleteGroupPost: vi.fn(),
        editGroupPost: vi.fn(),
        postEditor: null,
        postEditorSubmitting: false,
        setPostEditor: vi.fn(),
        submitGroupPost: vi.fn()
    })
}));

vi.mock('./useGroupDialogTabbedRuntimeState', () => ({
    useGroupDialogTabbedRuntimeState: () => ({
        confirm: vi.fn(),
        currentEndpoint: 'https://api.example.test',
        currentUserId: 'usr_current',
        openImagePreview: vi.fn(),
        prompt: mocks.prompt
    })
}));

import { GroupDialogTabbedView } from './GroupDialogTabbedView';

const group: GroupProfileRecord = {
    bannerUrl: '',
    description: '',
    discriminator: '',
    displayName: 'Test Group',
    iconUrl: '',
    id: 'grp_test',
    languages: [],
    links: [],
    memberCount: 1,
    membershipStatus: 'member',
    name: 'Test Group',
    onlineMemberCount: 0,
    ownerDisplayName: 'Owner',
    ownerId: 'usr_owner',
    privacy: 'default',
    roles: [],
    rules: '',
    shortCode: 'TEST',
    tags: [],
    url: ''
};

const groupResource: GroupDialogResource = {
    actionStatus: 'idle',
    detail: '',
    group
};

const groupView: GroupDialogView = {
    bannerUrl: '',
    canDelete: false,
    canJoin: false,
    canLeave: true,
    iconUrl: '',
    isBlocked: false,
    isMember: true,
    isRepresenting: false,
    isSubscribedToAnnouncements: false,
    joinState: 'joined',
    memberStatus: 'member',
    memberVisibility: 'visible',
    ownerDisplayName: 'Owner'
};

const groupControls: GroupDialogControls = {
    onBlock: vi.fn(),
    onUpdateProfile: vi.fn(),
    onCancelRequest: vi.fn(),
    onJoin: vi.fn(),
    onDelete: vi.fn(),
    onLeave: vi.fn(),
    onPreviousInstancesChange: vi.fn(),
    onRefresh: vi.fn(),
    onReloadProfile: vi.fn(),
    onRepresent: vi.fn(),
    onSubscribe: vi.fn(),
    onVisibility: vi.fn()
};

const editableGroup: GroupProfileRecord = {
    ...group,
    description: 'About us',
    joinState: 'request',
    languages: ['eng'],
    links: ['https://example.com'],
    rules: 'Be kind',
    iconId: 'file_old_icon',
    bannerId: 'file_banner',
    allowGroupJoinPrompt: false,
    myMember: { permissions: ['group-data-manage'] }
};

describe('GroupDialogTabbedView profile editing', () => {
    afterEach(cleanup);

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAllGroupPosts.mockResolvedValue([]);
        mocks.getGroupCalendar.mockResolvedValue({ results: [] });
        mocks.getFollowingGroupCalendars.mockResolvedValue({ results: [] });
    });

    it('replaces only the icon when a group data manager picks a new one', async () => {
        const onUpdateProfile = vi.fn().mockResolvedValue(true);
        render(
            <GroupDialogTabbedView
                groupControls={{ ...groupControls, onUpdateProfile }}
                groupResource={{ ...groupResource, group: editableGroup }}
                groupView={groupView}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'Edit banner and icon' })
        );
        fireEvent.click(screen.getByRole('button', { name: 'Pick new icon' }));

        await waitFor(() =>
            expect(onUpdateProfile).toHaveBeenCalledWith({
                name: 'Test Group',
                shortCode: 'TEST',
                description: 'About us',
                joinState: 'request',
                languages: ['eng'],
                rules: 'Be kind',
                links: ['https://example.com'],
                iconId: 'file_new',
                bannerId: 'file_banner',
                allowGroupJoinPrompt: false
            })
        );
    });

    it('opens the details editor for a group data manager', () => {
        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={{ ...groupResource, group: editableGroup }}
                groupView={groupView}
            />
        );

        fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));

        expect(screen.getByText('Group details editor')).not.toBeNull();
    });

    it('records a group moderation tool open when opening moderation from the dialog', () => {
        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={{ ...groupResource, group: editableGroup }}
                groupView={groupView}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'Open moderation' })
        );

        expect(mocks.recordToolOpen).toHaveBeenCalledExactlyOnceWith(
            'group-moderation'
        );
        expect(mocks.navigate).toHaveBeenCalledWith(
            '/tools/group-moderation/grp_test'
        );
    });

    it('does not offer profile editing to moderators without group data permission', () => {
        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={{
                    ...groupResource,
                    group: {
                        ...editableGroup,
                        myMember: { permissions: ['group-bans-manage'] }
                    }
                }}
                groupView={groupView}
            />
        );

        expect(
            screen.queryByRole('button', { name: 'Edit details' })
        ).toBeNull();
        expect(
            screen.queryByRole('button', { name: 'Edit banner and icon' })
        ).toBeNull();
    });
});

describe('GroupDialogTabbedView remote loading', () => {
    afterEach(cleanup);

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAllGroupPosts.mockResolvedValue([]);
        mocks.getGroupCalendar.mockResolvedValue({ results: [] });
        mocks.getFollowingGroupCalendars.mockResolvedValue({ results: [] });
    });

    it('loads the latest group post as the announcement from the overview', async () => {
        mocks.getAllGroupPosts.mockResolvedValue([
            {
                id: 'post_announcement',
                title: 'Weekly meetup',
                text: 'Meet on Friday.'
            }
        ]);

        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={groupResource}
                groupView={groupView}
            />
        );

        await waitFor(() => {
            expect(mocks.getAllGroupPosts).toHaveBeenCalledWith({
                groupId: 'grp_test'
            });
        });
        expect(await screen.findByText('Weekly meetup')).not.toBeNull();
    });

    it('retries posts after the initial announcement load fails', async () => {
        mocks.getAllGroupPosts
            .mockRejectedValueOnce(new Error('Failed to load posts.'))
            .mockResolvedValueOnce([
                {
                    id: 'post_retried',
                    title: 'Recovered announcement',
                    text: 'Loaded after retry.'
                }
            ]);

        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={groupResource}
                groupView={groupView}
            />
        );

        await waitFor(() => {
            expect(screen.getByTestId('posts-status').textContent).toBe(
                'error'
            );
        });
        fireEvent.click(screen.getByRole('button', { name: 'Open posts' }));

        await waitFor(() => {
            expect(mocks.getAllGroupPosts).toHaveBeenCalledTimes(2);
        });
        expect(
            await screen.findByText('Recovered announcement')
        ).not.toBeNull();
    });

    it('loads following calendars only after opening the Events tab', async () => {
        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={groupResource}
                groupView={groupView}
            />
        );

        await waitFor(() => {
            expect(mocks.getGroupCalendar).toHaveBeenCalledOnce();
        });
        expect(mocks.getFollowingGroupCalendars).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: 'Open events' }));

        await waitFor(() => {
            expect(mocks.getFollowingGroupCalendars).toHaveBeenCalledOnce();
        });
        expect(mocks.getGroupCalendar).toHaveBeenCalledOnce();
    });
});

describe('GroupDialogTabbedView 频道入口', () => {
    afterEach(cleanup);

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAllGroupPosts.mockResolvedValue([]);
        mocks.getGroupCalendar.mockResolvedValue({ results: [] });
        mocks.getFollowingGroupCalendars.mockResolvedValue({ results: [] });
    });

    it('页签行末尾有「频道」入口：点击跳到群组频道页，不切内容', () => {
        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={groupResource}
                groupView={groupView}
            />
        );

        const values = screen.getByTestId('tab-values').textContent ?? '';
        expect(values.split(',').at(-1)).toBe('channel');

        fireEvent.click(screen.getByRole('button', { name: 'Open channel' }));

        expect(mocks.navigate).toHaveBeenCalledWith('/channel/group/grp_test');
        // 不是内容页签：当前页签没有切到「频道」。
        expect(screen.queryByText('channel')).toBeNull();
    });
});

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

describe('GroupDialogTabbedView 邀请用户进群', () => {
    afterEach(cleanup);

    beforeEach(() => {
        vi.clearAllMocks();
        mocks.getAllGroupPosts.mockResolvedValue([]);
        mocks.getGroupCalendar.mockResolvedValue({ results: [] });
        mocks.getFollowingGroupCalendars.mockResolvedValue({ results: [] });
        mocks.prompt.mockResolvedValue({
            ok: true,
            reason: 'confirm',
            value: 'usr_target'
        });
        mocks.sendGroupInvite.mockResolvedValue(undefined);
    });

    async function inviteWith(error: unknown) {
        mocks.sendGroupInvite.mockRejectedValue(error);
        render(
            <GroupDialogTabbedView
                groupControls={groupControls}
                groupResource={groupResource}
                groupView={groupView}
            />
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'Invite user to group' })
        );

        await waitFor(() => {
            expect(mocks.sendGroupInvite).toHaveBeenCalledWith({
                groupId: 'grp_test',
                userId: 'usr_target'
            });
        });
        await waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalled();
        });
        return mocks.toastAdd.mock.calls.at(-1)?.[0];
    }

    it.each([
        'Zed Yang is already a member of this group.',
        'Zed Yang is already a member of this group․',
        'User Zed Yang is already a member of this group.'
    ])('已经是群成员（%s）→ 本地化提示', async (message) => {
        await expect(
            inviteWith(
                createRequestError(message, 400, 'groups/grp_test/invites')
            )
        ).resolves.toEqual({
            type: 'info',
            title: 'dialog.user.toast.user_already_group_member'
        });
    });

    it('真的失败（403 权限不足）→ 仍然显示失败原因', async () => {
        await expect(
            inviteWith(
                createRequestError(
                    'You do not have permission.',
                    403,
                    'groups/grp_test/invites'
                )
            )
        ).resolves.toEqual({
            type: 'error',
            title: 'You do not have permission.'
        });
    });
});
