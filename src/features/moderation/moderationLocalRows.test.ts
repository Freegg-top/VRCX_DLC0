import { describe, expect, it } from 'vitest';

import { buildModerationRows } from './moderationLocalRows';

const owner = { sourceUserId: 'usr_self', sourceDisplayName: 'Self' };

describe('buildModerationRows', () => {
    it('expands block and mute into one row each', () => {
        const rows = buildModerationRows(
            [
                {
                    userId: 'usr_target',
                    updatedAt: '2026-07-08T02:07:00.000Z',
                    displayName: 'Target User',
                    block: true,
                    mute: true
                }
            ],
            owner
        );

        expect(rows).toEqual([
            {
                id: 'usr_self:usr_target',
                type: 'block',
                sourceUserId: 'usr_self',
                sourceDisplayName: 'Self',
                targetUserId: 'usr_target',
                targetDisplayName: 'Target User',
                created: '2026-07-08T02:07:00.000Z'
            },
            {
                id: 'usr_self:usr_target',
                type: 'mute',
                sourceUserId: 'usr_self',
                sourceDisplayName: 'Self',
                targetUserId: 'usr_target',
                targetDisplayName: 'Target User',
                created: '2026-07-08T02:07:00.000Z'
            }
        ]);
    });

    it('skips entries without an active flag or target id', () => {
        expect(
            buildModerationRows(
                [
                    {
                        userId: 'usr_idle',
                        updatedAt: '',
                        displayName: 'Idle',
                        block: false,
                        mute: false
                    },
                    {
                        userId: '   ',
                        updatedAt: '',
                        displayName: 'Blank',
                        block: true,
                        mute: false
                    }
                ],
                owner
            )
        ).toEqual([]);
    });

    it('falls back to the target id when the entry has no display name', () => {
        const rows = buildModerationRows(
            [
                {
                    userId: 'usr_target',
                    updatedAt: '',
                    displayName: '  ',
                    block: false,
                    mute: true
                }
            ],
            owner
        );

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            type: 'mute',
            targetDisplayName: 'usr_target',
            created: ''
        });
    });
});
