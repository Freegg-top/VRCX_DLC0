// 「好友的好友」云端预测行的纯函数测试（移植自旧版 friendNetworkCloud.test.js）。

import { describe, expect, it } from 'vitest';

import type { CloudMutualFallbackRow } from '@/services/dlcxMutualFallback';

import {
    buildCloudPredictionRows,
    markOfficialRows
} from './friendNetworkCloud';
import type { FriendNetworkPoolUser } from './friendNetworkPool';

const SELECTED_FRIEND_ID = 'usr_friend';

function cloudRow(
    id: string,
    coSeenCount: number,
    lastSeen = '2026-01-01T00:00:00Z'
): CloudMutualFallbackRow {
    return {
        id,
        displayName: `Name ${id}`,
        iconUrl: '',
        coSeenCount,
        lastSeen
    };
}

function poolUser(userId: string): FriendNetworkPoolUser {
    return {
        userId,
        displayName: `Name ${userId}`,
        joinCount: 2,
        lastSeen: '2026-01-01T00:00:00Z',
        isOwner: false
    };
}

describe('markOfficialRows', () => {
    it('tags local rows with the official source and keeps their log fields', () => {
        expect(markOfficialRows([poolUser('usr_met_a')])).toEqual([
            {
                userId: 'usr_met_a',
                displayName: 'Name usr_met_a',
                joinCount: 2,
                lastSeen: '2026-01-01T00:00:00Z',
                isOwner: false,
                source: 'official'
            }
        ]);
    });
});

describe('buildCloudPredictionRows', () => {
    it('returns nothing when the isolation list is unknown (fail-closed)', () => {
        expect(
            buildCloudPredictionRows([cloudRow('usr_cloud', 3)], {
                isolatedIds: null
            })
        ).toEqual([]);
        expect(
            buildCloudPredictionRows(null, { isolatedIds: new Set() })
        ).toEqual([]);
    });

    it('builds cloud rows with their prediction basis', () => {
        expect(
            buildCloudPredictionRows(
                [cloudRow('usr_cloud', 3, '2026-02-02T00:00:00Z')],
                { isolatedIds: new Set() }
            )
        ).toEqual([
            {
                userId: 'usr_cloud',
                displayName: 'Name usr_cloud',
                joinCount: 0,
                lastSeen: '',
                isOwner: false,
                source: 'cloud',
                cloudPrediction: {
                    count: 3,
                    lastSeen: '2026-02-02T00:00:00Z'
                }
            }
        ]);
    });

    it('excludes friends, official rows, the selected friend and isolated players', () => {
        const rows = buildCloudPredictionRows(
            [
                cloudRow('usr_cloud', 5),
                cloudRow('usr_known_friend', 9),
                cloudRow('usr_met_a', 9),
                cloudRow(SELECTED_FRIEND_ID, 9),
                cloudRow('usr_isolated', 9)
            ],
            {
                isolatedIds: new Set(['usr_isolated']),
                knownFriendIds: new Set(['usr_known_friend']),
                officialRows: [poolUser('usr_met_a')],
                selectedFriendId: SELECTED_FRIEND_ID
            }
        );

        expect(rows.map((row) => row.userId)).toEqual(['usr_cloud']);
    });

    it('sorts by co-seen count and then by last seen time', () => {
        const rows = buildCloudPredictionRows(
            [
                cloudRow('usr_low', 1, '2026-03-01T00:00:00Z'),
                cloudRow('usr_high', 9, '2026-01-01T00:00:00Z'),
                cloudRow('usr_mid_old', 4, '2026-01-01T00:00:00Z'),
                cloudRow('usr_mid_new', 4, '2026-05-01T00:00:00Z')
            ],
            { isolatedIds: new Set() }
        );

        expect(rows.map((row) => row.userId)).toEqual([
            'usr_high',
            'usr_mid_new',
            'usr_mid_old',
            'usr_low'
        ]);
    });

    it('drops duplicated and blank ids', () => {
        const rows = buildCloudPredictionRows(
            [
                cloudRow('usr_cloud', 1),
                cloudRow('usr_cloud', 1),
                cloudRow('', 2)
            ],
            { isolatedIds: new Set() }
        );

        expect(rows.map((row) => row.userId)).toEqual(['usr_cloud']);
    });
});
