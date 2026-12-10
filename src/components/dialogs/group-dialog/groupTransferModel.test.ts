import { describe, expect, it } from 'vitest';

import {
    failedGroupTransferRequirements,
    filterTransferCandidates,
    groupTransferRequirementsMet,
    parseGroupTransferRequirements,
    transferCandidateDisplayName,
    transferCandidateUserId
} from './groupTransferModel';

describe('parseGroupTransferRequirements', () => {
    it('lists every requirement in a stable order', () => {
        const rows = parseGroupTransferRequirements({
            requirements: {
                targetIsGroupMember: true,
                hasVerifiedEmail: false,
                groupNotMonetized: true,
                targetCanOwnMoreGroups: true,
                hasVRCPlus: true
            }
        });

        expect(rows.map((row) => row.key)).toEqual([
            'groupNotMonetized',
            'hasVRCPlus',
            'hasVerifiedEmail',
            'targetCanOwnMoreGroups',
            'targetIsGroupMember'
        ]);
        expect(rows.map((row) => row.met)).toEqual([
            true,
            true,
            false,
            true,
            true
        ]);
        expect(rows[2].labelKey).toBe(
            'dialog.group.transfer.requirements.has_verified_email'
        );
        expect(rows[2].reasonKey).toBe(
            'dialog.group.transfer.requirements.has_verified_email_reason'
        );
        expect(rows.every((row) => row.known)).toBe(true);
    });

    it('keeps unknown requirement keys instead of dropping them', () => {
        const rows = parseGroupTransferRequirements({
            requirements: {
                hasVRCPlus: true,
                targetNeedsSomethingNew: false
            }
        });

        expect(rows.map((row) => row.key)).toEqual([
            'hasVRCPlus',
            'targetNeedsSomethingNew'
        ]);
        const unknown = rows[1];
        expect(unknown.known).toBe(false);
        expect(unknown.met).toBe(false);
        expect(unknown.labelKey).toBe(
            'dialog.group.transfer.requirements.unknown'
        );
        expect(unknown.reasonKey).toBe('');
    });

    it('accepts a bare requirements record and tolerates junk', () => {
        expect(
            parseGroupTransferRequirements({ hasVRCPlus: true }).map(
                (row) => row.key
            )
        ).toEqual(['hasVRCPlus']);
        expect(parseGroupTransferRequirements(null)).toEqual([]);
        expect(parseGroupTransferRequirements('nope')).toEqual([]);
    });

    it('treats missing keys as absent and non-boolean values as unmet', () => {
        const rows = parseGroupTransferRequirements({
            requirements: { hasVRCPlus: 'yes', groupNotMonetized: 0 }
        });
        expect(rows.map((row) => row.key)).toEqual([
            'groupNotMonetized',
            'hasVRCPlus'
        ]);
        expect(rows.every((row) => row.met)).toBe(false);
    });
});

describe('groupTransferRequirementsMet', () => {
    it('is false when any requirement is unmet', () => {
        const rows = parseGroupTransferRequirements({
            requirements: {
                groupNotMonetized: true,
                hasVRCPlus: false,
                hasVerifiedEmail: true,
                targetCanOwnMoreGroups: true,
                targetIsGroupMember: true
            }
        });

        expect(groupTransferRequirementsMet(rows)).toBe(false);
        expect(
            failedGroupTransferRequirements(rows).map((row) => row.key)
        ).toEqual(['hasVRCPlus']);
    });

    it('is true when everything is met and when the backend sends nothing', () => {
        const rows = parseGroupTransferRequirements({
            requirements: {
                groupNotMonetized: true,
                hasVRCPlus: true,
                hasVerifiedEmail: true,
                targetCanOwnMoreGroups: true,
                targetIsGroupMember: true
            }
        });

        expect(groupTransferRequirementsMet(rows)).toBe(true);
        expect(failedGroupTransferRequirements(rows)).toEqual([]);
        // 旧版行为：没有失败项就放行。
        expect(groupTransferRequirementsMet([])).toBe(true);
    });
});

describe('transfer candidates', () => {
    const rows = [
        {
            userId: 'usr_owner',
            user: { id: 'usr_owner', displayName: 'Owner' }
        },
        {
            userId: 'usr_member',
            user: { id: 'usr_member', displayName: 'Member' }
        },
        { user: { id: 'usr_fallback', displayName: 'Fallback' } }
    ];

    it('reads the user id and display name with fallbacks', () => {
        expect(transferCandidateUserId(rows[0])).toBe('usr_owner');
        expect(transferCandidateUserId(rows[2])).toBe('usr_fallback');
        expect(transferCandidateUserId('nope')).toBe('');
        expect(transferCandidateDisplayName(rows[1])).toBe('Member');
        expect(transferCandidateDisplayName({ userId: 'usr_x' })).toBe('usr_x');
    });

    it('excludes the current owner from the search results', () => {
        expect(
            filterTransferCandidates(rows, 'usr_owner').map((row) =>
                transferCandidateUserId(row)
            )
        ).toEqual(['usr_member', 'usr_fallback']);
        expect(filterTransferCandidates(rows, '')).toHaveLength(3);
    });
});
