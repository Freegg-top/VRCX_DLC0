import { describe, expect, it } from 'vitest';

import { memberRoleIds } from './memberRoleIds';

describe('memberRoleIds', () => {
    it('unions roleIds with mRoleIds without duplicates', () => {
        expect(
            memberRoleIds({
                roleIds: ['grol_member', 'grol_mod'],
                mRoleIds: ['grol_mod', 'grol_owner']
            })
        ).toEqual(['grol_member', 'grol_mod', 'grol_owner']);
    });

    it('reads management-only myMember payloads', () => {
        // 群组资料里的 myMember：没有「查看角色」权限时只回 mRoleIds。
        expect(
            memberRoleIds({
                membershipStatus: 'member',
                mRoleIds: ['grol_admin']
            })
        ).toEqual(['grol_admin']);
        expect(
            memberRoleIds({ roleIds: [], mRoleIds: ['grol_admin'] })
        ).toEqual(['grol_admin']);
    });

    it('treats missing members and non-array role lists as empty', () => {
        expect(memberRoleIds(null)).toEqual([]);
        expect(memberRoleIds(undefined)).toEqual([]);
        expect(memberRoleIds({})).toEqual([]);
        expect(
            memberRoleIds({
                roleIds: 'grol_mod',
                mRoleIds: null
            })
        ).toEqual([]);
        expect(
            memberRoleIds({
                roleIds: [null, 42, '', 'grol_mod'],
                mRoleIds: []
            })
        ).toEqual(['grol_mod']);
    });
});
