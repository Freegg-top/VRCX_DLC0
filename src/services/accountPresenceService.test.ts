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

import {
    applyAccountSelfProjection,
    getAccountPresenceSnapshot,
    refreshAccountPresences,
    registerAccountSelfProjectionHandler,
    resetAccountPresenceWatch,
    startAccountPresenceWatch,
    subscribeAccountPresences,
    type AccountPresenceRecord
} from './accountPresenceService';

function presenceRow(
    overrides: Partial<AccountPresenceRecord> = {}
): AccountPresenceRecord {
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

        expect(mocks.appWorldSummariesGet).toHaveBeenCalledWith(
            ['wrld_x'],
            null
        );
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

    // —— 档案装扮字段（头像框 / 铭牌 / 横幅 / 资料特效 / 徽章）——
    // 聚焦态自卡靠它们显示该账号自己的个性装扮，因此白名单收什么、丢什么必须钉死。

    it('keeps the profile decoration fields the backend sends', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            {
                ...presenceRow(),
                iconFrame: ' frame_x ',
                nameplateEffect: 'plate_x',
                profileEffect: 'effect_x',
                bannerUrl: 'https://example.com/banner.png',
                bannerType: 'banner',
                bannerColor: '#ff00ff',
                iconUrl: 'https://example.com/avatar.png',
                badges: [{ id: 'bdg_1', name: 'Badge' }]
            }
        ]);

        await refreshAccountPresences();
        const row = getAccountPresenceSnapshot().usr_other;

        expect(row).toMatchObject({
            // 文本两端空白按契约归一化（与在场字段同款）。
            iconFrame: 'frame_x',
            nameplateEffect: 'plate_x',
            profileEffect: 'effect_x',
            bannerUrl: 'https://example.com/banner.png',
            bannerType: 'banner',
            bannerColor: '#ff00ff',
            iconUrl: 'https://example.com/avatar.png'
        });
        expect(row?.badges).toEqual([{ id: 'bdg_1', name: 'Badge' }]);
    });

    it('drops profile fields whose type does not match', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            {
                ...presenceRow(),
                iconFrame: 42,
                nameplateEffect: { id: 'plate_x' },
                profileEffect: true,
                bannerUrl: ['https://example.com/banner.png'],
                bannerType: 0,
                bannerColor: null,
                iconUrl: 12,
                badges: 'bdg_1'
            }
        ]);

        await refreshAccountPresences();
        const row = getAccountPresenceSnapshot().usr_other;

        // 脏数据整字段丢弃（键都不写），不让它污染自卡装扮。
        expect(row).not.toHaveProperty('iconFrame');
        expect(row).not.toHaveProperty('nameplateEffect');
        expect(row).not.toHaveProperty('profileEffect');
        expect(row).not.toHaveProperty('bannerUrl');
        expect(row).not.toHaveProperty('bannerType');
        expect(row).not.toHaveProperty('iconUrl');
        expect(row).not.toHaveProperty('badges');
        // 显式 null 是合法值（后端明确「没装备」），照收。
        expect(row?.bannerColor).toBeNull();
        // 在场字段不受影响。
        expect(row?.state).toBe('online');
    });

    it('normalizes an empty decoration string to null and keeps only badge objects', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            {
                ...presenceRow(),
                iconFrame: '   ',
                nameplateEffect: 'plate_x',
                badges: [{ id: 'bdg_1' }, 'bdg_2', 3, null, ['bdg_3']]
            }
        ]);

        await refreshAccountPresences();
        const row = getAccountPresenceSnapshot().usr_other;

        expect(row?.iconFrame).toBeNull();
        expect(row?.nameplateEffect).toBe('plate_x');
        expect(row?.badges).toEqual([{ id: 'bdg_1' }]);
    });

    it('publishes a new snapshot reference when only the decorations change', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([presenceRow()]);
        await refreshAccountPresences();
        const first = getAccountPresenceSnapshot();

        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({ iconFrame: 'frame_x' })
        ]);
        await refreshAccountPresences();

        // 装扮也要进指纹：否则自卡要等下一次在场变化才会刷新。
        expect(getAccountPresenceSnapshot()).not.toBe(first);
        expect(getAccountPresenceSnapshot().usr_other?.iconFrame).toBe(
            'frame_x'
        );
    });
});

describe('applyAccountSelfProjection (per-owner 自身实时投影接线位)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetAccountPresenceWatch();
        // 显式回到「空快照」：clearAllMocks 不清实现，
        // 上一组用例留下的 mockResolvedValue 会漏进这里。
        mocks.appAccountPresenceList.mockResolvedValue([]);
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

    // —— 投影与档案装扮 ——
    // 投影载荷只保证在场字段；装扮字段缺失时必须沿用旧值，
    // 否则一次在场变化就会把聚焦自卡的头像框 / 铭牌闪掉。

    it('carries the decorations a projection sends', () => {
        applyAccountSelfProjection(
            presenceRow({
                iconFrame: 'frame_x',
                nameplateEffect: 'plate_x'
            })
        );

        expect(getAccountPresenceSnapshot().usr_other).toMatchObject({
            iconFrame: 'frame_x',
            nameplateEffect: 'plate_x'
        });
    });

    it('keeps the previous decorations when a projection omits them', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({
                iconFrame: 'frame_x',
                nameplateEffect: 'plate_x'
            })
        ]);
        await refreshAccountPresences();

        // 载荷只带在场字段（装扮键整体缺失）。
        applyAccountSelfProjection(
            presenceRow({ statusDescription: '实时签名' })
        );
        const row = getAccountPresenceSnapshot().usr_other;

        expect(row?.statusDescription).toBe('实时签名');
        expect(row?.iconFrame).toBe('frame_x');
        expect(row?.nameplateEffect).toBe('plate_x');
    });

    it('clears a decoration when a projection explicitly says none', async () => {
        mocks.appAccountPresenceList.mockResolvedValue([
            presenceRow({
                iconFrame: 'frame_x',
                nameplateEffect: 'plate_x'
            })
        ]);
        await refreshAccountPresences();

        applyAccountSelfProjection(
            presenceRow({ iconFrame: null, nameplateEffect: 'plate_x' })
        );
        const row = getAccountPresenceSnapshot().usr_other;

        // 显式 null = 后端明确「没装备」：照收，不继承旧值。
        expect(row?.iconFrame).toBeNull();
        expect(row?.nameplateEffect).toBe('plate_x');
    });
});
