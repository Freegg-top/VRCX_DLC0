import { describe, expect, it } from 'vitest';

import type { FriendRosterById } from '@/domain/friends/types';
import { parseLocation } from '@/shared/utils/location';

import {
    buildMobileCloudPredictionRows,
    buildMobileFriendNetworkResults,
    deriveMobileOwnerCandidates,
    markMobileOfficialRows,
    sortMobileOfficialRows,
    type MobileFriendNetworkCloudRow
} from './friendNetworkModel';

/**
 * 好友网络的纯逻辑：实例房主信号（排除自己 / 好友 / 重复）、官方行与云端预测行的
 * 来源隔离与排序。
 */

function friendRow(
    id: string,
    location: string | null
): FriendRosterById[string] {
    return {
        id,
        displayName: id,
        username: id,
        tags: [],
        $presence: location
            ? {
                  kind: 'online',
                  place: {
                      location: parseLocation(location),
                      travelingTo: null
                  },
                  platform: '',
                  onlineSinceMs: null
              }
            : { kind: 'offline', sinceMs: null },
        $trustLevel: '',
        $friendNumber: 0,
        $trustClass: '',
        $trustSortNum: 0,
        $isModerator: false,
        $isTroll: false,
        $isProbableTroll: false,
        $platform: ''
    };
}

function cloudRow(
    id: string,
    overrides: Partial<MobileFriendNetworkCloudRow> = {}
): MobileFriendNetworkCloudRow {
    return {
        id,
        displayName: id,
        iconUrl: '',
        coSeenCount: 1,
        lastSeen: '',
        ...overrides
    };
}

describe('deriveMobileOwnerCandidates', () => {
    it('只收 friends / friends+ 实例的房主，并排除自己 / 好友本人 / 已是好友的房主', () => {
        const friendsById: FriendRosterById = {
            usr_a: friendRow('usr_a', 'wrld_x:1~friends(usr_owner_a)'),
            usr_b: friendRow('usr_b', 'wrld_x:2~hidden(usr_owner_b)'),
            usr_c: friendRow('usr_c', 'wrld_x:3~private(usr_owner_c)'),
            usr_d: friendRow('usr_d', 'wrld_x:4~friends(usr_self)'),
            usr_e: friendRow('usr_e', 'wrld_x:5~friends(usr_e)'),
            usr_f: friendRow('usr_f', 'wrld_x:6~friends(usr_a)'),
            usr_g: friendRow('usr_g', null)
        };

        const pool = deriveMobileOwnerCandidates(friendsById, 'usr_self');

        expect(pool.map((user) => user.userId)).toEqual([
            'usr_owner_a',
            'usr_owner_b'
        ]);
        expect(pool.every((user) => user.isOwner)).toBe(true);
        // 房主信号本身没有名字（界面用行档案补名，缺失回退 id）。
        expect(pool.every((user) => user.displayName === '')).toBe(true);
    });

    it('同一位房主只出现一次；名册为空时给空池', () => {
        const friendsById: FriendRosterById = {
            usr_a: friendRow('usr_a', 'wrld_x:1~friends(usr_owner)'),
            usr_b: friendRow('usr_b', 'wrld_x:2~friends(usr_owner)')
        };

        expect(
            deriveMobileOwnerCandidates(friendsById, 'usr_self')
        ).toHaveLength(1);
        expect(deriveMobileOwnerCandidates({}, 'usr_self')).toEqual([]);
    });
});

describe('cloud prediction rows', () => {
    it('隔离名单不可知时 fail-closed：一个云端行都不给', () => {
        expect(
            buildMobileCloudPredictionRows([cloudRow('usr_x')], {
                isolatedIds: null
            })
        ).toEqual([]);
    });

    it('排除已是好友 / 官方结果里已出现 / 选中的好友本人 / 隔离玩家', () => {
        const rows = buildMobileCloudPredictionRows(
            [
                cloudRow('usr_friend'),
                cloudRow('usr_official'),
                cloudRow('usr_selected'),
                cloudRow('usr_isolated'),
                cloudRow('usr_keep')
            ],
            {
                isolatedIds: new Set(['usr_isolated']),
                knownFriendIds: new Set(['usr_friend']),
                officialRows: [
                    { userId: 'usr_official', displayName: '', isOwner: true }
                ],
                selectedFriendId: 'usr_selected'
            }
        );

        expect(rows.map((row) => row.userId)).toEqual(['usr_keep']);
        expect(rows[0].source).toBe('cloud');
    });

    it('按同处次数倒序、其次按最后同处时间倒序，并去重（重复 id 保留第一条）', () => {
        const rows = buildMobileCloudPredictionRows(
            [
                cloudRow('usr_a', { coSeenCount: 1, lastSeen: '2026-12-01' }),
                cloudRow('usr_b', { coSeenCount: 5, lastSeen: '2026-12-02' }),
                cloudRow('usr_c', { coSeenCount: 5, lastSeen: '2026-12-09' }),
                cloudRow('usr_b', { coSeenCount: 99 })
            ],
            { isolatedIds: new Set() }
        );

        expect(rows.map((row) => row.userId)).toEqual([
            'usr_c',
            'usr_b',
            'usr_a'
        ]);
        expect(rows[1].cloudPrediction).toEqual({
            count: 5,
            lastSeen: '2026-12-02'
        });
    });
});

describe('result rows', () => {
    it('官方行在前、云端行在后；官方行按展示名排序', () => {
        const official = sortMobileOfficialRows(
            markMobileOfficialRows([
                { userId: 'usr_z', displayName: 'Zed', isOwner: true },
                { userId: 'usr_a', displayName: 'Ann', isOwner: true },
                { userId: 'usr_n', displayName: '', isOwner: true }
            ])
        );
        const cloud = buildMobileCloudPredictionRows([cloudRow('usr_c')], {
            isolatedIds: new Set()
        });

        const rows = buildMobileFriendNetworkResults(official, cloud);

        expect(rows.map((row) => row.userId)).toEqual([
            'usr_a',
            'usr_n',
            'usr_z',
            'usr_c'
        ]);
        expect(rows.slice(0, 3).every((row) => row.source === 'official')).toBe(
            true
        );
        expect(rows[3].source).toBe('cloud');
    });
});
