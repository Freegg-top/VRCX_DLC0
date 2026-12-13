// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const realtimeMocks = vi.hoisted(() => ({
    readAccountRealtimeEnabled: vi.fn((_userId: string) =>
        Promise.resolve(false)
    ),
    writeAccountRealtimeEnabled: vi.fn((_userId: string, enabled: boolean) =>
        Promise.resolve(enabled)
    )
}));

vi.mock('@/services/accountRealtimeService', () => realtimeMocks);

const registryMocks = vi.hoisted(() => ({
    refreshAccountSyncStates: vi.fn(() => Promise.resolve()),
    reloadAccountRegistry: vi.fn(() => Promise.resolve()),
    loadFriendRosterIndex: vi.fn(() =>
        Promise.resolve(new Map<string, string[]>())
    )
}));

vi.mock('@/services/accountRegistryService', () => registryMocks);

const presenceMocks = vi.hoisted(() => ({
    refreshAccountPresences: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/accountPresenceService', () => presenceMocks);

const sessionMocks = vi.hoisted(() => ({
    refreshRuntimeSessionState: vi.fn(() => Promise.resolve())
}));

vi.mock('@/services/runtimeSessionStateService', () => sessionMocks);

import { useAccountRealtimeStore } from '@/state/accountRealtimeStore';

import { useAccountRealtimeEnabled } from './useAccountRealtimeEnabled';

/** 手动控制 resolve 时机的 Promise（读配置比写开关慢的场景）。 */
function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

describe('useAccountRealtimeEnabled', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.resolve(false)
        );
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(
            (_userId: string, enabled: boolean) => Promise.resolve(enabled)
        );
        registryMocks.refreshAccountSyncStates.mockImplementation(() =>
            Promise.resolve()
        );
        registryMocks.reloadAccountRegistry.mockImplementation(() =>
            Promise.resolve()
        );
        registryMocks.loadFriendRosterIndex.mockImplementation(() =>
            Promise.resolve(new Map<string, string[]>())
        );
        presenceMocks.refreshAccountPresences.mockImplementation(() =>
            Promise.resolve()
        );
        sessionMocks.refreshRuntimeSessionState.mockImplementation(() =>
            Promise.resolve()
        );
        useAccountRealtimeStore.getState().resetAccountRealtime();
    });

    it('refreshes every surface right after the switch is saved', async () => {
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(true);
        });

        expect(realtimeMocks.writeAccountRealtimeEnabled).toHaveBeenCalledWith(
            'usr_other',
            true
        );
        // 乐观更新 + 落库值镜像。
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(true);
        // 「设为离线 / 设为在线」都不发事件：各条链路必须立刻主动对齐。
        await vi.waitFor(() => {
            expect(registryMocks.refreshAccountSyncStates).toHaveBeenCalled();
            expect(presenceMocks.refreshAccountPresences).toHaveBeenCalled();
            expect(sessionMocks.refreshRuntimeSessionState).toHaveBeenCalled();
            expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
            expect(registryMocks.loadFriendRosterIndex).toHaveBeenCalled();
        });
    });

    it('runs a second round so a snapshot taken before the write cannot win', async () => {
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(true);
        });

        // 这些服务对并发调用共享同一个 Promise / 队列：第一轮可能搭上落库前
        // 就已在飞的那次请求，第二轮保证最终落在开关生效之后的状态。
        await vi.waitFor(() => {
            expect(presenceMocks.refreshAccountPresences).toHaveBeenCalledTimes(
                2
            );
            expect(registryMocks.reloadAccountRegistry).toHaveBeenCalledTimes(
                2
            );
            expect(registryMocks.loadFriendRosterIndex).toHaveBeenCalledTimes(
                2
            );
            expect(
                sessionMocks.refreshRuntimeSessionState
            ).toHaveBeenCalledTimes(2);
        });
    });

    it('does not pull the persisted roster when the account goes offline', async () => {
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(false);
        });

        await vi.waitFor(() => {
            expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
        });
        // 落库名册重拉内部会 pruneOwners()，可能把没有落库名册的账号切片裁掉
        // —— 下线方向不拉它（行本来就该保持可见、只是显示离线）。
        expect(registryMocks.loadFriendRosterIndex).not.toHaveBeenCalled();
        // 其余链路照旧立刻对齐。
        expect(registryMocks.refreshAccountSyncStates).toHaveBeenCalled();
        expect(presenceMocks.refreshAccountPresences).toHaveBeenCalled();
        expect(sessionMocks.refreshRuntimeSessionState).toHaveBeenCalled();
    });

    it('mirrors the value the backend actually stored', async () => {
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(() =>
            Promise.resolve(false)
        );
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(true);
        });

        // 命令返回的才是真值：界面不能停在乐观值上。
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(false);
        // 方向同样以落库值为准：落库是离线就不拉落库名册。
        await vi.waitFor(() => {
            expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
        });
        expect(registryMocks.loadFriendRosterIndex).not.toHaveBeenCalled();
    });

    it('keeps the mirror unknown when the initial read fails', async () => {
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.reject(new Error('ipc failed'))
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );
        await act(async () => {});

        // 读失败不写镜像：显式 false 等于「设为离线」，写进去会把该账号全部行
        // 降级成离线的假状态。保持未知，等下一次成功读取再定。
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBeUndefined();
        expect(result.current.enabled).toBeUndefined();
        warn.mockRestore();
    });

    it('rolls back to the previous value when the write fails', async () => {
        useAccountRealtimeStore.getState().setEnabled('usr_other', true);
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(() =>
            Promise.reject(new Error('ipc failed'))
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(false);
        });

        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(true);
        // 写失败 = 后端没变：不该按「已切换成功」去刷新各条链路。
        expect(presenceMocks.refreshAccountPresences).not.toHaveBeenCalled();
        expect(registryMocks.reloadAccountRegistry).not.toHaveBeenCalled();
        warn.mockRestore();
    });

    it('re-reads the config when the write fails before any value was known', async () => {
        const pending = deferred<boolean>();
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(
            () => pending.promise
        );
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(() =>
            Promise.reject(new Error('ipc failed'))
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(false);
        });

        // 切换前没读到过配置（undefined）：回滚不能直接写 false ——
        // 那等于「显式离线」，会把该账号全部行降级；改成回读一次真值。
        expect(realtimeMocks.readAccountRealtimeEnabled).toHaveBeenCalledTimes(
            2
        );

        await act(async () => {
            pending.resolve(true);
        });

        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(true);
        warn.mockRestore();
    });

    it('falls back to unknown when both the write and the re-read fail', async () => {
        realtimeMocks.readAccountRealtimeEnabled.mockImplementation(() =>
            Promise.reject(new Error('ipc failed'))
        );
        realtimeMocks.writeAccountRealtimeEnabled.mockImplementation(() =>
            Promise.reject(new Error('ipc failed'))
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(false);
        });

        // 切换前是未知、写失败、回读也失败：回到未知（删掉镜像里的键），
        // 绝不留下一个凭空捏造的「显式离线」。
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBeUndefined();
        expect(
            'usr_other' in useAccountRealtimeStore.getState().enabledByUserId
        ).toBe(false);
        warn.mockRestore();
    });

    it('does not let a slow initial read overwrite a newer toggle', async () => {
        const pending = deferred<boolean>();
        realtimeMocks.readAccountRealtimeEnabled.mockImplementationOnce(
            () => pending.promise
        );
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(true);
        });
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(true);

        await act(async () => {
            pending.resolve(false);
        });

        // 读取比写入慢：这份旧值不能把界面盖回切换前的样子。
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(true);
    });

    it('keeps refreshing the other surfaces when one of them fails', async () => {
        presenceMocks.refreshAccountPresences.mockImplementation(() =>
            Promise.reject(new Error('ipc failed'))
        );
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { result } = renderHook(() =>
            useAccountRealtimeEnabled('usr_other')
        );

        await act(async () => {
            result.current.setEnabled(true);
        });

        // 一条链路读失败不拖累其余（并且第二轮会再试一次）。
        await vi.waitFor(() => {
            expect(registryMocks.loadFriendRosterIndex).toHaveBeenCalledTimes(
                2
            );
        });
        expect(registryMocks.refreshAccountSyncStates).toHaveBeenCalled();
        expect(sessionMocks.refreshRuntimeSessionState).toHaveBeenCalled();
        expect(registryMocks.reloadAccountRegistry).toHaveBeenCalled();
        // 开关已经落库：单项刷新失败不回滚镜像。
        expect(
            useAccountRealtimeStore.getState().enabledByUserId.usr_other
        ).toBe(true);
        warn.mockRestore();
    });
});
