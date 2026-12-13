import { describe, expect, it } from 'vitest';

import {
    appendUniqueGroupRows,
    buildGroupDetailView,
    filterTransferCandidates,
    groupResponseRows,
    groupTransferRequirementsMet,
    hasGroupPermission,
    normalizeGroupAnnouncement,
    normalizeGroupMemberRow,
    normalizeGroupModerationRow,
    normalizeGroupProfile,
    normalizeGroupRoleRow,
    parseGroupTransferRequirements,
    resolveGroupActingAccountId,
    resolveGroupActingUserId,
    sortGroupRoleRows
} from './groupDetailModel';

/**
 * 群组详情页的纯逻辑：归一化、权限、动作身份、转让条件。
 */

const GROUP_JSON = {
    id: 'grp_1',
    name: 'Test Group',
    shortCode: 'TEST',
    discriminator: '1234',
    description: 'About us',
    rules: 'Be kind',
    bannerUrl: 'https://example.test/banner',
    iconUrl: 'https://example.test/icon',
    privacy: 'private',
    joinState: 'request',
    memberCount: 42,
    onlineMemberCount: 3,
    ownerId: 'usr_owner',
    ownerDisplayName: 'Owner',
    membershipStatus: 'member',
    myMember: {
        membershipStatus: 'member',
        roleIds: ['grol_mod'],
        permissions: [],
        isRepresenting: true
    },
    roles: [
        {
            id: 'grol_mod',
            name: 'Moderator',
            order: 2,
            isManagementRole: true,
            permissions: ['group-bans-manage', 'group-members-remove']
        },
        {
            id: 'grol_everyone',
            name: 'Everyone',
            order: 1,
            defaultRole: true,
            permissions: []
        }
    ],
    announcement: {
        id: 'post_1',
        title: 'Weekly meetup',
        text: 'Meet on Friday.',
        roleIds: ['grol_mod'],
        createdAt: '2026-01-01T00:00:00Z',
        authorDisplayName: 'Owner'
    },
    transferTargetId: ''
};

describe('normalizeGroupProfile', () => {
    it('normalizes the fields the page renders', () => {
        const group = normalizeGroupProfile(GROUP_JSON);
        expect(group).not.toBeNull();
        expect(group?.id).toBe('grp_1');
        expect(group?.name).toBe('Test Group');
        expect(group?.shortCode).toBe('TEST');
        expect(group?.discriminator).toBe('1234');
        expect(group?.url).toBe('https://vrc.group/TEST.1234');
        expect(group?.privacy).toBe('private');
        expect(group?.joinState).toBe('request');
        expect(group?.memberCount).toBe(42);
        expect(group?.onlineMemberCount).toBe(3);
        expect(group?.ownerId).toBe('usr_owner');
        expect(group?.myMemberStatus).toBe('member');
        expect(group?.myMemberRoleIds).toEqual(['grol_mod']);
        expect(group?.isRepresenting).toBe(true);
        expect(group?.roles).toHaveLength(2);
        expect(group?.announcement?.id).toBe('post_1');
    });

    it('returns null for a non-record payload', () => {
        expect(normalizeGroupProfile(null)).toBeNull();
        expect(normalizeGroupProfile('nope')).toBeNull();
    });

    it('falls back to the group level membership status', () => {
        const group = normalizeGroupProfile({
            id: 'grp_2',
            name: 'Other',
            membershipStatus: 'invited'
        });
        expect(group?.myMemberStatus).toBe('');
        expect(group?.membershipStatus).toBe('invited');
    });
});

describe('normalizeGroupRoleRow / sortGroupRoleRows', () => {
    it('normalizes flags and permissions', () => {
        const role = normalizeGroupRoleRow({
            id: 'grol_1',
            name: 'Mod',
            isManagementRole: true,
            isSelfAssignable: true,
            permissions: ['group-bans-manage', 1]
        });
        expect(role).toMatchObject({
            id: 'grol_1',
            name: 'Mod',
            isManagementRole: true,
            isSelfAssignable: true,
            permissions: ['group-bans-manage']
        });
        expect(role.order).toBeNull();
    });

    it('sorts by order ascending', () => {
        const rows = [
            normalizeGroupRoleRow({ id: 'b', name: 'B', order: 5 }),
            normalizeGroupRoleRow({ id: 'a', name: 'A', order: 1 })
        ];
        expect(sortGroupRoleRows(rows).map((role) => role.id)).toEqual([
            'a',
            'b'
        ]);
    });
});

describe('hasGroupPermission', () => {
    const group = normalizeGroupProfile(GROUP_JSON);

    it('reads permissions from the roles the member holds', () => {
        expect(hasGroupPermission(group, 'group-bans-manage')).toBe(true);
        expect(hasGroupPermission(group, 'group-members-remove')).toBe(true);
        expect(hasGroupPermission(group, 'group-invites-manage')).toBe(false);
    });

    it('reads direct permissions and the wildcard', () => {
        const direct = normalizeGroupProfile({
            id: 'grp_3',
            name: 'Direct',
            myMember: { permissions: ['group-roles-assign'] }
        });
        expect(hasGroupPermission(direct, 'group-roles-assign')).toBe(true);

        const wildcard = normalizeGroupProfile({
            id: 'grp_4',
            name: 'Owner',
            myMember: { permissions: ['*'] }
        });
        expect(hasGroupPermission(wildcard, 'group-bans-manage')).toBe(true);
    });

    it('is false without a group', () => {
        expect(hasGroupPermission(null, 'group-bans-manage')).toBe(false);
    });
});

describe('resolveGroupActingUserId', () => {
    it('omits the identity for single / aggregate / focused-active', () => {
        expect(
            resolveGroupActingUserId({
                mode: 'single',
                focusedUserId: null,
                activeUserId: 'usr_active'
            })
        ).toBeNull();
        expect(
            resolveGroupActingUserId({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_active'
            })
        ).toBeNull();
        expect(
            resolveGroupActingUserId({
                mode: 'focused',
                focusedUserId: 'usr_active',
                activeUserId: 'usr_active'
            })
        ).toBeNull();
    });

    it('returns the focused account when it is not the active one', () => {
        expect(
            resolveGroupActingUserId({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_active'
            })
        ).toBe('usr_other');
    });

    it('resolves the acting account id (focused first)', () => {
        expect(
            resolveGroupActingAccountId({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_active'
            })
        ).toBe('usr_other');
        expect(
            resolveGroupActingAccountId({
                mode: 'single',
                focusedUserId: null,
                activeUserId: 'usr_active'
            })
        ).toBe('usr_active');
    });
});

describe('buildGroupDetailView', () => {
    it('describes a member that is not the owner', () => {
        const view = buildGroupDetailView(
            normalizeGroupProfile(GROUP_JSON),
            'usr_active'
        );
        expect(view.isMember).toBe(true);
        expect(view.isOwner).toBe(false);
        expect(view.canLeave).toBe(true);
        expect(view.canJoin).toBe(false);
        expect(view.canDelete).toBe(false);
        expect(view.isRepresenting).toBe(true);
    });

    it('never lets the owner leave or join', () => {
        const view = buildGroupDetailView(
            normalizeGroupProfile({ ...GROUP_JSON, ownerId: 'usr_active' }),
            'usr_active'
        );
        expect(view.isOwner).toBe(true);
        expect(view.canLeave).toBe(false);
        expect(view.canJoin).toBe(false);
    });

    it('allows joining an open group and joining by invite', () => {
        const open = buildGroupDetailView(
            normalizeGroupProfile({
                id: 'grp_open',
                name: 'Open',
                joinState: 'open',
                membershipStatus: 'none'
            }),
            'usr_active'
        );
        expect(open.canJoin).toBe(true);

        const invited = buildGroupDetailView(
            normalizeGroupProfile({
                id: 'grp_invited',
                name: 'Invited',
                joinState: 'invite',
                membershipStatus: 'invited'
            }),
            'usr_active'
        );
        expect(invited.isInvited).toBe(true);
        expect(invited.canJoin).toBe(true);

        const requested = buildGroupDetailView(
            normalizeGroupProfile({
                id: 'grp_requested',
                name: 'Requested',
                joinState: 'request',
                membershipStatus: 'requested'
            }),
            'usr_active'
        );
        expect(requested.isRequested).toBe(true);
        expect(requested.canJoin).toBe(false);
    });

    it('marks a pending transfer and a deletable empty group', () => {
        const view = buildGroupDetailView(
            normalizeGroupProfile({
                ...GROUP_JSON,
                ownerId: 'usr_active',
                memberCount: 1,
                transferTargetId: 'usr_target'
            }),
            'usr_active'
        );
        expect(view.hasPendingTransfer).toBe(true);
        expect(view.canDelete).toBe(true);
    });
});

describe('rows', () => {
    it('reads arrays and keyed payloads', () => {
        expect(groupResponseRows([1, 2], 'members')).toEqual([1, 2]);
        expect(groupResponseRows({ members: [1] }, 'members')).toEqual([1]);
        expect(groupResponseRows({ results: [2] }, 'members')).toEqual([2]);
        expect(groupResponseRows({ nope: true }, 'members')).toEqual([]);
    });

    it('normalizes member rows', () => {
        const row = normalizeGroupMemberRow({
            userId: 'usr_1',
            user: { id: 'usr_1', displayName: 'Alice', iconUrl: 'icon' },
            roleIds: ['grol_mod'],
            membershipStatus: 'member',
            isRepresenting: true
        });
        expect(row).toMatchObject({
            userId: 'usr_1',
            displayName: 'Alice',
            iconUrl: 'icon',
            roleIds: ['grol_mod'],
            isRepresenting: true
        });
    });

    it('normalizes moderation rows (bans / invites / requests)', () => {
        const row = normalizeGroupModerationRow({
            targetUserId: 'usr_2',
            targetDisplayName: 'Bob',
            reason: 'spam'
        });
        expect(row).toMatchObject({
            userId: 'usr_2',
            displayName: 'Bob',
            reason: 'spam'
        });
    });

    it('appends unique rows', () => {
        const rows = [{ userId: 'a' }, { userId: 'b' }];
        expect(
            appendUniqueGroupRows(
                rows,
                [{ userId: 'b' }, { userId: 'c' }],
                (row) => row.userId
            )
        ).toEqual([{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }]);
    });
});

describe('announcement', () => {
    it('normalizes an announcement with author / editor', () => {
        const announcement = normalizeGroupAnnouncement({
            id: 'post_1',
            title: 'Title',
            text: 'Body',
            authorId: 'usr_a',
            authorDisplayName: 'Author',
            visibility: 'public',
            sendNotification: false,
            imageId: 'file_1'
        });
        expect(announcement).toMatchObject({
            id: 'post_1',
            title: 'Title',
            text: 'Body',
            authorId: 'usr_a',
            authorLabel: 'Author',
            visibility: 'public',
            sendNotification: false,
            imageId: 'file_1'
        });
    });

    it('rejects an empty shell', () => {
        expect(normalizeGroupAnnouncement({})).toBeNull();
        expect(normalizeGroupAnnouncement(null)).toBeNull();
    });
});

describe('transfer requirements', () => {
    it('parses known keys in a stable order and keeps unknown ones', () => {
        const rows = parseGroupTransferRequirements({
            requirements: {
                hasVRCPlus: true,
                groupNotMonetized: false,
                somethingNew: true
            }
        });
        expect(rows.map((row) => row.key)).toEqual([
            'groupNotMonetized',
            'hasVRCPlus',
            'somethingNew'
        ]);
        expect(rows[0].met).toBe(false);
        expect(rows[0].labelKey).toBe(
            'groupdetail.transfer_req_group_not_monetized'
        );
        expect(rows[0].reasonKey).toBe(
            'groupdetail.transfer_req_group_not_monetized_reason'
        );
        expect(rows[2].known).toBe(false);
        expect(rows[2].labelKey).toBe('groupdetail.transfer_req_unknown');
        expect(groupTransferRequirementsMet(rows)).toBe(false);
    });

    it('allows transfer when every requirement is met (or none given)', () => {
        expect(
            groupTransferRequirementsMet(
                parseGroupTransferRequirements({
                    requirements: { groupNotMonetized: true, hasVRCPlus: true }
                })
            )
        ).toBe(true);
        expect(groupTransferRequirementsMet([])).toBe(true);
    });

    it('filters the owner out of the candidates', () => {
        const rows = [
            { userId: 'usr_owner' },
            { userId: 'usr_other' }
        ] as never[];
        expect(
            filterTransferCandidates(rows, 'usr_owner').map((row) => row.userId)
        ).toEqual(['usr_other']);
    });
});
