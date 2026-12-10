import { describe, expect, it } from 'vitest';

import type { GroupInstanceRecord } from '@/domain/entities/group';
import {
    createGroupInstancesState,
    type GroupInstancesState
} from '@/state/runtimeStore';

import { resolveVisibleGroupInstances } from './groupInstancesScope';

const ACTIVE_ENDPOINT = 'https://api.vrchat.cloud/api/1';

function instance(
    location: string,
    overrides: Partial<GroupInstanceRecord> = {}
): GroupInstanceRecord {
    return {
        id: location,
        location,
        groupId: 'grp_1',
        ...overrides
    } as GroupInstanceRecord;
}

function slot(
    userId: string,
    instances: GroupInstanceRecord[],
    overrides: Partial<GroupInstancesState> = {}
): GroupInstancesState {
    return {
        ...createGroupInstancesState(),
        status: 'ready',
        userId,
        endpoint: ACTIVE_ENDPOINT,
        instances,
        groupOrder: ['grp_1'],
        ...overrides
    };
}

function resolve(
    overrides: Partial<Parameters<typeof resolveVisibleGroupInstances>[0]> = {}
) {
    return resolveVisibleGroupInstances({
        multiAccountUi: false,
        focusedUserId: null,
        activeUserId: 'usr_a',
        activeEndpoint: ACTIVE_ENDPOINT,
        mainSlot: slot('usr_a', [instance('wrld_1:1')]),
        slotsByOwner: {},
        accountOrder: ['usr_a', 'usr_b'],
        isOwnerOnline: () => true,
        ...overrides
    });
}

describe('resolveVisibleGroupInstances', () => {
    it('keeps the single-account path on the main slot only', () => {
        const view = resolve({
            slotsByOwner: {
                usr_b: slot('usr_b', [instance('wrld_2:2')])
            }
        });

        expect(view.mode).toBe('single');
        expect(view.instances.map((row) => row.instance.location)).toEqual([
            'wrld_1:1'
        ]);
        // 单账号用户不显示纹章。
        expect(view.instances[0].ownerUserIds).toEqual([]);
    });

    it('shows nothing when the main slot belongs to another account', () => {
        const view = resolve({
            mainSlot: slot('usr_stale', [instance('wrld_1:1')])
        });

        expect(view.instances).toEqual([]);
    });

    it('shows only the focused account instances while focused', () => {
        const view = resolve({
            multiAccountUi: true,
            focusedUserId: 'usr_b',
            slotsByOwner: {
                usr_b: slot('usr_b', [instance('wrld_2:2')])
            }
        });

        expect(view.mode).toBe('focused');
        expect(view.instances.map((row) => row.instance.location)).toEqual([
            'wrld_2:2'
        ]);
        expect(view.instances[0].ownerUserIds).toEqual([]);
    });

    it('reads the main slot when the focused account is the active one', () => {
        const view = resolve({
            multiAccountUi: true,
            focusedUserId: 'usr_a',
            slotsByOwner: {
                usr_b: slot('usr_b', [instance('wrld_2:2')])
            }
        });

        expect(view.mode).toBe('focused');
        expect(view.instances.map((row) => row.instance.location)).toEqual([
            'wrld_1:1'
        ]);
    });

    it('shows nothing for a focused account without a projection', () => {
        const view = resolve({
            multiAccountUi: true,
            focusedUserId: 'usr_missing'
        });

        expect(view.mode).toBe('focused');
        expect(view.instances).toEqual([]);
        expect(view.status).toBe('idle');
    });

    it('merges online accounts and records the owners of shared instances', () => {
        const view = resolve({
            multiAccountUi: true,
            slotsByOwner: {
                usr_b: slot('usr_b', [
                    instance('wrld_1:1'),
                    instance('wrld_2:2')
                ])
            }
        });

        expect(view.mode).toBe('aggregate');
        expect(view.instances.map((row) => row.instance.location)).toEqual([
            'wrld_1:1',
            'wrld_2:2'
        ]);
        // 同一实例跨账号去重（保留先见的活跃账号那条），并记下两个账号。
        expect(view.instances[0].ownerUserIds).toEqual(['usr_a', 'usr_b']);
        expect(view.instances[1].ownerUserIds).toEqual(['usr_b']);
    });

    it('skips offline accounts in the aggregate view', () => {
        const view = resolve({
            multiAccountUi: true,
            slotsByOwner: {
                usr_b: slot('usr_b', [instance('wrld_2:2')])
            },
            isOwnerOnline: (ownerUserId) => ownerUserId === 'usr_a'
        });

        expect(view.instances.map((row) => row.instance.location)).toEqual([
            'wrld_1:1'
        ]);
    });

    it('merges group order without duplicates and keeps the first-seen order', () => {
        const view = resolve({
            multiAccountUi: true,
            mainSlot: slot('usr_a', [instance('wrld_1:1')], {
                groupOrder: ['grp_1', 'grp_2']
            }),
            slotsByOwner: {
                usr_b: slot('usr_b', [instance('wrld_2:2')], {
                    groupOrder: ['grp_2', 'grp_3']
                })
            }
        });

        expect(view.groupOrder).toEqual(['grp_1', 'grp_2', 'grp_3']);
    });

    it('reports an error only when no instance is available', () => {
        const failed = resolve({
            multiAccountUi: true,
            mainSlot: slot('usr_a', [], {
                status: 'error',
                error: 'boom'
            })
        });

        expect(failed.status).toBe('error');
        expect(failed.error).toBe('boom');

        const withRows = resolve({
            multiAccountUi: true,
            mainSlot: slot('usr_a', [instance('wrld_1:1')], {
                status: 'error',
                error: 'boom'
            })
        });

        expect(withRows.status).toBe('ready');
    });

    it('ignores an offline secondary account that still has a stale slot', () => {
        const view = resolve({
            multiAccountUi: true,
            slotsByOwner: {
                usr_b: slot('usr_b', [instance('wrld_2:2')])
            },
            accountOrder: ['usr_a', 'usr_b'],
            isOwnerOnline: () => false
        });

        // 活跃账号的主 slot 不受在线判定影响（它就是当前会话）。
        expect(view.instances.map((row) => row.instance.location)).toEqual([
            'wrld_1:1'
        ]);
    });
});
