// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useFriendNumberRemapStore } from '@/state/friendNumberRemapStore';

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
        useFriendNumberRemapStore.setState({
            hydratedUserId: 'usr_owner',
            friendNumberRemap: false
        });

        useFriendNumberRemapStore.getState().setFriendNumberRemap(true);
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            true
        );

        useFriendNumberRemapStore.getState().setFriendNumberRemap(false);
        expect(useFriendNumberRemapStore.getState().friendNumberRemap).toBe(
            false
        );
    });
});
