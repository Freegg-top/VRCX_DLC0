import type { TFunction } from 'i18next';
import { describe, expect, it } from 'vitest';

import type { GroupMemberRow } from '@/domain/entities/group';
import { normalize } from '@/repositories/group-profile/profile';

import {
    bucketRows,
    isMemberBucketOpen,
    memberRoleIds,
    rankedRoles,
    staffRoleIdsOf
} from './GroupMembersPanel';

function groupWithRoles(roles: unknown[]) {
    return normalize({ id: 'grp_1', roles });
}

function memberRow(
    userId: string,
    roles: { roleIds?: unknown; mRoleIds?: unknown }
) {
    return {
        id: `gmem_${userId}`,
        userId,
        user: { id: userId, displayName: userId },
        roleIds: roles.roleIds,
        mRoleIds: roles.mRoleIds
    } as unknown as GroupMemberRow;
}

const t = ((key: string) => key) as unknown as TFunction;

const staffRoles = rankedRoles(
    groupWithRoles([
        {
            id: 'grol_owner',
            name: 'Group Owner',
            order: 0,
            isManagementRole: true
        },
        { id: 'grol_mod', name: 'Moderator', order: 1, isManagementRole: true }
    ])
);

describe('staffRoleIdsOf', () => {
    it('lists management roles first and permission roles after them', () => {
        expect(
            staffRoleIdsOf(
                groupWithRoles([
                    { id: 'grol_mod', order: 2, permissions: ['group-bans'] },
                    { id: 'grol_owner', order: 0, isManagementRole: true },
                    { id: 'grol_member', order: 5, permissions: [] },
                    { id: 'grol_admin', order: 1, isManagementRole: true }
                ])
            )
        ).toEqual({
            managementRoleIds: ['grol_owner', 'grol_admin'],
            permissionRoleIds: ['grol_mod']
        });
    });

    it('skips roles without an id and ranks roles without a numeric order last', () => {
        expect(
            staffRoleIdsOf(
                groupWithRoles([
                    {
                        id: 'grol_unordered',
                        order: 'first',
                        isManagementRole: true
                    },
                    { name: 'No id', order: 0, isManagementRole: true },
                    null,
                    { id: 'grol_admin', order: 1, isManagementRole: 'yes' },
                    { id: 'grol_owner', order: 0, isManagementRole: true }
                ])
            )
        ).toEqual({
            managementRoleIds: ['grol_owner', 'grol_unordered'],
            permissionRoleIds: []
        });
    });

    it('never treats the default Everyone role as a staff role', () => {
        expect(
            staffRoleIdsOf(
                groupWithRoles([
                    {
                        id: 'grol_everyone',
                        name: 'Everyone',
                        order: 99999997,
                        permissions: ['group-members-view']
                    },
                    {
                        id: 'grol_default_order',
                        name: 'Members',
                        order: 99999999,
                        isManagementRole: true
                    },
                    {
                        id: 'grol_owner',
                        name: 'Group Owner',
                        order: 0,
                        isManagementRole: true
                    }
                ])
            )
        ).toEqual({
            managementRoleIds: ['grol_owner'],
            permissionRoleIds: []
        });
    });

    it('keeps every management role even when more than four roles rank', () => {
        const roles = [
            ...Array.from({ length: 6 }, (_, index) => ({
                id: `grol_mgmt_${index}`,
                order: index,
                isManagementRole: true
            })),
            ...Array.from({ length: 3 }, (_, index) => ({
                id: `grol_perm_${index}`,
                order: 6 + index,
                permissions: ['group-bans']
            }))
        ];

        expect(staffRoleIdsOf(groupWithRoles(roles))).toEqual({
            managementRoleIds: [
                'grol_mgmt_0',
                'grol_mgmt_1',
                'grol_mgmt_2',
                'grol_mgmt_3',
                'grol_mgmt_4',
                'grol_mgmt_5'
            ],
            permissionRoleIds: ['grol_perm_0', 'grol_perm_1', 'grol_perm_2']
        });
    });

    it('returns no staff roles when the group has not loaded', () => {
        expect(staffRoleIdsOf(null)).toEqual({
            managementRoleIds: [],
            permissionRoleIds: []
        });
    });
});

describe('memberRoleIds', () => {
    it('unions roleIds with mRoleIds without duplicates', () => {
        expect(
            memberRoleIds(
                memberRow('usr_a', {
                    roleIds: ['grol_member', 'grol_mod'],
                    mRoleIds: ['grol_mod', 'grol_owner']
                })
            )
        ).toEqual(['grol_member', 'grol_mod', 'grol_owner']);
    });

    it('falls back to mRoleIds when roleIds is hidden', () => {
        expect(
            memberRoleIds(
                memberRow('usr_a', { roleIds: null, mRoleIds: ['grol_mod'] })
            )
        ).toEqual(['grol_mod']);
    });

    it('treats missing and non-array role lists as empty', () => {
        expect(
            memberRoleIds(memberRow('usr_a', { roleIds: undefined }))
        ).toEqual([]);
        expect(
            memberRoleIds(
                memberRow('usr_a', { roleIds: 'grol_mod', mRoleIds: null })
            )
        ).toEqual([]);
        expect(
            memberRoleIds(
                memberRow('usr_a', {
                    roleIds: [null, 42, '', 'grol_mod'],
                    mRoleIds: []
                })
            )
        ).toEqual(['grol_mod']);
    });
});

describe('bucketRows', () => {
    it('buckets a member by mRoleIds when roleIds is hidden', () => {
        expect(
            bucketRows(
                [
                    memberRow('usr_mod', {
                        roleIds: null,
                        mRoleIds: ['grol_mod']
                    }),
                    memberRow('usr_plain', { roleIds: [], mRoleIds: [] })
                ],
                staffRoles,
                t
            ).map((bucket) => ({
                key: bucket.key,
                roleId: bucket.roleId,
                users: bucket.rows.map((row) => row.userId)
            }))
        ).toEqual([
            { key: 'grol_mod', roleId: 'grol_mod', users: ['usr_mod'] },
            { key: 'members', roleId: null, users: ['usr_plain'] }
        ]);
    });

    it('keeps bucketing by full roleIds when the viewer sees them', () => {
        expect(
            bucketRows(
                [
                    memberRow('usr_owner', {
                        roleIds: ['grol_member', 'grol_owner'],
                        mRoleIds: ['grol_owner']
                    }),
                    memberRow('usr_mod', {
                        roleIds: ['grol_mod'],
                        mRoleIds: ['grol_mod']
                    }),
                    memberRow('usr_plain', {
                        roleIds: ['grol_member'],
                        mRoleIds: []
                    })
                ],
                staffRoles,
                t
            ).map((bucket) => ({
                key: bucket.key,
                users: bucket.rows.map((row) => row.userId)
            }))
        ).toEqual([
            { key: 'grol_owner', users: ['usr_owner'] },
            { key: 'grol_mod', users: ['usr_mod'] },
            { key: 'members', users: ['usr_plain'] }
        ]);
    });

    it('uses the highest ranked role when mRoleIds adds an extra one', () => {
        expect(
            bucketRows(
                [
                    memberRow('usr_both', {
                        roleIds: null,
                        mRoleIds: ['grol_mod', 'grol_owner']
                    })
                ],
                staffRoles,
                t
            ).map((bucket) => ({
                key: bucket.key,
                users: bucket.rows.map((row) => row.userId)
            }))
        ).toEqual([
            { key: 'grol_owner', users: ['usr_both'] },
            { key: 'members', users: [] }
        ]);
    });

    it('keeps members of the default Everyone role in the base bucket', () => {
        const roles = rankedRoles(
            groupWithRoles([
                {
                    id: 'grol_everyone',
                    name: 'Everyone',
                    order: 99999997,
                    permissions: ['group-members-view']
                },
                {
                    id: 'grol_owner',
                    name: 'Group Owner',
                    order: 0,
                    isManagementRole: true
                }
            ])
        );

        expect(
            bucketRows(
                [
                    memberRow('usr_owner', { roleIds: ['grol_owner'] }),
                    memberRow('usr_plain', { roleIds: ['grol_everyone'] })
                ],
                roles,
                t
            ).map((bucket) => ({
                key: bucket.key,
                title: bucket.title,
                users: bucket.rows.map((row) => row.userId)
            }))
        ).toEqual([
            {
                key: 'grol_owner',
                title: 'dialog.group.role_name.group_owner',
                users: ['usr_owner']
            },
            {
                key: 'members',
                title: 'dialog.group.role_name.everyone',
                users: ['usr_plain']
            }
        ]);
    });
});

describe('isMemberBucketOpen', () => {
    const noToggles = new Set<string>();

    it('opens the base bucket for non-owners regardless of size', () => {
        expect(
            isMemberBucketOpen({
                key: 'members',
                count: 500,
                isOwner: false,
                toggled: noToggles,
                viewMode: 'all'
            })
        ).toBe(true);
    });

    it('auto-collapses the base bucket for owners above the threshold', () => {
        expect(
            isMemberBucketOpen({
                key: 'members',
                count: 500,
                isOwner: true,
                toggled: noToggles,
                viewMode: 'all'
            })
        ).toBe(false);
        expect(
            isMemberBucketOpen({
                key: 'members',
                count: 50,
                isOwner: true,
                toggled: noToggles,
                viewMode: 'all'
            })
        ).toBe(true);
    });

    it('lets a manual toggle override the default in both directions', () => {
        expect(
            isMemberBucketOpen({
                key: 'members',
                count: 500,
                isOwner: true,
                toggled: new Set(['all:members']),
                viewMode: 'all'
            })
        ).toBe(true);
        expect(
            isMemberBucketOpen({
                key: 'members',
                count: 500,
                isOwner: false,
                toggled: new Set(['all:members']),
                viewMode: 'all'
            })
        ).toBe(false);
    });

    it('keeps role buckets on the size default for non-owners', () => {
        expect(
            isMemberBucketOpen({
                key: 'grol_mod',
                count: 500,
                isOwner: false,
                toggled: noToggles,
                viewMode: 'all'
            })
        ).toBe(false);
        expect(
            isMemberBucketOpen({
                key: 'grol_mod',
                count: 50,
                isOwner: false,
                toggled: noToggles,
                viewMode: 'all'
            })
        ).toBe(true);
    });

    it('scopes manual toggles per view mode', () => {
        expect(
            isMemberBucketOpen({
                key: 'members',
                count: 500,
                isOwner: true,
                toggled: new Set(['friends:members']),
                viewMode: 'all'
            })
        ).toBe(false);
    });
});
