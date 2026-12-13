// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { FriendAvatarUsageRow } from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFriendAvatarsStore } from '../state/mobileFriendAvatarsStore';
import {
    fetchMobileFriendAvatarDetail,
    loadMobileFriendAvatarMemo,
    loadMobileFriendAvatars,
    refreshMobileFriendAvatars,
    requestMobileFriendAvatarDeletionProbes,
    resetMobileFriendAvatars,
    saveMobileFriendAvatarMemo,
    selectMobileFriendAvatarsFriend,
    setMobileFriendAvatarsSegment,
    showMoreMobileFriendAvatars
} from './mobileFriendAvatarsController';

/**
 * 好友模型控制器：两个分段的取数口径（单账号不传范围 / 聚焦显式传范围）、
 * 加载 / 失败保留行 / 宿主不可用 / 聚合态不发命令 / 迟到结果丢弃、
 * 已删除懒探测（缓存 + 限流）、详情回落与本地备注。
 */
const mocks = vi.hoisted(() => ({
    appFriendAvatarUsage: vi.fn(),
    appVrchatAvatarListByUserGet: vi.fn(),
    appFriendAvatarDeleted: vi.fn(),
    appFriendAvatarProbeDeletion: vi.fn(),
    appAvatarGet: vi.fn(),
    appMemoGetAvatar: vi.fn(),
    appMemoSaveAvatar: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendAvatarUsage: (...args: unknown[]) =>
            mocks.appFriendAvatarUsage(...args),
        appVrchatAvatarListByUserGet: (...args: unknown[]) =>
            mocks.appVrchatAvatarListByUserGet(...args),
        appFriendAvatarDeleted: (...args: unknown[]) =>
            mocks.appFriendAvatarDeleted(...args),
        appFriendAvatarProbeDeletion: (...args: unknown[]) =>
            mocks.appFriendAvatarProbeDeletion(...args),
        appAvatarGet: (...args: unknown[]) => mocks.appAvatarGet(...args),
        appMemoGetAvatar: (...args: unknown[]) =>
            mocks.appMemoGetAvatar(...args),
        appMemoSaveAvatar: (...args: unknown[]) =>
            mocks.appMemoSaveAvatar(...args)
    }
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function usageRow(
    overrides: Partial<FriendAvatarUsageRow> = {}
): FriendAvatarUsageRow {
    return {
        userId: 'usr_friend',
        displayName: 'Alpha',
        ownerId: 'usr_owner',
        avatarName: 'Avatar A',
        thumbnailUrl: 'https://api.test/image/file_aaa-1/4/256',
        imageUrl: '',
        firstSeenAt: '2026-12-01T00:00:00.000Z',
        lastSeenAt: '2026-12-05T00:00:00.000Z',
        useCount: 2,
        ...overrides
    };
}

describe('mobileFriendAvatarsController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        window.__TAURI_INTERNALS__ = {};
        resetMobileFriendAvatars();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('没有选中好友：不发命令，停在 idle', async () => {
        await loadMobileFriendAvatars();

        expect(mocks.appFriendAvatarUsage).not.toHaveBeenCalled();
        expect(useMobileFriendAvatarsStore.getState().status).toBe('idle');
    });

    it('单账号：观察记录按当前会话取数，不传 ownerUserIds', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([usageRow()]);
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');

        await loadMobileFriendAvatars();

        expect(mocks.appFriendAvatarUsage).toHaveBeenCalledWith(
            'usr_friend',
            null
        );
        const state = useMobileFriendAvatarsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.usageRows).toHaveLength(1);
        expect(state.ownerUserId).toBe('usr_self');
    });

    it('聚焦副号：范围显式指向聚焦账号', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appFriendAvatarUsage.mockResolvedValue([]);
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');

        await loadMobileFriendAvatars();

        expect(mocks.appFriendAvatarUsage).toHaveBeenCalledWith('usr_friend', [
            'usr_other'
        ]);
        expect(useMobileFriendAvatarsStore.getState().ownerUserId).toBe(
            'usr_other'
        );
    });

    it('聚合态：不发命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');

        await loadMobileFriendAvatars();

        expect(mocks.appFriendAvatarUsage).not.toHaveBeenCalled();
        expect(useMobileFriendAvatarsStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');

        await loadMobileFriendAvatars();

        expect(mocks.appFriendAvatarUsage).not.toHaveBeenCalled();
        expect(useMobileFriendAvatarsStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('公开模型分段：按好友拉公开模型并归一化', async () => {
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');
        useMobileFriendAvatarsStore.getState().setSegment('public');
        mocks.appVrchatAvatarListByUserGet.mockResolvedValue({
            status: 200,
            data: JSON.stringify([
                { id: 'avtr_a', name: 'Alpha', releaseStatus: 'public' },
                { name: 'no id' }
            ])
        });

        await loadMobileFriendAvatars();

        expect(mocks.appVrchatAvatarListByUserGet).toHaveBeenCalledWith({
            userId: 'usr_friend',
            n: 100,
            offset: 0,
            sort: 'updated',
            order: 'descending',
            releaseStatus: 'public'
        });
        const state = useMobileFriendAvatarsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.publicRows.map((row) => row.id)).toEqual(['avtr_a']);
    });

    it('命令失败：error 态 + 一行原始文案，保留已加载的行', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([usageRow()]);
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');
        await loadMobileFriendAvatars();

        mocks.appFriendAvatarUsage.mockRejectedValue(new Error('boom'));
        await loadMobileFriendAvatars();

        const state = useMobileFriendAvatarsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.usageRows).toHaveLength(1);
    });

    it('换好友 / 换分段：重置分页并重查', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([]);
        mocks.appVrchatAvatarListByUserGet.mockResolvedValue({
            status: 200,
            data: '[]'
        });

        selectMobileFriendAvatarsFriend('usr_a');
        await vi.waitFor(() =>
            expect(mocks.appFriendAvatarUsage).toHaveBeenCalledWith(
                'usr_a',
                null
            )
        );

        showMoreMobileFriendAvatars();
        expect(useMobileFriendAvatarsStore.getState().visibleCount).toBe(120);

        setMobileFriendAvatarsSegment('public');
        await vi.waitFor(() =>
            expect(mocks.appVrchatAvatarListByUserGet).toHaveBeenCalled()
        );
        expect(useMobileFriendAvatarsStore.getState().visibleCount).toBe(60);
        expect(useMobileFriendAvatarsStore.getState().segment).toBe('public');
    });

    it('刷新：转圈标记 + 重取一次', async () => {
        mocks.appFriendAvatarUsage.mockResolvedValue([]);
        useMobileFriendAvatarsStore
            .getState()
            .setSelectedFriendId('usr_friend');

        const refreshing = refreshMobileFriendAvatars();
        expect(useMobileFriendAvatarsStore.getState().refreshing).toBe(true);
        await refreshing;
        expect(useMobileFriendAvatarsStore.getState().refreshing).toBe(false);
        expect(mocks.appFriendAvatarUsage).toHaveBeenCalledTimes(1);
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appFriendAvatarUsage
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce([usageRow({ avatarName: 'Second' })]);

        useMobileFriendAvatarsStore.getState().setSelectedFriendId('usr_a');
        const first = loadMobileFriendAvatars();
        useMobileFriendAvatarsStore.getState().setSelectedFriendId('usr_b');
        const second = loadMobileFriendAvatars();
        await second;
        resolveFirst([usageRow({ avatarName: 'First' })]);
        await first;

        expect(
            useMobileFriendAvatarsStore
                .getState()
                .usageRows.map((row) => row.avatarName)
        ).toEqual(['Second']);
    });

    it('已删除探测：先读缓存，未命中的逐条懒探测，限流每批 2 条', async () => {
        mocks.appFriendAvatarDeleted.mockImplementation(
            async (keys: string[]) =>
                keys.includes('file_a')
                    ? [
                          {
                              probeKey: 'file_a',
                              probeKind: 'file',
                              deleted: true,
                              probedAt: ''
                          }
                      ]
                    : []
        );
        mocks.appFriendAvatarProbeDeletion.mockResolvedValue({
            probeKey: 'file_b',
            probeKind: 'file',
            deleted: true,
            probedAt: ''
        });

        requestMobileFriendAvatarDeletionProbes(['file_a', 'file_b', 'file_c']);

        await vi.waitFor(
            () =>
                expect(mocks.appFriendAvatarDeleted).toHaveBeenCalledWith([
                    'file_a',
                    'file_b'
                ]),
            { timeout: 3000 }
        );
        await vi.waitFor(
            () =>
                expect(mocks.appFriendAvatarProbeDeletion).toHaveBeenCalledWith(
                    'file_b',
                    'file'
                ),
            { timeout: 3000 }
        );
        expect(useMobileFriendAvatarsStore.getState().deletedProbeKeys).toEqual(
            expect.arrayContaining(['file_a', 'file_b'])
        );

        // 剩下的键进下一批（限流），已探测的键不再重复。
        await vi.waitFor(
            () => expect(mocks.appFriendAvatarDeleted).toHaveBeenCalledTimes(2),
            { timeout: 3000 }
        );
        expect(mocks.appFriendAvatarDeleted).toHaveBeenLastCalledWith([
            'file_c'
        ]);
        expect(mocks.appFriendAvatarProbeDeletion).toHaveBeenCalledTimes(2);
        expect(mocks.appFriendAvatarProbeDeletion).toHaveBeenLastCalledWith(
            'file_c',
            'file'
        );
    });

    it('已删除探测：聚合态不发命令', () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        requestMobileFriendAvatarDeletionProbes(['file_a']);

        expect(mocks.appFriendAvatarDeleted).not.toHaveBeenCalled();
    });

    it('详情：完整快照失败时回落到本地缓存快照', async () => {
        mocks.appAvatarGet
            .mockRejectedValueOnce(new Error('full failed'))
            .mockResolvedValueOnce({ id: 'avtr_a', name: 'Cached' });

        const result = await fetchMobileFriendAvatarDetail('avtr_a');

        expect(mocks.appAvatarGet).toHaveBeenNthCalledWith(1, {
            avatarId: 'avtr_a',
            full: true,
            fresh: false
        });
        expect(mocks.appAvatarGet).toHaveBeenNthCalledWith(2, {
            avatarId: 'avtr_a',
            full: false,
            fresh: false
        });
        expect(result.ok).toBe(true);
        expect(result.ok && result.record?.name).toBe('Cached');
    });

    it('详情：两路都失败时按原始错误报', async () => {
        mocks.appAvatarGet
            .mockRejectedValueOnce(new Error('full failed'))
            .mockRejectedValueOnce(new Error('cached failed'));

        const result = await fetchMobileFriendAvatarDetail('avtr_a');

        expect(result).toEqual({
            ok: false,
            reason: 'failed',
            detail: 'full failed'
        });
    });

    it('本地备注：读 / 写', async () => {
        mocks.appMemoGetAvatar.mockResolvedValue({
            avatarId: 'avtr_a',
            editedAt: '2026-12-01T00:00:00.000Z',
            memo: 'hello'
        });
        mocks.appMemoSaveAvatar.mockResolvedValue({
            entityId: 'avtr_a',
            editedAt: '2026-12-02T00:00:00.000Z',
            memo: ''
        });

        expect(await loadMobileFriendAvatarMemo('avtr_a')).toEqual({
            ok: true,
            memo: 'hello',
            editedAt: '2026-12-01T00:00:00.000Z'
        });
        expect(await saveMobileFriendAvatarMemo('avtr_a', '')).toEqual({
            ok: true,
            memo: '',
            editedAt: '2026-12-02T00:00:00.000Z'
        });
    });
});
