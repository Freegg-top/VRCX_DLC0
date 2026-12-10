// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { HotWorldRow } from '@/repositories/hotWorldsRepository';
import { resetOwnerScopeStores } from '@/test/ownerScopeFixtures';

const mocks = vi.hoisted(() => ({
    hotWorldsGet: vi.fn(),
    hotWorldFriendDetail: vi.fn(),
    worldSummariesGet: vi.fn(),
    openUserDialog: vi.fn(),
    openWorldDialog: vi.fn(),
    runtimeState: {
        auth: {
            currentUserId: 'usr_self' as string | null,
            currentUserDisplayName: 'Me',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    }
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appHotWorldsGet: mocks.hotWorldsGet,
        appHotWorldFriendDetail: mocks.hotWorldFriendDetail,
        appWorldSummariesGet: mocks.worldSummariesGet
    }
}));

vi.mock('@/services/dialogService', () => ({
    openUserDialog: mocks.openUserDialog,
    openWorldDialog: mocks.openWorldDialog
}));

vi.mock('@/state/runtimeStore', () => {
    const useRuntimeStore = <T,>(
        selector: (state: typeof mocks.runtimeState) => T
    ) => selector(mocks.runtimeState);
    useRuntimeStore.getState = () => mocks.runtimeState;
    return { useRuntimeStore };
});

import { useHotWorldsPageState } from './useHotWorldsPageState';

function worldRow(overrides: Partial<HotWorldRow> = {}): HotWorldRow {
    return {
        worldId: 'wrld_a',
        worldName: 'wrld_a',
        worldNameIsId: true,
        visitCount: 3,
        uniqueFriends: 2,
        lastVisited: '2026-12-01T10:00:00.000Z',
        trend: 'rising',
        ...overrides
    };
}

function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

describe('useHotWorldsPageState world name resolution', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.runtimeState.auth.currentUserId = 'usr_self';
        mocks.hotWorldsGet.mockResolvedValue([]);
        mocks.hotWorldFriendDetail.mockResolvedValue([]);
        mocks.worldSummariesGet.mockResolvedValue({});
        resetOwnerScopeStores();
    });

    afterEach(() => {
        resetOwnerScopeStores();
    });

    it('renders the ranking without waiting and patches names afterwards', async () => {
        const summaries = deferred<Record<string, { name: string }>>();
        mocks.hotWorldsGet.mockResolvedValue([
            worldRow(),
            worldRow({ worldId: 'wrld_b', worldName: 'wrld_b' })
        ]);
        mocks.worldSummariesGet.mockReturnValue(summaries.promise);

        const { result } = renderHook(() => useHotWorldsPageState());

        // 榜单先上屏：名字解析还没回来也必须已经渲染（仍显示 ID）。
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.worlds.map((row) => row.worldName)).toEqual([
            'wrld_a',
            'wrld_b'
        ]);
        expect(mocks.worldSummariesGet).toHaveBeenCalledTimes(1);
        expect(mocks.worldSummariesGet).toHaveBeenCalledWith(
            ['wrld_a', 'wrld_b'],
            null
        );

        // 解析回来后局部更新：只有拿到真名的行换名字。
        await act(async () => {
            summaries.resolve({ wrld_a: { name: 'World A' } });
            await summaries.promise;
        });
        await waitFor(() =>
            expect(result.current.worlds[0].worldName).toBe('World A')
        );
        expect(result.current.worlds[0].worldNameIsId).toBe(false);
        expect(result.current.worlds[1].worldName).toBe('wrld_b');
        expect(result.current.worlds[1].worldNameIsId).toBe(true);
    });

    it('keeps showing the id when nothing resolves', async () => {
        mocks.hotWorldsGet.mockResolvedValue([worldRow()]);
        mocks.worldSummariesGet.mockResolvedValue({});

        const { result } = renderHook(() => useHotWorldsPageState());

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        await waitFor(() => expect(mocks.worldSummariesGet).toHaveBeenCalled());
        expect(result.current.worlds[0].worldName).toBe('wrld_a');
        expect(result.current.worlds[0].worldNameIsId).toBe(true);
    });

    it('never resolves when every row already has a real name', async () => {
        mocks.hotWorldsGet.mockResolvedValue([
            worldRow({ worldName: 'World A', worldNameIsId: false })
        ]);

        const { result } = renderHook(() => useHotWorldsPageState());

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(mocks.worldSummariesGet).not.toHaveBeenCalled();
    });

    it('updates the open friend detail sheet title', async () => {
        const summaries = deferred<Record<string, { name: string }>>();
        mocks.hotWorldsGet.mockResolvedValue([worldRow()]);
        mocks.worldSummariesGet.mockReturnValue(summaries.promise);

        const { result } = renderHook(() => useHotWorldsPageState());
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        await act(async () => {
            await result.current.actions.openDetail(result.current.worlds[0]);
        });
        expect(result.current.selectedWorld?.worldName).toBe('wrld_a');

        await act(async () => {
            summaries.resolve({ wrld_a: { name: 'World A' } });
            await summaries.promise;
        });
        await waitFor(() =>
            expect(result.current.selectedWorld?.worldName).toBe('World A')
        );
        expect(result.current.selectedWorld?.worldNameIsId).toBe(false);
    });

    it('drops a resolution that lands after the ranking was reloaded', async () => {
        const stale = deferred<Record<string, { name: string }>>();
        mocks.hotWorldsGet.mockResolvedValue([worldRow()]);
        mocks.worldSummariesGet.mockReturnValueOnce(stale.promise);
        mocks.worldSummariesGet.mockResolvedValue({});

        const { result } = renderHook(() => useHotWorldsPageState());
        await waitFor(() => expect(result.current.isLoading).toBe(false));

        // 切周期重拉榜单：旧那批解析结果不能再写回新榜单。
        await act(async () => {
            result.current.actions.changeDays(7);
        });
        await waitFor(() =>
            expect(mocks.hotWorldsGet).toHaveBeenLastCalledWith(7, null)
        );

        await act(async () => {
            stale.resolve({ wrld_a: { name: 'Stale Name' } });
            await stale.promise;
        });
        await waitFor(() => expect(result.current.isLoading).toBe(false));
        expect(result.current.worlds[0].worldName).toBe('wrld_a');
    });

    it('survives a failing summary command', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        mocks.hotWorldsGet.mockResolvedValue([worldRow()]);
        mocks.worldSummariesGet.mockRejectedValue(new Error('db locked'));

        const { result } = renderHook(() => useHotWorldsPageState());

        await waitFor(() => expect(result.current.isLoading).toBe(false));
        await waitFor(() => expect(warn).toHaveBeenCalled());
        expect(result.current.worlds[0].worldName).toBe('wrld_a');
        expect(result.current.loadError).toBe('');

        warn.mockRestore();
    });
});
