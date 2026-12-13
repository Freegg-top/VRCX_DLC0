// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { FriendWorldsOutput } from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileFriendWorldsStore } from '../state/mobileFriendWorldsStore';
import {
    loadMobileFriendWorlds,
    requestMobileFriendWorldsSummaries,
    resetMobileFriendWorlds,
    selectMobileFriendWorldsFriend,
    setMobileFriendWorldsSort,
    showMoreMobileFriendWorlds
} from './mobileFriendWorldsController';

/**
 * 好友的世界控制器：命令口径（聚焦账号 / 单账号不传范围）、加载 / 空 / 失败 / 宿主不可用、
 * 迟到的结果丢弃，以及世界摘要的按需补全。
 */
const mocks = vi.hoisted(() => ({
    appFriendWorlds: vi.fn(),
    appWorldSummariesGet: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appFriendWorlds: (...args: unknown[]) => mocks.appFriendWorlds(...args),
        appWorldSummariesGet: (...args: unknown[]) =>
            mocks.appWorldSummariesGet(...args)
    }
}));

function output(rows: FriendWorldsOutput['rows']): FriendWorldsOutput {
    return {
        userId: 'usr_friend',
        rows,
        totalTimeMs: rows.reduce((sum, row) => sum + row.totalTimeMs, 0),
        firstSeenAt: '2026-12-01T00:00:00.000Z'
    };
}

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

describe('mobileFriendWorldsController', () => {
    beforeEach(() => {
        mocks.appFriendWorlds.mockReset();
        mocks.appWorldSummariesGet.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileFriendWorlds();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        // 默认单账号（只有当前会话账号）。
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('单账号：按当前会话取数，不传 ownerUserIds', async () => {
        mocks.appFriendWorlds.mockResolvedValue(
            output([
                {
                    worldId: 'wrld_a',
                    worldName: 'World A',
                    visitCount: 2,
                    totalTimeMs: 60_000,
                    firstSeenAt: '2026-12-01T00:00:00.000Z',
                    lastSeenAt: '2026-12-10T00:00:00.000Z'
                }
            ])
        );
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');

        await loadMobileFriendWorlds();

        expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
            'usr_friend',
            'time',
            null
        );
        const state = useMobileFriendWorldsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.output?.rows).toHaveLength(1);
        expect(state.ownerUserId).toBe('usr_self');
    });

    it('聚焦副号：范围显式指向聚焦账号（与当前会话账号无关）', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appFriendWorlds.mockResolvedValue(output([]));
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');

        await loadMobileFriendWorlds();

        expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
            'usr_friend',
            'time',
            ['usr_other']
        );
        expect(useMobileFriendWorldsStore.getState().ownerUserId).toBe(
            'usr_other'
        );
    });

    it('聚焦活跃账号自己：范围显式传，动作身份不切', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_self'
        );
        mocks.appFriendWorlds.mockResolvedValue(output([]));
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');

        await loadMobileFriendWorlds();

        expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
            'usr_friend',
            'time',
            ['usr_self']
        );
    });

    it('没有选中好友：不发命令，停在 idle', async () => {
        await loadMobileFriendWorlds();

        expect(mocks.appFriendWorlds).not.toHaveBeenCalled();
        expect(useMobileFriendWorldsStore.getState().status).toBe('idle');
    });

    it('空结果：ready + 空行（页面据此显示空态）', async () => {
        mocks.appFriendWorlds.mockResolvedValue(output([]));
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');

        await loadMobileFriendWorlds();

        const state = useMobileFriendWorldsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.output?.rows).toEqual([]);
    });

    it('命令失败：error 态 + 一行原始文案，保留已加载的行', async () => {
        mocks.appFriendWorlds.mockResolvedValue(
            output([
                {
                    worldId: 'wrld_a',
                    worldName: 'World A',
                    visitCount: 1,
                    totalTimeMs: 1000,
                    firstSeenAt: '2026-12-01T00:00:00.000Z',
                    lastSeenAt: '2026-12-10T00:00:00.000Z'
                }
            ])
        );
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');
        await loadMobileFriendWorlds();

        mocks.appFriendWorlds.mockRejectedValue(new Error('boom'));
        await loadMobileFriendWorlds();

        const state = useMobileFriendWorldsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.output?.rows).toHaveLength(1);
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');

        await loadMobileFriendWorlds();

        expect(mocks.appFriendWorlds).not.toHaveBeenCalled();
        expect(useMobileFriendWorldsStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('聚合态：不发命令（整页锁定，绝不回退到当前会话账号）', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_friend');

        await loadMobileFriendWorlds();

        expect(mocks.appFriendWorlds).not.toHaveBeenCalled();
        expect(useMobileFriendWorldsStore.getState().status).toBe('idle');
    });

    it('换好友 / 换排序：重置分页并重查', async () => {
        mocks.appFriendWorlds.mockResolvedValue(output([]));

        selectMobileFriendWorldsFriend('usr_a');
        await vi.waitFor(() =>
            expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
                'usr_a',
                'time',
                null
            )
        );

        showMoreMobileFriendWorlds();
        expect(useMobileFriendWorldsStore.getState().visibleCount).toBe(120);

        setMobileFriendWorldsSort('count');
        await vi.waitFor(() =>
            expect(mocks.appFriendWorlds).toHaveBeenCalledWith(
                'usr_a',
                'count',
                null
            )
        );
        expect(useMobileFriendWorldsStore.getState().visibleCount).toBe(60);
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: FriendWorldsOutput) => void = () => undefined;
        mocks.appFriendWorlds
            .mockImplementationOnce(
                () =>
                    new Promise<FriendWorldsOutput>((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(output([]));

        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_a');
        const first = loadMobileFriendWorlds();
        useMobileFriendWorldsStore.getState().setSelectedFriendId('usr_b');
        const second = loadMobileFriendWorlds();
        await second;
        resolveFirst(output([]));
        await first;

        expect(useMobileFriendWorldsStore.getState().status).toBe('ready');
    });

    it('世界摘要按聚焦范围补全，且同一批世界不重复请求', async () => {
        mocks.appWorldSummariesGet.mockResolvedValue({
            wrld_a: {
                id: 'wrld_a',
                name: 'World A',
                thumbnailImageUrl: 'https://img.test/a.png',
                imageUrl: 'https://img.test/a-full.png'
            }
        });
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );

        requestMobileFriendWorldsSummaries(['wrld_a', 'wrld_a', 'wrld_b']);
        await vi.waitFor(() =>
            expect(mocks.appWorldSummariesGet).toHaveBeenCalledWith(
                ['wrld_a', 'wrld_b'],
                ['usr_other']
            )
        );
        await vi.waitFor(() =>
            expect(
                useMobileFriendWorldsStore.getState().summariesByWorldId.wrld_a
            ).toEqual({
                name: 'World A',
                thumbnailUrl: 'https://img.test/a.png'
            })
        );

        mocks.appWorldSummariesGet.mockClear();
        requestMobileFriendWorldsSummaries(['wrld_a', 'wrld_b']);
        await Promise.resolve();
        expect(mocks.appWorldSummariesGet).not.toHaveBeenCalled();
    });

    it('世界摘要命令失败：整批记为已尝试，不把页面打成错误态', async () => {
        mocks.appWorldSummariesGet.mockRejectedValue(new Error('nope'));

        requestMobileFriendWorldsSummaries(['wrld_a']);
        await vi.waitFor(() =>
            expect(
                useMobileFriendWorldsStore.getState().attemptedAtByWorldId
                    .wrld_a
            ).toBeGreaterThan(0)
        );
        expect(useMobileFriendWorldsStore.getState().status).toBe('idle');
    });
});
