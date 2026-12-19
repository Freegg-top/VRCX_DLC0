// 群组频道列表的定时刷新：开关打开时立刻刷新、之后每 60 秒一次；账号切换、加入完成、
// 打开 / 关闭频道之后各刷新一次；开关关掉或卸载后不再刷新；失败只记日志。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    createGroupChannelListRefresh,
    GROUP_CHANNEL_LIST_REFRESH_MS
} from './groupChannelListRefresh';

function createHarness() {
    let enabled = true;
    const refreshList = vi.fn(() => Promise.resolve());
    const log = vi.fn();
    const refresher = createGroupChannelListRefresh({
        refreshList,
        isEnabled: () => enabled,
        setInterval: (handler, ms) => setInterval(handler, ms),
        clearInterval: (handle) =>
            clearInterval(handle as ReturnType<typeof setInterval>),
        log
    });
    return {
        refresher,
        refreshList,
        log,
        setSwitch: (next: boolean) => {
            enabled = next;
        }
    };
}

beforeEach(() => {
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
});

describe('群组频道列表刷新', () => {
    it('开关打开：立刻刷新一次，之后每 60 秒一次', async () => {
        const { refresher, refreshList } = createHarness();

        refresher.setEnabled(true);
        expect(refreshList).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(GROUP_CHANNEL_LIST_REFRESH_MS);
        expect(refreshList).toHaveBeenCalledTimes(2);

        await vi.advanceTimersByTimeAsync(GROUP_CHANNEL_LIST_REFRESH_MS * 2);
        expect(refreshList).toHaveBeenCalledTimes(4);
    });

    it('开关关掉：不再刷新；重新打开又立刻刷新一次', async () => {
        const { refresher, refreshList, setSwitch } = createHarness();

        refresher.setEnabled(true);
        expect(refreshList).toHaveBeenCalledTimes(1);

        setSwitch(false);
        refresher.setEnabled(false);
        await vi.advanceTimersByTimeAsync(GROUP_CHANNEL_LIST_REFRESH_MS * 3);
        expect(refreshList).toHaveBeenCalledTimes(1);

        setSwitch(true);
        refresher.setEnabled(true);
        expect(refreshList).toHaveBeenCalledTimes(2);
    });

    it('开关本来就没开：不刷新，也不起定时器', async () => {
        const { refresher, refreshList, setSwitch } = createHarness();
        setSwitch(false);

        refresher.setEnabled(true);
        refresher.handleIdentityChange();
        refresher.handleMembershipState(null, 'grp_a');
        await vi.advanceTimersByTimeAsync(GROUP_CHANNEL_LIST_REFRESH_MS * 2);

        expect(refreshList).not.toHaveBeenCalled();
    });

    it('账号切换、加入完成、打开 / 关闭频道：各刷新一次', () => {
        const { refresher, refreshList } = createHarness();
        refresher.setEnabled(true);
        expect(refreshList).toHaveBeenCalledTimes(1);

        refresher.handleIdentityChange();
        expect(refreshList).toHaveBeenCalledTimes(2);

        // 正在加入 → 加入完成
        refresher.handleMembershipState('grp_a', null);
        expect(refreshList).toHaveBeenCalledTimes(2);
        refresher.handleMembershipState(null, null);
        expect(refreshList).toHaveBeenCalledTimes(3);

        // 打开频道 → 关闭
        refresher.handleMembershipState(null, 'grp_a');
        expect(refreshList).toHaveBeenCalledTimes(4);
        refresher.handleMembershipState(null, null);
        expect(refreshList).toHaveBeenCalledTimes(5);

        // 什么都没变：不刷新
        refresher.handleMembershipState(null, null);
        expect(refreshList).toHaveBeenCalledTimes(5);
    });

    it('刷新失败：只记日志', async () => {
        const { refresher, refreshList, log } = createHarness();
        refreshList.mockRejectedValueOnce(new Error('network down'));

        refresher.setEnabled(true);
        await vi.advanceTimersByTimeAsync(0);

        expect(log).toHaveBeenCalledTimes(1);
    });

    it('卸载后：不再刷新', async () => {
        const { refresher, refreshList } = createHarness();
        refresher.setEnabled(true);
        expect(refreshList).toHaveBeenCalledTimes(1);

        refresher.dispose();
        refresher.handleIdentityChange();
        refresher.handleMembershipState(null, 'grp_a');
        refresher.setEnabled(true);
        await vi.advanceTimersByTimeAsync(GROUP_CHANNEL_LIST_REFRESH_MS * 2);

        expect(refreshList).toHaveBeenCalledTimes(1);
    });
});
