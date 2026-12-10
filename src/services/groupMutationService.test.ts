import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const commandMocks = vi.hoisted(() => ({
    appVrchatGroupUpdate: vi.fn(),
    appVrchatGroupDelete: vi.fn(),
    appVrchatGroupRoleCreate: vi.fn(),
    appVrchatGroupRoleUpdate: vi.fn(),
    appVrchatGroupRoleDelete: vi.fn(),
    appVrchatGroupGalleryCreate: vi.fn(),
    appVrchatGroupGalleryEdit: vi.fn(),
    appVrchatGroupGalleryDelete: vi.fn(),
    appVrchatGroupGalleryImageAdd: vi.fn(),
    appVrchatGroupGalleryImageDelete: vi.fn(),
    appVrchatToolsGroupEventCreate: vi.fn(),
    appVrchatToolsGroupEventUpdate: vi.fn(),
    appVrchatToolsGroupEventDelete: vi.fn(),
    appVrchatToolsGroupEventFollow: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: commandMocks
}));

import vrchatToolsRepository from '@/repositories/vrchatToolsRepository';
import { useRuntimeSessionStateStore } from '@/state/runtimeSessionStateStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    addGroupGalleryImage,
    createGroupEvent,
    createGroupGallery,
    createGroupRole,
    deleteGroup,
    deleteGroupEvent,
    deleteGroupGallery,
    deleteGroupGalleryImage,
    deleteGroupRole,
    editGroupGallery,
    updateGroupEvent,
    updateGroupProfile,
    updateGroupRole
} from './groupMutationService';

const LOCKED_MESSAGE = 'accounts.aggregate.actions_locked';
const GROUP_ID = 'grp_a';

function okResponse(json: unknown = {}) {
    return { status: 200, data: JSON.stringify(json) };
}

type MutationCase = {
    name: string;
    run: () => Promise<unknown>;
    command: keyof typeof commandMocks;
    input: Record<string, unknown>;
};

const profileParams = { name: 'Group A', shortCode: 'GA' } as never;
const roleParams = { name: 'Mod' } as never;
const galleryParams = { name: 'Gallery' } as never;
const eventMutation = { title: 'Event' } as never;

const cases: MutationCase[] = [
    {
        name: '群组资料更新',
        run: () =>
            updateGroupProfile({ groupId: GROUP_ID, params: profileParams }),
        command: 'appVrchatGroupUpdate',
        input: { groupId: GROUP_ID, params: profileParams }
    },
    {
        name: '删群',
        run: () => deleteGroup({ groupId: GROUP_ID }),
        command: 'appVrchatGroupDelete',
        input: { groupId: GROUP_ID }
    },
    {
        name: '新建角色',
        run: () => createGroupRole({ groupId: GROUP_ID, params: roleParams }),
        command: 'appVrchatGroupRoleCreate',
        input: { groupId: GROUP_ID, params: roleParams }
    },
    {
        name: '更新角色',
        run: () =>
            updateGroupRole({
                groupId: GROUP_ID,
                roleId: 'grol_1',
                params: roleParams
            }),
        command: 'appVrchatGroupRoleUpdate',
        input: { groupId: GROUP_ID, roleId: 'grol_1', params: roleParams }
    },
    {
        name: '删除角色',
        run: () => deleteGroupRole({ groupId: GROUP_ID, roleId: 'grol_1' }),
        command: 'appVrchatGroupRoleDelete',
        input: { groupId: GROUP_ID, roleId: 'grol_1' }
    },
    {
        name: '新建相册',
        run: () =>
            createGroupGallery({ groupId: GROUP_ID, params: galleryParams }),
        command: 'appVrchatGroupGalleryCreate',
        input: { groupId: GROUP_ID, params: galleryParams }
    },
    {
        name: '编辑相册',
        run: () =>
            editGroupGallery({
                groupId: GROUP_ID,
                galleryId: 'ggal_1',
                params: galleryParams
            }),
        command: 'appVrchatGroupGalleryEdit',
        input: {
            groupId: GROUP_ID,
            galleryId: 'ggal_1',
            params: galleryParams
        }
    },
    {
        name: '删除相册',
        run: () =>
            deleteGroupGallery({ groupId: GROUP_ID, galleryId: 'ggal_1' }),
        command: 'appVrchatGroupGalleryDelete',
        input: { groupId: GROUP_ID, galleryId: 'ggal_1' }
    },
    {
        name: '相册加图',
        run: () =>
            addGroupGalleryImage({
                groupId: GROUP_ID,
                galleryId: 'ggal_1',
                fileId: 'file_1'
            }),
        command: 'appVrchatGroupGalleryImageAdd',
        input: { groupId: GROUP_ID, galleryId: 'ggal_1', fileId: 'file_1' }
    },
    {
        name: '相册删图',
        run: () =>
            deleteGroupGalleryImage({
                groupId: GROUP_ID,
                galleryId: 'ggal_1',
                imageId: 'gimg_1'
            }),
        command: 'appVrchatGroupGalleryImageDelete',
        input: { groupId: GROUP_ID, galleryId: 'ggal_1', imageId: 'gimg_1' }
    },
    {
        name: '新建活动',
        run: () =>
            createGroupEvent({ groupId: GROUP_ID, event: eventMutation }),
        command: 'appVrchatToolsGroupEventCreate',
        input: { groupId: GROUP_ID, event: eventMutation }
    },
    {
        name: '更新活动',
        run: () =>
            updateGroupEvent({
                groupId: GROUP_ID,
                eventId: 'gevt_1',
                event: eventMutation
            }),
        command: 'appVrchatToolsGroupEventUpdate',
        input: {
            groupId: GROUP_ID,
            eventId: 'gevt_1',
            event: eventMutation
        }
    },
    {
        name: '删除活动',
        run: () => deleteGroupEvent({ groupId: GROUP_ID, eventId: 'gevt_1' }),
        command: 'appVrchatToolsGroupEventDelete',
        input: { groupId: GROUP_ID, eventId: 'gevt_1' }
    },
    {
        name: '关注活动',
        run: () =>
            vrchatToolsRepository.followGroupEvent({
                groupId: GROUP_ID,
                eventId: 'gevt_1',
                isFollowing: true
            }),
        command: 'appVrchatToolsGroupEventFollow',
        input: { groupId: GROUP_ID, eventId: 'gevt_1', isFollowing: true }
    }
];

describe('group mutation service aggregate lock', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
        vi.resetAllMocks();
        for (const command of Object.values(commandMocks)) {
            command.mockResolvedValue(okResponse());
        }
    });

    afterEach(() => {
        resetOwnerScopeStores();
        useRuntimeSessionStateStore.getState().resetRuntimeSessionState();
    });

    it('blocks every group admin write in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        for (const mutation of cases) {
            await expect(mutation.run(), mutation.name).rejects.toThrow(
                LOCKED_MESSAGE
            );
        }

        for (const command of Object.values(commandMocks)) {
            expect(command).not.toHaveBeenCalled();
        }
    });

    it('runs every group admin write as the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeSessionStateStore.getState().setRuntimeSessionState({
            activeAccountUserId: 'usr_self',
            onlineAccountIds: ['usr_self', 'usr_other'],
            source: 'command'
        });
        focusOwnerScopeAccount('usr_other');

        for (const mutation of cases) {
            await mutation.run();
            expect(
                commandMocks[mutation.command],
                mutation.name
            ).toHaveBeenCalledWith({
                ...mutation.input,
                actingUserId: 'usr_other'
            });
        }
    });

    it('leaves single-account writes unchanged', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        for (const mutation of cases) {
            await mutation.run();
            expect(
                commandMocks[mutation.command],
                mutation.name
            ).toHaveBeenCalledWith(mutation.input);
        }
    });
});
