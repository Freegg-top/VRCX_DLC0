import { describe, expect, it } from 'vitest';

import type {
    LocalModerationOutput,
    RemoteModerationRow
} from '../../bindings';
import {
    buildLocalModerationRows,
    canRemoveModerationRow,
    filterModerationRows,
    getMobileModerationRowKey,
    isLiftableModerationType,
    matchesModerationSearch,
    moderationActionLabelKey,
    moderationTypeLabelKey,
    normalizeModerationSelectedTypes,
    resolveMobileModerationScope,
    sortModerationRowsDesc
} from './moderationModel';

function row(
    overrides: Partial<RemoteModerationRow> = {}
): RemoteModerationRow {
    return {
        id: 'mod_1',
        type: 'block',
        sourceUserId: 'usr_self',
        sourceDisplayName: 'Me',
        targetUserId: 'usr_target',
        targetDisplayName: 'Target',
        created: '2026-12-01T00:00:00.000Z',
        ...overrides
    };
}

function localEntry(
    overrides: Partial<LocalModerationOutput> = {}
): LocalModerationOutput {
    return {
        userId: 'usr_target',
        updatedAt: '2026-12-02T00:00:00.000Z',
        displayName: 'Target',
        block: true,
        mute: false,
        ...overrides
    };
}

describe('resolveMobileModerationScope', () => {
    it('uses the session account and no scope argument for a single account', () => {
        expect(
            resolveMobileModerationScope({
                mode: 'single',
                focusedUserId: null,
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'single',
            viewUserId: 'usr_self',
            actingUserId: null,
            ownerUserIds: null,
            reason: null
        });
    });

    it('follows the focused account even when it is not the session account', () => {
        expect(
            resolveMobileModerationScope({
                mode: 'focused',
                focusedUserId: 'usr_other',
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'focused',
            viewUserId: 'usr_other',
            actingUserId: 'usr_other',
            ownerUserIds: ['usr_other'],
            reason: null
        });
    });

    it('keeps the main session path when the focused account is the session account', () => {
        const scope = resolveMobileModerationScope({
            mode: 'focused',
            focusedUserId: 'usr_self',
            activeUserId: 'usr_self'
        });
        expect(scope.actingUserId).toBeNull();
        // 聚焦态照桌面口径仍传 [账号]：否则会退回合流，把别的账号混进来。
        expect(scope.ownerUserIds).toEqual(['usr_self']);
    });

    it('refuses the merged view and a missing account instead of guessing', () => {
        expect(
            resolveMobileModerationScope({
                mode: 'aggregate',
                focusedUserId: null,
                activeUserId: 'usr_self'
            })
        ).toEqual({
            mode: 'aggregate',
            viewUserId: '',
            actingUserId: null,
            ownerUserIds: null,
            reason: 'aggregate'
        });
        expect(
            resolveMobileModerationScope({
                mode: 'single',
                focusedUserId: null,
                activeUserId: ''
            }).reason
        ).toBe('no-account');
    });
});

describe('buildLocalModerationRows', () => {
    it('expands the effective block / mute flags into one row per type', () => {
        const rows = buildLocalModerationRows(
            [localEntry({ block: true, mute: true })],
            { userId: 'usr_self', displayName: 'Me' }
        );
        expect(rows.map((entry) => entry.type)).toEqual(['block', 'mute']);
        expect(rows[0]).toEqual({
            id: 'usr_self:usr_target',
            type: 'block',
            sourceUserId: 'usr_self',
            sourceDisplayName: 'Me',
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            created: '2026-12-02T00:00:00.000Z'
        });
    });

    it('skips entries without a user id and falls back to the id for the name', () => {
        const rows = buildLocalModerationRows(
            [
                localEntry({ userId: '  ' }),
                localEntry({
                    userId: 'usr_b',
                    displayName: '',
                    block: false,
                    mute: true
                })
            ],
            { userId: 'usr_self', displayName: '' }
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].targetDisplayName).toBe('usr_b');
    });
});

describe('sortModerationRowsDesc', () => {
    it('sorts by creation time, newest first', () => {
        const rows = sortModerationRowsDesc([
            row({ id: 'a', created: '2026-12-01T00:00:00.000Z' }),
            row({ id: 'b', created: '2026-12-03T00:00:00.000Z' }),
            row({ id: 'c', created: '2026-12-02T00:00:00.000Z' })
        ]);
        expect(rows.map((entry) => entry.id)).toEqual(['b', 'c', 'a']);
    });

    it('falls back to the id when timestamps are not comparable', () => {
        const rows = sortModerationRowsDesc([
            row({ id: 'a', created: 'not-a-date' }),
            row({ id: 'b', created: '2026-12-03T00:00:00.000Z' })
        ]);
        expect(rows.map((entry) => entry.id)).toEqual(['b', 'a']);
    });
});

describe('filterModerationRows', () => {
    const rows = [
        row({ id: 'a', type: 'block', targetDisplayName: 'Alice' }),
        row({ id: 'b', type: 'mute', targetDisplayName: 'Bob' }),
        row({
            id: 'c',
            type: 'unblock',
            targetDisplayName: 'Carol',
            sourceDisplayName: 'Other Me'
        })
    ];

    it('keeps every type when nothing is selected', () => {
        expect(
            filterModerationRows(rows, { selectedTypes: [], searchQuery: '' })
        ).toHaveLength(3);
    });

    it('filters by the selected types', () => {
        expect(
            filterModerationRows(rows, {
                selectedTypes: ['block', 'unblock'],
                searchQuery: ''
            }).map((entry) => entry.id)
        ).toEqual(['a', 'c']);
    });

    it('matches the keyword against source and target names', () => {
        expect(
            filterModerationRows(rows, {
                selectedTypes: [],
                searchQuery: 'other'
            }).map((entry) => entry.id)
        ).toEqual(['c']);
        expect(matchesModerationSearch(rows[0], 'ALI')).toBe(true);
        expect(matchesModerationSearch(rows[0], 'bob')).toBe(false);
    });
});

describe('row helpers', () => {
    it('builds stable keys with and without an id', () => {
        expect(getMobileModerationRowKey(row())).toBe('mod_1:block');
        expect(
            getMobileModerationRowKey(
                row({ id: '', type: 'mute', created: '2026-12-01' })
            )
        ).toBe('mute:usr_self:usr_target:2026-12-01');
    });

    it('maps types to label keys and action labels', () => {
        expect(moderationTypeLabelKey('muteChat')).toBe(
            'moderation.type.muteChat'
        );
        expect(moderationTypeLabelKey('weird')).toBe('moderation.type.unknown');
        expect(moderationActionLabelKey('block')).toBe(
            'moderation.action_unblock'
        );
        expect(moderationActionLabelKey('interactOff')).toBe(
            'moderation.action_interact_on'
        );
        expect(moderationActionLabelKey('unblock')).toBe(
            'moderation.action_remove'
        );
        expect(isLiftableModerationType('mute')).toBe(true);
        expect(isLiftableModerationType('unmute')).toBe(false);
    });

    it('drops unknown values from persisted type filters', () => {
        expect(
            normalizeModerationSelectedTypes(['block', 'nope', 1, 'mute'])
        ).toEqual(['block', 'mute']);
        expect(normalizeModerationSelectedTypes('block')).toEqual([]);
    });

    it('only allows removing rows owned by the view account', () => {
        const scope = resolveMobileModerationScope({
            mode: 'single',
            focusedUserId: null,
            activeUserId: 'usr_self'
        });
        expect(canRemoveModerationRow(row(), scope)).toBe(true);
        expect(
            canRemoveModerationRow(row({ sourceUserId: 'usr_other' }), scope)
        ).toBe(false);
        expect(canRemoveModerationRow(row({ sourceUserId: '' }), scope)).toBe(
            false
        );
        expect(
            canRemoveModerationRow(
                row(),
                resolveMobileModerationScope({
                    mode: 'aggregate',
                    focusedUserId: null,
                    activeUserId: 'usr_self'
                })
            )
        ).toBe(false);
    });
});
