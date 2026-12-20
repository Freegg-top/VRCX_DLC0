import { describe, expect, it } from 'vitest';

import { isAlreadyGroupMemberError } from './vrchatGroupInviteError';
import { createRequestError } from './vrchatRequest';

function inviteError(message: string, status = 400) {
    return createRequestError(message, status, 'groups/grp_1/invites');
}

describe('isAlreadyGroupMemberError', () => {
    it.each([
        'Zed Yang is already a member of this group.',
        'Zed Yang is already a member of this group․',
        'Zed Yang is already a member of this group',
        'Zed Yang is already a member of this group。',
        'User Zed Yang is already a member of this group.',
        'Zed Yang is already a member of the group.',
        '  Zed Yang is already a member of this group.  '
    ])('recognizes %s', (message) => {
        expect(isAlreadyGroupMemberError(inviteError(message))).toBe(true);
    });

    it('ignores the same wording on other statuses', () => {
        expect(
            isAlreadyGroupMemberError(
                inviteError('Zed Yang is already a member of this group.', 403)
            )
        ).toBe(false);
        expect(
            isAlreadyGroupMemberError(
                inviteError('Zed Yang is already a member of this group.', 200)
            )
        ).toBe(false);
    });

    it('ignores errors that are not VRChat request errors', () => {
        expect(
            isAlreadyGroupMemberError(
                new Error('Zed Yang is already a member of this group.')
            )
        ).toBe(false);
        expect(isAlreadyGroupMemberError(null)).toBe(false);
        expect(isAlreadyGroupMemberError('already a member')).toBe(false);
    });

    it('ignores other 400 failures', () => {
        expect(
            isAlreadyGroupMemberError(
                inviteError('You cannot invite yourself to a group.')
            )
        ).toBe(false);
        expect(
            isAlreadyGroupMemberError(
                inviteError('Group invite limit reached.')
            )
        ).toBe(false);
    });
});
