// @vitest-environment jsdom

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { GroupMemberRow } from '@/domain/entities/group';

const mocks = vi.hoisted(() => ({
    getGroupMembers: vi.fn(),
    getGroupMembersSearch: vi.fn(),
    getAllGroupMembers: vi.fn()
}));

vi.mock('@/repositories/groupProfileRepository', () => ({
    default: {
        getGroupMembers: mocks.getGroupMembers,
        getGroupMembersSearch: mocks.getGroupMembersSearch,
        getAllGroupMembers: mocks.getAllGroupMembers
    }
}));

import { useGroupDialogMembers } from './useGroupDialogMembers';

function member(index: number): GroupMemberRow {
    return {
        id: `gmem_${index}`,
        userId: `usr_${index}`,
        groupId: 'grp_1',
        joinedAt: '2026-01-01T00:00:00.000Z',
        // 真实列表行不带角色 id：`roleIds` / `mRoleIds` 都是空数组。
        roleIds: [] as string[],
        mRoleIds: [] as string[]
    } as GroupMemberRow;
}

function page(from: number, count: number) {
    return Array.from({ length: count }, (_, offset) => member(from + offset));
}

describe('useGroupDialogMembers', () => {
    beforeEach(() => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        mocks.getGroupMembers.mockReset();
        mocks.getGroupMembersSearch.mockReset();
        mocks.getAllGroupMembers.mockReset();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('loads the first page on activation and appends the next page on load more', async () => {
        mocks.getGroupMembers
            .mockResolvedValueOnce(page(0, 100))
            .mockResolvedValueOnce(page(100, 3));

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 103,
                staffRoleIds: [],
                seedRows: []
            })
        );

        await waitFor(() => expect(result.current.model.status).toBe('ready'));
        expect(result.current.model.loadedCount).toBe(100);
        expect(result.current.model.hasMore).toBe(true);
        expect(mocks.getGroupMembers).toHaveBeenLastCalledWith(
            expect.objectContaining({ offset: 0 })
        );

        await act(async () => {
            await result.current.loadMore();
        });

        expect(mocks.getGroupMembers).toHaveBeenLastCalledWith(
            expect.objectContaining({ offset: 100 })
        );
        expect(result.current.model.loadedCount).toBe(103);
        expect(result.current.model.hasMore).toBe(false);
    });

    it('searches on the server after a debounce and shows results instead of the paged list', async () => {
        mocks.getGroupMembers.mockResolvedValue(page(0, 100));
        mocks.getGroupMembersSearch.mockResolvedValue([member(4242)]);

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 5000,
                staffRoleIds: [],
                seedRows: []
            })
        );
        await waitFor(() => expect(result.current.model.status).toBe('ready'));

        act(() => {
            result.current.setQuery('Map1en');
        });
        expect(mocks.getGroupMembersSearch).not.toHaveBeenCalled();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        expect(mocks.getGroupMembersSearch).toHaveBeenCalledWith(
            expect.objectContaining({ groupId: 'grp_1', query: 'Map1en' })
        );
        expect(result.current.model.isSearching).toBe(true);
        expect(result.current.model.rows.map((row) => row.userId)).toEqual([
            'usr_4242'
        ]);
        expect(result.current.model.hasMore).toBe(false);

        act(() => {
            result.current.setQuery('');
        });
        expect(result.current.model.isSearching).toBe(false);
        expect(result.current.model.rows).toHaveLength(100);
    });

    it('adds loaded members whose names match when the server search index lags behind', async () => {
        const loaded = page(0, 3).map((row, index) => ({
            ...row,
            user: { displayName: ['Maple', 'Snow Maple', 'Ocean'][index] }
        })) as GroupMemberRow[];
        mocks.getGroupMembers.mockResolvedValue(loaded);
        mocks.getGroupMembersSearch.mockResolvedValue([loaded[0]]);

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 3,
                staffRoleIds: [],
                seedRows: []
            })
        );
        await waitFor(() => expect(result.current.model.status).toBe('ready'));

        act(() => {
            result.current.setQuery('maple');
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        expect(result.current.model.rows.map((row) => row.userId)).toEqual([
            'usr_0',
            'usr_1'
        ]);
    });

    it('loads staff by management role alongside the first page and dedupes across roles', async () => {
        mocks.getGroupMembers.mockImplementation(
            async ({ roleId, offset }: { roleId?: string; offset: number }) => {
                if (roleId === 'grol_owner') {
                    return [member(1)];
                }
                if (roleId === 'grol_mod') {
                    return [member(1), member(2)];
                }
                return offset === 0 ? page(0, 3) : [];
            }
        );

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 3,
                staffRoleIds: ['grol_owner', 'grol_mod'],
                seedRows: []
            })
        );

        await waitFor(() => expect(result.current.model.status).toBe('ready'));
        await waitFor(() =>
            expect(
                result.current.model.staffRows.map((row) => row.userId)
            ).toEqual(['usr_1', 'usr_2'])
        );
        expect(result.current.model.loadedCount).toBe(3);
        expect(result.current.model.hasMore).toBe(false);
    });

    it('tags rows returned for a role with that role id', async () => {
        mocks.getGroupMembers.mockImplementation(
            async ({ roleId, offset }: { roleId?: string; offset: number }) => {
                if (roleId === 'grol_owner') {
                    return [member(1)];
                }
                if (roleId === 'grol_admin') {
                    return [member(2), member(3)];
                }
                if (roleId === 'grol_mod') {
                    return [member(3)];
                }
                return offset === 0 ? page(0, 4) : [];
            }
        );

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 4,
                staffRoleIds: {
                    managementRoleIds: ['grol_owner', 'grol_admin', 'grol_mod'],
                    permissionRoleIds: []
                },
                seedRows: []
            })
        );

        await waitFor(() => expect(result.current.model.status).toBe('ready'));
        await waitFor(() =>
            expect(
                result.current.model.staffRows.map((row) => ({
                    userId: row.userId,
                    roleIds: row.roleIds
                }))
            ).toEqual([
                { userId: 'usr_1', roleIds: ['grol_owner'] },
                // 命中两个管理角色时两条都要带上：分组取靠前的，标签显示另一条。
                { userId: 'usr_2', roleIds: ['grol_admin'] },
                { userId: 'usr_3', roleIds: ['grol_admin', 'grol_mod'] }
            ])
        );
    });

    it('fetches every management role and limits only permission roles', async () => {
        mocks.getGroupMembers.mockResolvedValue([]);
        const managementRoleIds = Array.from(
            { length: 6 },
            (_, index) => `grol_mgmt_${index}`
        );
        const permissionRoleIds = Array.from(
            { length: 10 },
            (_, index) => `grol_perm_${index}`
        );

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 0,
                staffRoleIds: { managementRoleIds, permissionRoleIds },
                seedRows: []
            })
        );

        await waitFor(() => expect(result.current.model.status).toBe('ready'));
        await waitFor(() =>
            expect(mocks.getGroupMembers).toHaveBeenCalledTimes(1 + 6 + 8)
        );
        const requestedRoleIds = mocks.getGroupMembers.mock.calls
            .map(([params]) => (params as { roleId?: string }).roleId)
            .filter(Boolean);
        expect(requestedRoleIds).toEqual([
            ...managementRoleIds,
            ...permissionRoleIds.slice(0, 8)
        ]);
    });

    it('pages management roles and keeps permission roles on the first page', async () => {
        mocks.getGroupMembers.mockImplementation(
            async ({ roleId, offset }: { roleId?: string; offset: number }) => {
                if (roleId === 'grol_admin') {
                    return page(offset, 100);
                }
                if (roleId === 'grol_perm') {
                    return page(900, 100);
                }
                return [];
            }
        );

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 0,
                staffRoleIds: {
                    managementRoleIds: ['grol_admin'],
                    permissionRoleIds: ['grol_perm']
                },
                seedRows: []
            })
        );

        await waitFor(() => expect(result.current.model.status).toBe('ready'));
        await waitFor(() =>
            expect(result.current.model.staffRows).toHaveLength(600)
        );
        const adminOffsets = mocks.getGroupMembers.mock.calls
            .filter(
                ([params]) =>
                    (params as { roleId?: string }).roleId === 'grol_admin'
            )
            .map(([params]) => (params as { offset: number }).offset);
        expect(adminOffsets).toEqual([0, 100, 200, 300, 400]);
        const permissionOffsets = mocks.getGroupMembers.mock.calls
            .filter(
                ([params]) =>
                    (params as { roleId?: string }).roleId === 'grol_perm'
            )
            .map(([params]) => (params as { offset: number }).offset);
        expect(permissionOffsets).toEqual([0]);
    });

    it('keeps only the failed role tags when a role page fails', async () => {
        let failModerators = false;
        let ownerMembers = [member(1)];
        mocks.getGroupMembers.mockImplementation(
            async ({ roleId, offset }: { roleId?: string; offset: number }) => {
                if (roleId === 'grol_owner') {
                    return ownerMembers;
                }
                if (roleId === 'grol_mod') {
                    if (failModerators) {
                        throw new Error('rate limited');
                    }
                    return [member(1), member(2)];
                }
                return offset === 0 ? page(0, 3) : [];
            }
        );

        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 3,
                staffRoleIds: {
                    managementRoleIds: ['grol_owner', 'grol_mod'],
                    permissionRoleIds: []
                },
                seedRows: []
            })
        );

        await waitFor(() =>
            expect(
                result.current.model.staffRows.map((row) => ({
                    userId: row.userId,
                    roleIds: row.roleIds
                }))
            ).toEqual([
                { userId: 'usr_1', roleIds: ['grol_owner', 'grol_mod'] },
                { userId: 'usr_2', roleIds: ['grol_mod'] }
            ])
        );

        // 群主角色这次刷新成功、usr_1 已经不在里面；审核角色被限流。
        ownerMembers = [member(3)];
        failModerators = true;
        await act(async () => {
            result.current.refresh();
            await vi.advanceTimersByTimeAsync(0);
        });

        await waitFor(() =>
            expect(
                result.current.model.staffRows.map((row) => ({
                    userId: row.userId,
                    roleIds: row.roleIds
                }))
            ).toEqual([
                // 成功刷新的角色是权威结果：usr_1 的群主标签不能因为另一个角色失败又回来。
                { userId: 'usr_3', roleIds: ['grol_owner'] },
                // 失败的角色保留上一轮已经对上的标签。
                { userId: 'usr_1', roleIds: ['grol_mod'] },
                { userId: 'usr_2', roleIds: ['grol_mod'] }
            ])
        );
    });

    it('keeps loaded members, reports the error and lets the next load more retry', async () => {
        mocks.getGroupMembers
            .mockResolvedValueOnce(page(0, 100))
            .mockRejectedValueOnce(new Error('rate limited'))
            .mockResolvedValueOnce(page(100, 50));
        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 300,
                staffRoleIds: [],
                seedRows: []
            })
        );
        await waitFor(() => expect(result.current.model.status).toBe('ready'));

        await act(async () => {
            await result.current.loadMore();
        });

        expect(result.current.model.error).toBe('rate limited');
        expect(result.current.model.loadedCount).toBe(100);
        expect(result.current.model.hasMore).toBe(true);

        await act(async () => {
            await result.current.loadMore();
        });

        expect(result.current.model.error).toBe('');
        expect(result.current.model.loadedCount).toBe(150);
        expect(result.current.model.hasMore).toBe(false);
        expect(mocks.getGroupMembers).toHaveBeenLastCalledWith(
            expect.objectContaining({ offset: 100 })
        );
    });

    it('asks for the next page after every fetched member even when a page repeats members', async () => {
        mocks.getGroupMembers
            .mockResolvedValueOnce(page(0, 100))
            .mockResolvedValueOnce(page(95, 100))
            .mockResolvedValueOnce([]);
        const { result } = renderHook(() =>
            useGroupDialogMembers({
                endpoint: 'api',
                groupId: 'grp_1',
                active: true,
                totalCount: 300,
                staffRoleIds: [],
                seedRows: []
            })
        );
        await waitFor(() => expect(result.current.model.status).toBe('ready'));

        await act(async () => {
            await result.current.loadMore();
        });
        await act(async () => {
            await result.current.loadMore();
        });

        expect(result.current.model.loadedCount).toBe(195);
        expect(mocks.getGroupMembers).toHaveBeenLastCalledWith(
            expect.objectContaining({ offset: 200 })
        );
    });

    it('loads the next group once the dialog switches groups while open', async () => {
        mocks.getGroupMembers
            .mockResolvedValueOnce(page(0, 3))
            .mockResolvedValueOnce(page(10, 2));
        const { result, rerender } = renderHook(
            ({ groupId }: { groupId: string }) =>
                useGroupDialogMembers({
                    endpoint: 'api',
                    groupId,
                    active: true,
                    totalCount: null,
                    staffRoleIds: [],
                    seedRows: []
                }),
            { initialProps: { groupId: 'grp_1' } }
        );
        await waitFor(() => expect(result.current.model.loadedCount).toBe(3));

        rerender({ groupId: 'grp_2' });

        await waitFor(() => expect(result.current.model.loadedCount).toBe(2));
        expect(mocks.getGroupMembers).toHaveBeenLastCalledWith(
            expect.objectContaining({ groupId: 'grp_2', offset: 0 })
        );
    });
});
