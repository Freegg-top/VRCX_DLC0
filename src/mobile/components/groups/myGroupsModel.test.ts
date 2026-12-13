// @vitest-environment jsdom

import { describe, expect, it } from 'vitest';

import {
    buildMyGroupsListRows,
    buildMyGroupsSections,
    formatGroupCode,
    getMyGroupsRowHeight,
    groupIdOfRow,
    isOwnGroup,
    matchesMyGroupQuery,
    MY_GROUPS_SECTION_DEFAULTS,
    normalizeMyGroupMembershipRows,
    normalizeMyGroupRow,
    parseMyGroupResponse,
    sortMyGroupRows,
    type MobileMyGroupMembershipRow,
    type MobileMyGroupRow
} from './myGroupsModel';

function row(overrides: Partial<MobileMyGroupRow> = {}): MobileMyGroupRow {
    return {
        groupId: 'grp_1',
        name: 'Group',
        shortCode: 'GRP',
        discriminator: '1234',
        iconUrl: '',
        bannerUrl: '',
        privacy: 'default',
        joinState: 'open',
        memberCount: 10,
        ownerId: 'usr_owner',
        memberVisibility: 'visible',
        membershipStatus: 'member',
        isRepresenting: false,
        ...overrides
    };
}

function membership(
    kind: MobileMyGroupMembershipRow['membershipKind'],
    overrides: Partial<MobileMyGroupRow> = {}
): MobileMyGroupMembershipRow {
    return { ...row(overrides), membershipKind: kind };
}

function response(status: number, data: string) {
    return { status, data };
}

describe('normalizeMyGroupRow', () => {
    it('reads the VRChat fields the row shows', () => {
        const normalized = normalizeMyGroupRow({
            id: 'grp_abc',
            name: '  Test Group ',
            shortCode: 'TEST',
            discriminator: '42',
            iconUrl: 'https://api.vrchat.cloud/api/1/file/file_1/2/file',
            privacy: 'private',
            joinState: 'request',
            memberCount: '128',
            ownerId: 'usr_owner',
            memberVisibility: 'friends',
            membershipStatus: 'member',
            isRepresenting: true
        });

        expect(normalized).not.toBeNull();
        expect(normalized?.groupId).toBe('grp_abc');
        expect(normalized?.name).toBe('Test Group');
        expect(normalized?.shortCode).toBe('TEST');
        expect(normalized?.discriminator).toBe('42');
        expect(normalized?.privacy).toBe('private');
        expect(normalized?.joinState).toBe('request');
        expect(normalized?.memberCount).toBe(128);
        expect(normalized?.ownerId).toBe('usr_owner');
        expect(normalized?.memberVisibility).toBe('friends');
        expect(normalized?.isRepresenting).toBe(true);
        // 文件地址折成缩略图地址。
        expect(normalized?.iconUrl).toContain('/image/file_1/2/128');
    });

    it('falls back to safe values when fields are missing', () => {
        const normalized = normalizeMyGroupRow({ id: 'grp_abc' });

        expect(normalized?.name).toBe('grp_abc');
        expect(normalized?.memberCount).toBe(0);
        expect(normalized?.memberVisibility).toBe('visible');
        expect(normalized?.ownerId).toBe('');
        expect(normalized?.iconUrl).toBe('');
    });

    it('reads the owner and visibility from nested records', () => {
        const normalized = normalizeMyGroupRow({
            groupId: 'grp_abc',
            owner: { id: 'usr_nested' },
            myMember: { visibility: 'hidden' }
        });

        expect(normalized?.ownerId).toBe('usr_nested');
        expect(normalized?.memberVisibility).toBe('hidden');
    });

    it('drops rows without a group id', () => {
        expect(normalizeMyGroupRow({ name: 'no id' })).toBeNull();
        expect(normalizeMyGroupRow('nope')).toBeNull();
        // 成员名单的行 id 可能是成员 id：不带 grp_ 前缀的不认。
        expect(groupIdOfRow({ id: 'gmemb_1' })).toBe('');
        expect(groupIdOfRow({ id: 'grp_1' })).toBe('grp_1');
        expect(groupIdOfRow({ group: { id: 'grp_nested' } })).toBe(
            'grp_nested'
        );
    });

    it('tags membership rows with their list', () => {
        const rows = normalizeMyGroupMembershipRows(
            [{ id: 'grp_a' }, { name: 'broken' }, { groupId: 'grp_b' }],
            'invited'
        );

        expect(rows.map((entry) => entry.groupId)).toEqual(['grp_a', 'grp_b']);
        expect(rows.every((entry) => entry.membershipKind === 'invited')).toBe(
            true
        );
    });
});

describe('parseMyGroupResponse', () => {
    it('returns the parsed json for a 2xx response', () => {
        expect(parseMyGroupResponse(response(200, '[{"id":"grp_1"}]'))).toEqual(
            [{ id: 'grp_1' }]
        );
    });

    it('throws the API message for a failed status', () => {
        expect(() =>
            parseMyGroupResponse(
                response(403, '{"error":{"message":"Not allowed"}}')
            )
        ).toThrow('Not allowed');
    });

    it('throws when the payload carries an error even on 200', () => {
        expect(() =>
            parseMyGroupResponse(response(200, '{"error":"bad request"}'))
        ).toThrow('bad request');
    });

    it('throws for an invalid json body', () => {
        expect(() => parseMyGroupResponse(response(200, '<html>'))).toThrow();
    });
});

describe('row helpers', () => {
    it('formats the group code', () => {
        expect(formatGroupCode(row())).toBe('GRP.1234');
        expect(formatGroupCode(row({ discriminator: '' }))).toBe('GRP');
        expect(formatGroupCode(row({ shortCode: '' }))).toBe('');
    });

    it('detects owned groups', () => {
        expect(isOwnGroup(row({ ownerId: 'usr_me' }), 'usr_me')).toBe(true);
        expect(isOwnGroup(row({ ownerId: 'usr_other' }), 'usr_me')).toBe(false);
        expect(isOwnGroup(row({ ownerId: '' }), 'usr_me')).toBe(false);
        expect(isOwnGroup(row({ ownerId: 'usr_me' }), null)).toBe(false);
    });

    it('matches the search against name and short code', () => {
        expect(matchesMyGroupQuery(row(), '')).toBe(true);
        expect(matchesMyGroupQuery(row(), '  ')).toBe(true);
        expect(matchesMyGroupQuery(row(), 'group')).toBe(true);
        expect(matchesMyGroupQuery(row(), 'GRP')).toBe(true);
        expect(matchesMyGroupQuery(row(), 'nope')).toBe(false);
    });

    it('sorts by name or by member count with a name tie-break', () => {
        const rows = [
            row({ groupId: 'grp_b', name: 'Beta', memberCount: 5 }),
            row({ groupId: 'grp_a', name: 'Alpha', memberCount: 5 }),
            row({ groupId: 'grp_c', name: 'Gamma', memberCount: 50 })
        ];

        expect(
            sortMyGroupRows(rows, 'alphabetical').map((entry) => entry.name)
        ).toEqual(['Alpha', 'Beta', 'Gamma']);
        expect(
            sortMyGroupRows(rows, 'members').map((entry) => entry.name)
        ).toEqual(['Alpha', 'Beta', 'Gamma']);
        // 不改原数组。
        expect(rows[0].name).toBe('Beta');
    });
});

describe('buildMyGroupsSections', () => {
    it('orders pending, owned / joined and blocked like the desktop page', () => {
        const sections = buildMyGroupsSections({
            groups: [
                row({ groupId: 'grp_joined', ownerId: 'usr_other' }),
                row({ groupId: 'grp_own', ownerId: 'usr_me' })
            ],
            invited: [membership('invited', { groupId: 'grp_invite' })],
            requested: [membership('requested', { groupId: 'grp_request' })],
            blocked: [membership('blocked', { groupId: 'grp_blocked' })],
            userId: 'usr_me',
            groupBy: 'ownership',
            sort: 'alphabetical',
            query: ''
        });

        expect(sections.map((section) => section.key)).toEqual([
            'pending',
            'own',
            'joined',
            'blocked'
        ]);
        expect(sections[0].memberships.map((entry) => entry.groupId)).toEqual([
            'grp_invite',
            'grp_request'
        ]);
        expect(sections[1].groups.map((entry) => entry.groupId)).toEqual([
            'grp_own'
        ]);
    });

    it('groups by member visibility', () => {
        const sections = buildMyGroupsSections({
            groups: [
                row({ groupId: 'grp_visible' }),
                row({ groupId: 'grp_hidden', memberVisibility: 'hidden' }),
                row({ groupId: 'grp_friends', memberVisibility: 'friends' })
            ],
            invited: [],
            requested: [],
            blocked: [],
            userId: 'usr_me',
            groupBy: 'visibility',
            sort: 'alphabetical',
            query: ''
        });

        expect(sections.map((section) => section.key)).toEqual([
            'hidden',
            'friends',
            'visible'
        ]);
    });

    it('filters only the joined groups by the search', () => {
        const sections = buildMyGroupsSections({
            groups: [row({ groupId: 'grp_match', name: 'Match' })],
            invited: [membership('invited', { groupId: 'grp_invite' })],
            requested: [],
            blocked: [],
            userId: 'usr_me',
            groupBy: 'ownership',
            sort: 'alphabetical',
            query: 'nope'
        });

        // 已加入的群组被搜掉了，但「邀请与申请」照桌面口径不过滤。
        expect(sections.map((section) => section.key)).toEqual(['pending']);
    });

    it('drops empty sections', () => {
        expect(
            buildMyGroupsSections({
                groups: [],
                invited: [],
                requested: [],
                blocked: [],
                userId: 'usr_me',
                groupBy: 'ownership',
                sort: 'alphabetical',
                query: ''
            })
        ).toEqual([]);
    });
});

describe('buildMyGroupsListRows', () => {
    it('flattens open sections and keeps only the header of collapsed ones', () => {
        const sections = buildMyGroupsSections({
            groups: [row({ groupId: 'grp_own', ownerId: 'usr_me' })],
            invited: [membership('invited', { groupId: 'grp_invite' })],
            requested: [],
            blocked: [membership('blocked', { groupId: 'grp_blocked' })],
            userId: 'usr_me',
            groupBy: 'ownership',
            sort: 'alphabetical',
            query: ''
        });

        const rows = buildMyGroupsListRows(
            sections,
            { ...MY_GROUPS_SECTION_DEFAULTS },
            'usr_me'
        );

        expect(rows.map((entry) => entry.key)).toEqual([
            'header:pending',
            'invited:grp_invite',
            'header:own',
            'group:grp_own',
            'header:blocked'
        ]);
        expect(rows[0]).toMatchObject({ kind: 'header', count: 1, open: true });
        expect(rows[3]).toMatchObject({ kind: 'group', isOwner: true });
        expect(rows[4]).toMatchObject({ kind: 'header', open: false });

        const expanded = buildMyGroupsListRows(
            sections,
            { ...MY_GROUPS_SECTION_DEFAULTS, blocked: true },
            'usr_me'
        );
        expect(expanded.map((entry) => entry.key)).toContain(
            'blocked:grp_blocked'
        );
    });

    it('uses fixed row heights', () => {
        expect(
            getMyGroupsRowHeight({
                kind: 'header',
                key: 'header:own',
                section: 'own',
                count: 1,
                open: true
            })
        ).toBe(44);
        expect(
            getMyGroupsRowHeight({
                kind: 'group',
                key: 'group:grp_1',
                row: row(),
                isOwner: false
            })
        ).toBe(72);
        expect(
            getMyGroupsRowHeight({
                kind: 'membership',
                key: 'invited:grp_1',
                row: membership('invited')
            })
        ).toBe(120);
    });
});
