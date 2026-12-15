// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    selectFriendNumberRemap,
    useFriendNumberRemapStore
} from '@/state/friendNumberRemapStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { FriendListToolbar } from './FriendListToolbar';

// TableColumnVisibilityMenu 只需要 getAllLeafColumns 与 options.meta。
const table = {
    getAllLeafColumns: () => [],
    options: { meta: {} }
} as unknown as Parameters<typeof FriendListToolbar>[0]['table'];

function renderToolbar({
    friendNumberRemap,
    onToggleFriendNumberRemap
}: {
    friendNumberRemap: boolean;
    onToggleFriendNumberRemap: (value: boolean) => void;
}) {
    return render(
        <FriendListToolbar
            bulkModel={{
                bulkUnfriendMode: false,
                isBulkDeleting: false,
                selectedFriendCount: 0
            }}
            filterModel={{
                activeSearchFilterIds: new Set(),
                favoritesOnly: false,
                isFavoritesLoaded: true,
                searchQuery: ''
            }}
            loadModel={{
                currentUserId: 'usr_owner',
                isLoadingUserDetails: false,
                isMutualFetching: false,
                isMutualOptOut: false,
                mutualProgress: { current: 0, total: 0 }
            }}
            table={table}
            friendNumberRemap={friendNumberRemap}
            toolbarCommands={{
                onBulkUnfriend: vi.fn(),
                onBulkUnfriendModeChange: vi.fn(),
                onLoadFriendUserDetails: vi.fn(),
                onLoadMutualFriends: vi.fn(),
                onResetTableLayout: vi.fn(),
                onSearchChange: vi.fn(),
                onSearchFilterChange: vi.fn(),
                onToggleFavoritesOnly: vi.fn(),
                onToggleFriendNumberRemap
            }}
        />
    );
}

afterEach(cleanup);

describe('FriendListToolbar 好友序号重编排开关', () => {
    it('渲染开关并在点击时回调切换函数', () => {
        const onToggleFriendNumberRemap = vi.fn();
        renderToolbar({
            friendNumberRemap: false,
            onToggleFriendNumberRemap
        });

        const toggle = screen.getByRole('switch', {
            name: 'view.friend_list.friend_number_toggle'
        });
        expect(toggle.getAttribute('aria-checked')).toBe('false');

        fireEvent.click(toggle);
        expect(onToggleFriendNumberRemap).toHaveBeenCalledWith(
            true,
            expect.anything()
        );
    });

    it('开关开启时显示已启用状态', () => {
        renderToolbar({
            friendNumberRemap: true,
            onToggleFriendNumberRemap: vi.fn()
        });

        const toggle = screen.getByRole('switch', {
            name: 'view.friend_list.friend_number_toggle'
        });
        expect(toggle.getAttribute('aria-checked')).toBe('true');
    });

    it('未登录时开关禁用（无当前账号可写配置）', () => {
        render(
            <FriendListToolbar
                bulkModel={{
                    bulkUnfriendMode: false,
                    isBulkDeleting: false,
                    selectedFriendCount: 0
                }}
                filterModel={{
                    activeSearchFilterIds: new Set(),
                    favoritesOnly: false,
                    isFavoritesLoaded: true,
                    searchQuery: ''
                }}
                loadModel={{
                    currentUserId: null,
                    isLoadingUserDetails: false,
                    isMutualFetching: false,
                    isMutualOptOut: false,
                    mutualProgress: { current: 0, total: 0 }
                }}
                table={table}
                friendNumberRemap={false}
                toolbarCommands={{
                    onBulkUnfriend: vi.fn(),
                    onBulkUnfriendModeChange: vi.fn(),
                    onLoadFriendUserDetails: vi.fn(),
                    onLoadMutualFriends: vi.fn(),
                    onResetTableLayout: vi.fn(),
                    onSearchChange: vi.fn(),
                    onSearchFilterChange: vi.fn(),
                    onToggleFavoritesOnly: vi.fn(),
                    onToggleFriendNumberRemap: vi.fn()
                }}
            />
        );

        const disabledToggle = screen.getByRole('switch', {
            name: 'view.friend_list.friend_number_toggle'
        });
        expect(disabledToggle.getAttribute('aria-disabled')).toBe('true');
    });
});

describe('useFriendNumberRemapStore 与工具栏联动（开关行为）', () => {
    afterEach(() => {
        useFriendNumberRemapStore.getState().resetFriendNumberRemap();
    });

    it('切换开关后 store 状态翻转（列表页据此重建列）', () => {
        const setFriendNumberRemap =
            useFriendNumberRemapStore.getState().setFriendNumberRemap;
        const enabledFor = (userId: string) =>
            selectFriendNumberRemap(userId)(
                useFriendNumberRemapStore.getState()
            );

        setFriendNumberRemap('usr_owner', true);
        expect(enabledFor('usr_owner')).toBe(true);

        setFriendNumberRemap('usr_owner', false);
        expect(enabledFor('usr_owner')).toBe(false);
    });
});

describe('FriendListToolbar 批量删好友入口', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    function renderBulkToolbar(onBulkUnfriend: () => void) {
        return render(
            <FriendListToolbar
                bulkModel={{
                    bulkUnfriendMode: true,
                    isBulkDeleting: false,
                    selectedFriendCount: 2
                }}
                filterModel={{
                    activeSearchFilterIds: new Set(),
                    favoritesOnly: false,
                    isFavoritesLoaded: true,
                    searchQuery: ''
                }}
                loadModel={{
                    currentUserId: 'usr_owner',
                    isLoadingUserDetails: false,
                    isMutualFetching: false,
                    isMutualOptOut: false,
                    mutualProgress: { current: 0, total: 0 }
                }}
                table={table}
                friendNumberRemap={false}
                toolbarCommands={{
                    onBulkUnfriend,
                    onBulkUnfriendModeChange: vi.fn(),
                    onLoadFriendUserDetails: vi.fn(),
                    onLoadMutualFriends: vi.fn(),
                    onResetTableLayout: vi.fn(),
                    onSearchChange: vi.fn(),
                    onSearchFilterChange: vi.fn(),
                    onToggleFavoritesOnly: vi.fn(),
                    onToggleFriendNumberRemap: vi.fn()
                }}
            />
        );
    }

    it('聚合态禁用批量删好友按钮', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        const onBulkUnfriend = vi.fn();

        renderBulkToolbar(onBulkUnfriend);

        const button = screen.getByRole('button', {
            name: 'view.friend_list.bulk_unfriend_selection'
        });
        expect(button.hasAttribute('disabled')).toBe(true);
        fireEvent.click(button);
        expect(onBulkUnfriend).not.toHaveBeenCalled();
    });

    it('聚焦活跃账号后放开批量删好友按钮', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self'
        });
        focusOwnerScopeAccount('usr_self');
        const onBulkUnfriend = vi.fn();

        renderBulkToolbar(onBulkUnfriend);

        const button = screen.getByRole('button', {
            name: 'view.friend_list.bulk_unfriend_selection'
        });
        expect(button.hasAttribute('disabled')).toBe(false);
        fireEvent.click(button);
        expect(onBulkUnfriend).toHaveBeenCalledTimes(1);
    });

    it('聚焦非活跃账号时禁用批量删好友（批量命令没有 actingUserId）', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self'
        });
        focusOwnerScopeAccount('usr_other');
        const onBulkUnfriend = vi.fn();

        renderBulkToolbar(onBulkUnfriend);

        const button = screen.getByRole('button', {
            name: 'view.friend_list.bulk_unfriend_selection'
        });
        expect(button.hasAttribute('disabled')).toBe(true);
        fireEvent.click(button);
        expect(onBulkUnfriend).not.toHaveBeenCalled();
    });
});

describe('FriendListToolbar 批量拉取入口', () => {
    beforeEach(() => {
        resetOwnerScopeStores();
    });

    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
    });

    it('聚焦非活跃账号时「加载共同好友」与「加载资料」保持可用', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self'
        });
        focusOwnerScopeAccount('usr_other');

        renderToolbar({
            friendNumberRemap: false,
            onToggleFriendNumberRemap: vi.fn()
        });

        // 两个批量命令都已支持非活跃账号（ownerUserId / actingUserId）：
        // 归属账号解析得出来（= 聚焦账号）就不该再锁。
        expect(
            screen
                .getByRole('button', {
                    name: 'view.friend_list.load_mutual_friends'
                })
                .hasAttribute('disabled')
        ).toBe(false);
        expect(
            screen
                .getByRole('button', { name: 'view.friend_list.load' })
                .hasAttribute('disabled')
        ).toBe(false);
    });

    it('解析不出归属账号（聚合态）时才禁用', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self'
        });

        renderToolbar({
            friendNumberRemap: false,
            onToggleFriendNumberRemap: vi.fn()
        });

        expect(
            screen
                .getByRole('button', {
                    name: 'view.friend_list.load_mutual_friends'
                })
                .hasAttribute('disabled')
        ).toBe(true);
        expect(
            screen
                .getByRole('button', { name: 'view.friend_list.load' })
                .hasAttribute('disabled')
        ).toBe(true);
    });

    it('聚焦活跃账号时保持可用', () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self'
        });
        focusOwnerScopeAccount('usr_self');

        renderToolbar({
            friendNumberRemap: false,
            onToggleFriendNumberRemap: vi.fn()
        });

        expect(
            screen
                .getByRole('button', {
                    name: 'view.friend_list.load_mutual_friends'
                })
                .hasAttribute('disabled')
        ).toBe(false);
        expect(
            screen
                .getByRole('button', { name: 'view.friend_list.load' })
                .hasAttribute('disabled')
        ).toBe(false);
    });
});
