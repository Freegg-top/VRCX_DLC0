// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps, PropsWithChildren, ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 多选模式在内容面板里的接线：卡片进入「点击即选中」并常显复选框、顶部出现操作栏、
 * 底部旧的选择条让位、Esc / 「退出」退出并清空选择、批量移动 / 删除走逐条执行器。
 *
 * 卡片本身用标记节点替换：这里断言的是面板的接线，不是卡片内部渲染。
 */

const mocks = vi.hoisted(() => ({
    bulkDeleteSelectionItemByItem: vi.fn(),
    bulkMoveSelectionItemByItem: vi.fn(),
    exitBulkMode: vi.fn()
}));

vi.mock('./FavoriteCard', () => ({
    FavoriteCard: (props: {
        item: { id: string; key: string; title?: string };
        selectionActive?: boolean;
        selectionPinned?: boolean;
        selected?: boolean;
        onToggleSelect?: (
            key: string,
            selected: boolean,
            shift: boolean
        ) => void;
    }) => (
        <div>
            <button
                type="button"
                data-testid={`favorite-card-${props.item.id}`}
                data-selection-active={String(Boolean(props.selectionActive))}
                data-selection-pinned={String(Boolean(props.selectionPinned))}
                data-selected={String(Boolean(props.selected))}
                onClick={() => {
                    // 与真实卡片一致：只有选择模式激活时点击卡片才切换选中。
                    if (props.selectionActive) {
                        props.onToggleSelect?.(
                            props.item.key,
                            !props.selected,
                            false
                        );
                    }
                }}
            >
                {props.item.title}
            </button>
            <button
                type="button"
                data-testid={`favorite-card-checkbox-${props.item.id}`}
                onClick={() =>
                    props.onToggleSelect?.(
                        props.item.key,
                        !props.selected,
                        false
                    )
                }
            >
                checkbox
            </button>
        </div>
    )
}));

vi.mock('@/ui/shadcn/dropdown-menu', () => {
    const Container = ({ children }: PropsWithChildren) => (
        <div>{children}</div>
    );

    return {
        DropdownMenu: Container,
        DropdownMenuContent: Container,
        DropdownMenuGroup: Container,
        DropdownMenuItem: ({
            children,
            ...props
        }: ComponentProps<'button'>) => (
            <button role="menuitem" {...props}>
                {children}
            </button>
        ),
        DropdownMenuLabel: ({ children }: PropsWithChildren) => (
            <span>{children}</span>
        ),
        DropdownMenuSeparator: () => <hr />,
        DropdownMenuTrigger: ({ render }: { render?: ReactNode }) => (
            <>{render}</>
        )
    };
});

import type { FavoriteGroupView, FavoriteItem } from '../favoritesTypes';
import { useFavoritesSelectionState } from '../useFavoritesSelectionState';
import { FavoritesContentPanel } from './FavoritesPanels';

function worldItem(id: string): FavoriteItem {
    return {
        key: `remote:worlds:${id}`,
        id,
        kind: 'world',
        source: 'remote',
        groupKey: 'remote:worlds',
        groupLabel: 'Worlds',
        title: `World ${id}`
    };
}

const items = [worldItem('wrld_a'), worldItem('wrld_b'), worldItem('wrld_c')];

const moveTarget: FavoriteGroupView = {
    key: 'local:7',
    source: 'local',
    label: 'Local picks'
};

const favoriteCommands = new Proxy(
    {
        bulkDeleteSelectionItemByItem: mocks.bulkDeleteSelectionItemByItem,
        bulkItemPending: false,
        bulkMoveSelectionItemByItem: mocks.bulkMoveSelectionItemByItem,
        copyTargets: [moveTarget],
        moveTargets: [moveTarget],
        removingFavoriteKey: ''
    } as Record<string, unknown>,
    {
        get(target, key) {
            if (typeof key !== 'string') {
                return undefined;
            }
            if (!(key in target)) {
                target[key] = vi.fn();
            }
            return target[key];
        }
    }
);

function Harness({ active }: { active: boolean }) {
    const selection = useFavoritesSelectionState({
        contentItems: items,
        kind: 'world',
        resetToken: 'world:remote:remote:worlds:usr_self:'
    });
    const bulk = {
        active,
        toggle: vi.fn(),
        exit: mocks.exitBulkMode
    };
    return (
        <MemoryRouter>
            <FavoritesContentPanel
                bulk={bulk as never}
                collections={
                    {
                        favoriteDetail: '',
                        favoriteLoadStatus: 'ready',
                        remoteEntityDetails: { status: 'ready' }
                    } as never
                }
                favoriteCommands={favoriteCommands as never}
                filters={
                    {
                        searchMode: 'name',
                        searchQuery: '',
                        selectedGroupKey: 'remote:worlds',
                        selectedSource: 'remote',
                        setSearchQuery: vi.fn()
                    } as never
                }
                kind="world"
                layout={
                    {
                        density: 'standard',
                        handleDensityChange: vi.fn(),
                        handleSortValueChange: vi.fn(),
                        sortValue: 'name'
                    } as never
                }
                order={
                    {
                        canEdit: false,
                        canMoveSelection: false,
                        editing: false,
                        moveItem: vi.fn(),
                        moveSelectionToEdge: vi.fn(),
                        start: vi.fn(),
                        stop: vi.fn()
                    } as never
                }
                selection={selection}
                viewData={
                    {
                        contentItems: items,
                        hasSearchInput: false,
                        isSearchActive: false,
                        localGroups: [moveTarget],
                        pageConfig: { searchPlaceholder: 'search' },
                        remoteGroups: [],
                        selectedGroup: {
                            key: 'remote:worlds',
                            source: 'remote',
                            label: 'Worlds',
                            count: items.length
                        }
                    } as never
                }
                instanceActionGatesByItemKey={new Map()}
                onVisibleWorldIdsChange={vi.fn()}
            />
        </MemoryRouter>
    );
}

function card(id: string) {
    return screen.getByTestId(`favorite-card-${id}`);
}

beforeEach(() => {
    vi.clearAllMocks();
});

afterEach(() => {
    cleanup();
});

describe('FavoritesContentPanel bulk mode', () => {
    it('leaves cards in normal mode without the bulk bar', () => {
        render(<Harness active={false} />);

        expect(screen.queryByTestId('favorites-bulk-bar')).toBeNull();
        expect(card('wrld_a').dataset.selectionActive).toBe('false');
        expect(card('wrld_a').dataset.selectionPinned).toBe('false');
    });

    it('pins checkboxes and shows the top action bar in bulk mode', () => {
        render(<Harness active />);

        expect(screen.getByTestId('favorites-bulk-bar')).not.toBeNull();
        for (const item of items) {
            expect(card(item.id).dataset.selectionActive).toBe('true');
            expect(card(item.id).dataset.selectionPinned).toBe('true');
        }
        // 没有选中项时底部旧选择条本来就不渲染。
        expect(
            screen.queryByRole('button', {
                name: 'view.favorite.bulk_unfavorite'
            })
        ).toBeNull();
    });

    it('toggles selection on card click, selects all visible and clears', () => {
        render(<Harness active />);

        fireEvent.click(card('wrld_a'));
        fireEvent.click(card('wrld_c'));
        expect(card('wrld_a').dataset.selected).toBe('true');
        expect(card('wrld_b').dataset.selected).toBe('false');
        expect(card('wrld_c').dataset.selected).toBe('true');
        // 多选模式下底部旧的选择条让位给顶部操作栏。
        expect(
            screen.queryByRole('button', {
                name: 'view.favorite.bulk_unfavorite'
            })
        ).toBeNull();

        fireEvent.click(
            screen.getByRole('button', { name: 'view.favorite.select_all' })
        );
        for (const item of items) {
            expect(card(item.id).dataset.selected).toBe('true');
        }

        fireEvent.click(
            screen.getByRole('button', {
                name: 'view.favorite.bulk.clear_selection'
            })
        );
        for (const item of items) {
            expect(card(item.id).dataset.selected).toBe('false');
        }
    });

    it('runs the item-by-item move and delete executors', () => {
        render(<Harness active />);
        fireEvent.click(card('wrld_a'));

        fireEvent.click(screen.getByRole('menuitem'));
        expect(mocks.bulkMoveSelectionItemByItem).toHaveBeenCalledWith(
            moveTarget
        );

        fireEvent.click(
            screen.getByRole('button', { name: 'common.actions.delete' })
        );
        expect(mocks.bulkDeleteSelectionItemByItem).toHaveBeenCalledTimes(1);
    });

    it('exits bulk mode from the bar button and from Escape', () => {
        render(<Harness active />);

        fireEvent.click(
            screen.getByRole('button', { name: 'view.favorite.bulk.exit' })
        );
        expect(mocks.exitBulkMode).toHaveBeenCalledTimes(1);

        fireEvent.keyDown(window, { key: 'Escape' });
        expect(mocks.exitBulkMode).toHaveBeenCalledTimes(2);
    });

    it('ignores Escape that a popup already handled or that was typed in a field', () => {
        render(<Harness active />);

        // 菜单 / 对话框自己先处理掉的 Esc（已 preventDefault）不能顺带退出多选模式。
        const handled = new KeyboardEvent('keydown', {
            key: 'Escape',
            bubbles: true,
            cancelable: true
        });
        handled.preventDefault();
        window.dispatchEvent(handled);
        expect(mocks.exitBulkMode).not.toHaveBeenCalled();

        const input = document.createElement('input');
        document.body.append(input);
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(mocks.exitBulkMode).not.toHaveBeenCalled();
        input.remove();
    });

    it('keeps the bottom selection bar outside bulk mode', () => {
        render(<Harness active={false} />);

        // 普通模式下点击卡片不会切换选中（卡片自己负责打开详情）。
        fireEvent.click(card('wrld_a'));
        expect(card('wrld_a').dataset.selected).toBe('false');
        expect(screen.queryByTestId('favorites-bulk-bar')).toBeNull();

        // 悬停复选框照旧能选中，底部选择条照旧出现。
        fireEvent.click(screen.getByTestId('favorite-card-checkbox-wrld_a'));
        expect(card('wrld_a').dataset.selected).toBe('true');
        expect(
            screen.getByRole('button', {
                name: 'view.favorite.bulk_unfavorite'
            })
        ).not.toBeNull();
        expect(screen.queryByTestId('favorites-bulk-bar')).toBeNull();
    });
});
