import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    appAccountPresenceList: vi.fn(),
    appWorldSummariesGet: vi.fn()
}));

// 「已移除账号」名单（配置 removedAccounts）：presence 按它过滤。
const configMocks = vi.hoisted(() => ({
    getString: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appAccountPresenceList: mocks.appAccountPresenceList,
        appWorldSummariesGet: mocks.appWorldSummariesGet
    }
}));

vi.mock('@/repositories/configRepository', () => ({
    default: { getString: configMocks.getString }
}));

import type { AccountPresence } from '@/platform/tauri/bindings';

import {
    applyAccountSelfProjection,
    getAccountPresenceSnapshot,
    refreshAccountPresences,
    registerAccountSelfProjectionHandler,
    resetAccountPresenceWatch,
    startAccountPresenceWatch,
    subscribeAccountPresences
} from './accountPresenceService';

function presenceRow(
    overrides: Partial<AccountPresence> = {}
): AccountPresence {
    return {
        ownerUserId: 'usr_other',
        state: 'online',
        statusDescription: '',
        location: 'wrld_x:12345~region(jp)',
        worldId: 'wrld_x',
        worldName: null,
        ...overrides
    };
}

describe('accountPresenceService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetAccountPresenceWatch();
        mocks.appAccountPresenceList.mockResolvedValue([]);
        mocks.appWorldSummariesGet.mockResolvedValue({});
        configMocks.getString.mockResolvedValue('[]');
    });

    afterEach(() => {
        resetAccountPresenceWatch();
        vi.useRealTimers();
    });

    it('reads the presence snapshot straight from the command', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({
                statusDescription: '摸鱼中',
                worldName: 'Some World'
            })
        ]);

        await refreshAccountPresences();

        expect(getAccountPresenceSnapshot()).toEqual({
            usr_other: presenceRow({
                statusDescription: '摸鱼中',
                worldName: 'Some World'
            })
        });
        expect(mocks.appAccountPresenceList).toHaveBeenCalledOnce();
    });

    it('drops rows without an owner user id', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            { state: 'online' },
            presenceRow({ ownerUserId: 'usr_keep' })
        ]);

        await refreshAccountPresences();

        expect(Object.keys(getAccountPresenceSnapshot())).toEqual(['usr_keep']);
    });

    it('drops the rows of removed accounts', async () => {
        // 移除账号 = 从一切界面消失：聚合卡 / 聚焦卡不再显示它的实时在场。
        configMocks.getString.mockResolvedValue(
            JSON.stringify(['usr_removed'])
        );
        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({ ownerUserId: 'usr_other' }),
            presenceRow({ ownerUserId: 'usr_removed' })
        ]);

        await refreshAccountPresences();

        expect(Object.keys(getAccountPresenceSnapshot())).toEqual([
            'usr_other'
        ]);
    });

    it('fills a missing world name from the local world cache', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([presenceRow()]);
        mocks.appWorldSummariesGet.mockResolvedValue({
            wrld_x: { id: 'wrld_x', name: 'Cached World' }
        });

        await refreshAccountPresences();

        expect(mocks.appWorldSummariesGet).toHaveBeenCalledWith(['wrld_x']);
        expect(getAccountPresenceSnapshot().usr_other?.worldName).toBe(
            'Cached World'
        );
    });

    it('keeps the world name empty when the local cache has no entry', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([presenceRow()]);
        mocks.appWorldSummariesGet.mockResolvedValue({});

        await refreshAccountPresences();
        const row = getAccountPresenceSnapshot().usr_other;

        // 副行回退位置原文（accountPresenceLine 用 worldName || location）。
        expect(row?.worldName).toBeNull();
        expect(row?.location).toBe('wrld_x:12345~region(jp)');
    });

    it('does not query the world cache when every row already has a name', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({ worldName: 'Already Named' })
        ]);

        await refreshAccountPresences();

        expect(mocks.appWorldSummariesGet).not.toHaveBeenCalled();
    });

    it('keeps an empty snapshot when the first read fails', async () => {
        mocks.appAccountPresenceList.mockRejectedValue(new Error('boom'));

        await refreshAccountPresences();

        expect(getAccountPresenceSnapshot()).toEqual({});
    });

    it('loads once on subscribe and polls every 30 seconds', async () => {
        vi.useFakeTimers();
        mocks.appAccountPresenceList.mockResolvedValue([presenceRow()]);

        const stop = startAccountPresenceWatch();
        // 首个订阅者立即拉一次。
        await vi.advanceTimersByTimeAsync(0);
        expect(mocks.appAccountPresenceList).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(30 * 1000);
        expect(mocks.appAccountPresenceList).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(30 * 1000);
        expect(mocks.appAccountPresenceList).toHaveBeenCalledTimes(3);

        stop();
    });

    it('shares one timer between subscribers and stops after the last one leaves', async () => {
        vi.useFakeTimers();
        const stopFirst = startAccountPresenceWatch();
        const stopSecond = startAccountPresenceWatch();
        await vi.advanceTimersByTimeAsync(0);
        mocks.appAccountPresenceList.mockClear();

        // 两个订阅者共用一个定时器：一轮只发一次命令。
        await vi.advanceTimersByTimeAsync(30 * 1000);
        expect(mocks.appAccountPresenceList).toHaveBeenCalledTimes(1);

        stopFirst();
        await vi.advanceTimersByTimeAsync(30 * 1000);
        expect(mocks.appAccountPresenceList).toHaveBeenCalledTimes(2);

        stopSecond();
        mocks.appAccountPresenceList.mockClear();
        await vi.advanceTimersByTimeAsync(90 * 1000);
        expect(mocks.appAccountPresenceList).not.toHaveBeenCalled();
    });

    it('publishes a new snapshot reference only when the content changes', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([presenceRow()]);
        const listener = vi.fn();
        const unsubscribe = subscribeAccountPresences(listener);

        await refreshAccountPresences();
        const first = getAccountPresenceSnapshot();
        expect(first.usr_other?.state).toBe('online');
        expect(listener).toHaveBeenCalledTimes(1);

        // 内容没变：引用保持稳定（useSyncExternalStore 不会重复渲染）。
        await refreshAccountPresences();
        expect(getAccountPresenceSnapshot()).toBe(first);
        expect(listener).toHaveBeenCalledTimes(1);

        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({ state: 'idle', statusDescription: '离开一下' })
        ]);
        await refreshAccountPresences();
        expect(getAccountPresenceSnapshot()).not.toBe(first);
        expect(getAccountPresenceSnapshot().usr_other?.state).toBe('idle');
        expect(listener).toHaveBeenCalledTimes(2);

        unsubscribe();
    });

    it('keeps the previous snapshot when a poll fails', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([presenceRow()]);
        await refreshAccountPresences();
        const before = getAccountPresenceSnapshot();

        mocks.appAccountPresenceList.mockRejectedValue(new Error('boom'));
        await refreshAccountPresences();

        expect(getAccountPresenceSnapshot()).toBe(before);
    });
});

describe('applyAccountSelfProjection (per-owner 自身实时投影接线位)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetAccountPresenceWatch();
        mocks.appWorldSummariesGet.mockResolvedValue({});
        configMocks.getString.mockResolvedValue('[]');
    });

    afterEach(() => {
        resetAccountPresenceWatch();
    });

    it('merges a projection into the snapshot without waiting for the poll', () => {
        const listener = vi.fn();
        const unsubscribe = subscribeAccountPresences(listener);

        const changed = applyAccountSelfProjection(
            presenceRow({ statusDescription: '实时签名' })
        );

        expect(changed).toBe(true);
        expect(getAccountPresenceSnapshot().usr_other).toMatchObject({
            statusDescription: '实时签名'
        });
        expect(listener).toHaveBeenCalled();
        unsubscribe();
    });

    it('drops payloads without an owner user id', () => {
        expect(applyAccountSelfProjection({ state: 'online' })).toBe(false);
        expect(getAccountPresenceSnapshot()).toEqual({});
    });

    it('notifies injected handlers and keeps the snapshot reference stable when unchanged', () => {
        const handler = vi.fn();
        const unregister = registerAccountSelfProjectionHandler(handler);
        const row = presenceRow({ worldName: 'Some World' });

        expect(applyAccountSelfProjection(row)).toBe(true);
        const snapshot = getAccountPresenceSnapshot();
        expect(applyAccountSelfProjection(row)).toBe(false);
        expect(getAccountPresenceSnapshot()).toBe(snapshot);
        expect(handler).toHaveBeenCalledTimes(2);

        unregister();
        applyAccountSelfProjection(presenceRow({ statusDescription: 'x' }));
        expect(handler).toHaveBeenCalledTimes(2);
    });

    it('keeps other accounts untouched when one account projects', async () => {
        await refreshAccountPresences();
        applyAccountSelfProjection(
            presenceRow({ ownerUserId: 'usr_a', worldName: 'A' })
        );
        applyAccountSelfProjection(
            presenceRow({ ownerUserId: 'usr_b', worldName: 'B' })
        );

        expect(Object.keys(getAccountPresenceSnapshot()).sort()).toEqual([
            'usr_a',
            'usr_b'
        ]);
    });
});
