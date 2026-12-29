// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppToastOptions } from '@/services/toastService';
import { useAccountRegistryStore } from '@/state/accountRegistryStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useMultiAccountStore } from '@/state/multiAccountStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import type { InstanceHistoryEntryRow } from './instance-activity/instanceActivityTypes';

const mocks = vi.hoisted(() => ({
    changeMode: vi.fn(),
    confirm: vi.fn(),
    deleteGameLogInstance: vi.fn(),
    queryInstanceHistoryRows: vi.fn(),
    seenPlayersSearch: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
    pickerOptions: [] as {
        label: unknown;
        user?: Record<string, unknown> | null;
    }[],
    runtimeState: {
        auth: {
            currentUserId: 'usr_self',
            currentUserDisplayName: 'Self User',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        }
    },
    userFactsState: {
        usersByKey: {
            other: {
                id: 'usr_other',
                displayName: 'Other User',
                endpoint: 'https://api.vrchat.cloud/api/1'
            }
        }
    }
}));

vi.mock('@/services/toastService', () => ({
    toast: {
        add: (options: AppToastOptions) => {
            switch (options.type) {
                case 'error':
                    return mocks.toastError(options);
                case 'success':
                    return mocks.toastSuccess(options);
                default:
                    throw new Error('Unhandled toast type: ' + options.type);
            }
        }
    }
}));

vi.mock('@/platform/tauri/bindings', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/platform/tauri/bindings')>()),
    commands: { appSeenPlayersSearch: mocks.seenPlayersSearch }
}));

vi.mock('@/repositories/gameLogRepository', () => ({
    default: {
        deleteGameLogInstance: mocks.deleteGameLogInstance
    }
}));

vi.mock('./instanceHistoryScopedQueries', () => ({
    queryInstanceHistoryRows: mocks.queryInstanceHistoryRows
}));

vi.mock('@/state/modalStore', () => ({
    useModalStore: <T,>(
        selector: (state: { confirm: typeof mocks.confirm }) => T
    ) => selector({ confirm: mocks.confirm })
}));

vi.mock('@/state/runtimeStore', () => ({
    useRuntimeStore: <T,>(selector: (state: typeof mocks.runtimeState) => T) =>
        selector(mocks.runtimeState)
}));

vi.mock('@/state/userFactsStore', () => ({
    useUserFactsStore: <T,>(
        selector: (state: typeof mocks.userFactsState) => T
    ) => selector(mocks.userFactsState)
}));

vi.mock('@/components/layout/PageScaffold', () => ({
    // 账号绑定门（聚合态锁定态）用的空态组件。
    EmptyState: ({
        title,
        children
    }: {
        title?: ReactNode;
        children?: ReactNode;
    }) => (
        <div data-testid="locked-state">
            <span>{title}</span>
            {children}
        </div>
    ),
    PageBody: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
    PageScaffold: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    PageToolbar: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    PageToolbarRow: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));

vi.mock('@/components/layout/ToolbarControls', () => ({
    ToolbarActions: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    ToolbarRefreshButton: () => null,
    ToolbarSearch: ({ trailing }: { trailing?: ReactNode }) => (
        <div>{trailing}</div>
    ),
    toolbarSearchDateRangeTrigger: () => null,
    // 模式切换走真实的 changeMode：这里渲染成按钮，点击时调用 Tabs 捕获到的回调。
    ToolbarTabs: ({
        options
    }: {
        options: readonly { value: string; label: string }[];
    }) => (
        <div>
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    onClick={() => mocks.changeMode(option.value)}
                >
                    {option.label}
                </button>
            ))}
        </div>
    ),
    ToolbarStatus: ({ children }: { children?: ReactNode }) => (
        <div data-testid="query-error">{children}</div>
    ),
    ToolbarViewMenu: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    ToolbarViews: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));

vi.mock('@/ui/shadcn/tabs', () => ({
    Tabs: ({
        children,
        onValueChange
    }: {
        children?: ReactNode;
        onValueChange?: (value: string) => void;
    }) => {
        mocks.changeMode.mockImplementation((value: string) =>
            onValueChange?.(value)
        );
        return <div>{children}</div>;
    },
    TabsContent: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));

vi.mock('@/components/date-time-range-picker/DateTimeRangePicker', () => ({
    DateTimeRangePicker: ({
        onChange
    }: {
        onChange: (range: { from: Date; to: Date }) => void;
    }) => (
        <div>
            <button
                type="button"
                onClick={() => {
                    const now = Date.now();
                    onChange({
                        from: new Date(now - 4 * 24 * 60 * 60 * 1000),
                        to: new Date(now - 2 * 24 * 60 * 60 * 1000)
                    });
                }}
            >
                range one
            </button>
            <button
                type="button"
                onClick={() => {
                    const now = Date.now();
                    onChange({
                        from: new Date(now - 24 * 60 * 60 * 1000),
                        to: new Date(now + 24 * 60 * 60 * 1000)
                    });
                }}
            >
                range two
            </button>
        </div>
    )
}));

vi.mock('@/components/search/UserPickerRow', () => ({
    UserPickerRow: ({
        option
    }: {
        option: { label: ReactNode; user?: Record<string, unknown> | null };
    }) => {
        mocks.pickerOptions.push(option);
        return <span>{option.label}</span>;
    }
}));

vi.mock(
    '@/components/dialogs/previous-instances-table/PreviousInstancesViewParts',
    () => ({
        PreviousInstanceDetailsPanel: () => null
    })
);

vi.mock('./components/InstanceHistoryList', () => ({
    InstanceHistoryList: ({
        visibleRows,
        onDeleteRow,
        dateRangeControl
    }: {
        visibleRows: InstanceHistoryEntryRow[];
        onDeleteRow: (row: InstanceHistoryEntryRow) => void;
        dateRangeControl?: ReactNode;
    }) => (
        <div data-testid="history-list">
            {dateRangeControl}
            {visibleRows.map((row, index) => (
                <div key={String(row.id ?? index)}>
                    <span>{row.location}</span>
                    <button type="button" onClick={() => onDeleteRow(row)}>
                        delete {row.location}
                    </button>
                </div>
            ))}
        </div>
    )
}));

vi.mock('./components/InstanceActivityDateControls', () => ({
    InstanceActivityDateControls: () => null
}));

vi.mock('./components/InstanceActivitySettingsPopover', () => ({
    InstanceActivitySettingsPopover: () => null
}));

vi.mock('./instance-activity/useInstanceActivityData', () => ({
    useInstanceActivityData: () => ({
        availableDates: [],
        availableDatesError: '',
        availableDatesStatus: 'ready',
        dataDetail: '',
        dataStatus: 'ready',
        rawRows: [],
        worldDetailsById: {}
    })
}));

vi.mock('./instance-activity/useInstanceActivityRuntime', () => ({
    useInstanceActivityRuntime: () => ({
        favoriteIdSet: new Set<string>(),
        friendIdSet: new Set<string>(),
        hour12: false,
        resolvedTheme: 'dark'
    })
}));

vi.mock('./instance-activity/useInstanceActivitySettings', () => ({
    useInstanceActivitySettings: () => ({
        barWidth: 8,
        handleBarWidthCommit: vi.fn(),
        isChartCollapsed: true,
        isNoFriendInstanceVisible: true,
        isSoloInstanceVisible: true,
        setChartCollapsed: vi.fn(),
        setNoFriendInstanceVisible: vi.fn(),
        setSoloInstanceVisible: vi.fn()
    })
}));

vi.mock('./instance-activity/useInstanceActivityChartLifecycle', () => ({
    useInstanceActivityChartLifecycle: () => ({
        setMainChartElementRef: vi.fn()
    })
}));

vi.mock('@/ui/shadcn/button', () => ({
    Button: ({
        children,
        ...props
    }: ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button {...props}>{children}</button>
    )
}));

vi.mock('@/ui/shadcn/input', async () => {
    const { forwardRef } = await import('react');
    return {
        Input: forwardRef<
            HTMLInputElement,
            React.InputHTMLAttributes<HTMLInputElement>
        >((props, ref) => <input ref={ref} {...props} />)
    };
});

vi.mock('@/ui/shadcn/popover', async () => {
    const { useEffect } = await import('react');
    return {
        Popover: ({
            children,
            onOpenChange
        }: {
            children?: ReactNode;
            onOpenChange?: (open: boolean) => void;
        }) => {
            useEffect(() => {
                onOpenChange?.(true);
            }, [onOpenChange]);
            return <div>{children}</div>;
        },
        PopoverContent: ({ children }: { children?: ReactNode }) => (
            <div>{children}</div>
        ),
        PopoverTrigger: ({ render }: { render: ReactNode }) => render
    };
});

vi.mock('@/ui/shadcn/resizable', () => ({
    ResizableHandle: () => null,
    ResizablePanel: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    ResizablePanelGroup: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));

vi.mock('@/ui/shadcn/scroll-area', () => ({
    ScrollArea: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    )
}));

vi.mock('@/ui/shadcn/spinner', () => ({ Spinner: () => null }));

import { InstanceHistoryPage } from './InstanceHistoryPage';

type Deferred<T> = {
    promise: Promise<T>;
    resolve: (value: T) => void;
    reject: (reason?: Error) => void;
};

function deferred<T>(): Deferred<T> {
    let resolve!: (value: T) => void;
    let reject!: (reason?: Error) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });
    return { promise, resolve, reject };
}

function row(
    location: string,
    events: number[] = [1],
    createdAt = new Date(Date.now() - 60_000).toISOString()
): InstanceHistoryEntryRow {
    return {
        id: location,
        createdAt,
        location,
        events
    };
}

function renderPage() {
    return render(
        <QueryClientProvider client={new QueryClient()}>
            <MemoryRouter>
                <InstanceHistoryPage />
            </MemoryRouter>
        </QueryClientProvider>
    );
}

function renderPageWithDefaultMode(
    defaultMode: 'search' | 'day',
    entry = '/instance-history'
) {
    return render(
        <QueryClientProvider client={new QueryClient()}>
            <MemoryRouter initialEntries={[entry]}>
                <InstanceHistoryPage defaultMode={defaultMode} />
            </MemoryRouter>
        </QueryClientProvider>
    );
}

// 按日图表的「在线时长」标签只在 day 模式出现；搜索模式的日期区间控件只在 search 模式出现。
function expectDayMode() {
    expect(
        screen.getByText('view.charts.instance_activity.online_time')
    ).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'range one' })).toBeNull();
}

function expectSearchMode() {
    expect(screen.getByRole('button', { name: 'range one' })).not.toBeNull();
    expect(
        screen.queryByText('view.charts.instance_activity.online_time')
    ).toBeNull();
}

describe('InstanceHistoryPage', () => {
    afterEach(() => {
        cleanup();
        resetOwnerScopeStores();
        useFriendRosterStore.getState().resetRoster();
    });

    beforeEach(() => {
        resetOwnerScopeStores();
        useFriendRosterStore.getState().resetRoster();
        mocks.confirm.mockReset();
        mocks.deleteGameLogInstance.mockReset();
        mocks.queryInstanceHistoryRows.mockReset();
        mocks.toastError.mockReset();
        mocks.toastSuccess.mockReset();
        mocks.pickerOptions.length = 0;
        mocks.confirm.mockResolvedValue({ ok: true, reason: 'ok' });
        mocks.deleteGameLogInstance.mockResolvedValue(undefined);
        mocks.queryInstanceHistoryRows.mockResolvedValue([]);
        // 目标名单按 scope 派生（合并名册），不再是全局 userFacts。
        useFriendRosterStore.getState().setRosterSnapshot({
            currentUserId: 'usr_self',
            friendsById: {
                usr_other: {
                    id: 'usr_other',
                    displayName: 'Other User',
                    username: 'other',
                    iconUrl: 'https://api.vrchat.cloud/file/file_other/1/file'
                }
            }
        });
        // 上游：从游戏日志里找「见过的玩家」。
        mocks.seenPlayersSearch.mockReset();
        mocks.seenPlayersSearch.mockResolvedValue([]);
    });

    it('renders the page body in the aggregate view', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderPage();

        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );
        expect(screen.getByTestId('history-list')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
        // 聚合态默认目标 = 活跃账号自己，owner 范围由查询层按 scope 追加。
        expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_self' })
        );
    });

    it('defaults the target to the focused account', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderPage();

        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );
        expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'usr_other' })
        );
    });

    it('lists one self row per scoped account, each with its own avatar', async () => {
        useMultiAccountStore.setState({ enabled: true });
        useAccountRegistryStore.getState().setAccountRegistry({
            accounts: [
                {
                    userId: 'usr_self',
                    displayName: 'Self User',
                    username: 'self',
                    avatarUrl: 'https://api.vrchat.cloud/file/file_self/1/file',
                    session: 'active',
                    friendCount: 0,
                    feedCount: 0,
                    unreadNotificationCount: 0
                },
                {
                    userId: 'usr_third',
                    displayName: 'Third User',
                    username: 'third',
                    avatarUrl:
                        'https://api.vrchat.cloud/file/file_third/1/file',
                    session: 'offline',
                    friendCount: 0,
                    feedCount: 0,
                    unreadNotificationCount: 0
                }
            ],
            identities: [
                {
                    userId: 'usr_self',
                    slot: 1,
                    abbreviation: 'SU',
                    abbreviationKind: 'latin'
                },
                {
                    userId: 'usr_third',
                    slot: 2,
                    abbreviation: 'TU',
                    abbreviationKind: 'latin'
                }
            ],
            order: ['usr_self', 'usr_third']
        });

        renderPage();

        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );
        const selfIconsById = new Map<string, unknown>();
        for (const option of mocks.pickerOptions) {
            const userId = String(option.user?.id ?? '');
            if (userId === 'usr_self' || userId === 'usr_third') {
                selfIconsById.set(userId, option.user?.iconUrl);
            }
        }
        expect([...selfIconsById.entries()]).toEqual([
            ['usr_self', 'https://api.vrchat.cloud/file/file_self/1/file'],
            ['usr_third', 'https://api.vrchat.cloud/file/file_third/1/file']
        ]);
    });

    it('renders the page body once an account is focused', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderPage();

        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );
        expect(screen.getByTestId('history-list')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    it('renders the page body unchanged for single-account users', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        renderPage();

        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );
        expect(screen.getByTestId('history-list')).not.toBeNull();
        expect(
            document.querySelector('[data-account-bound-page-gate]')
        ).toBeNull();
    });

    // 上游新增：从游戏日志里找见过的玩家（不在已知好友名单里的也能选）。
    it('offers players seen in the game log that are not already known', async () => {
        const user = userEvent.setup();
        mocks.seenPlayersSearch.mockResolvedValue([
            {
                userId: 'usr_other',
                displayName: 'Other User',
                matchedName: 'Other User',
                isFriend: false,
                encounterCount: 3,
                lastSeen: '2026-05-01T00:00:00.000Z'
            },
            {
                userId: 'usr_stranger',
                displayName: 'Old Stranger',
                matchedName: 'Old Stranger',
                isFriend: false,
                encounterCount: 20,
                lastSeen: '2025-05-09T02:33:59.000Z'
            }
        ]);
        renderPage();
        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );

        await user.type(screen.getByPlaceholderText(/placeholder.user/), 'er');

        await user.click(
            await screen.findByRole('button', { name: 'Old Stranger' })
        );
        expect(mocks.seenPlayersSearch).toHaveBeenLastCalledWith('er', 25);
        expect(
            screen.getAllByRole('button', { name: 'Other User' })
        ).toHaveLength(1);
        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenLastCalledWith(
                expect.objectContaining({ userId: 'usr_stranger' })
            )
        );
    });

    it('ignores stale failures after a user switch and stale successes after a range switch', async () => {
        const user = userEvent.setup();
        const selfRequest = deferred<InstanceHistoryEntryRow[]>();
        const otherRequest = deferred<InstanceHistoryEntryRow[]>();
        const firstRangeRequest = deferred<InstanceHistoryEntryRow[]>();
        const secondRangeRequest = deferred<InstanceHistoryEntryRow[]>();
        mocks.queryInstanceHistoryRows
            .mockImplementationOnce(() => selfRequest.promise)
            .mockImplementationOnce(() => otherRequest.promise)
            .mockImplementationOnce(() => firstRangeRequest.promise)
            .mockImplementationOnce(() => secondRangeRequest.promise);

        renderPage();
        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(1)
        );

        await user.click(screen.getByRole('button', { name: 'Other User' }));
        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(2)
        );
        await act(async () => {
            otherRequest.resolve([row('wrld_other:1')]);
            selfRequest.reject(new Error('stale self failure'));
        });

        expect(await screen.findByText('wrld_other:1')).not.toBeNull();
        expect(screen.queryByText('stale self failure')).toBeNull();

        await user.click(screen.getByRole('button', { name: 'range one' }));
        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(3)
        );
        await user.click(screen.getByRole('button', { name: 'range two' }));
        await waitFor(() =>
            expect(mocks.queryInstanceHistoryRows).toHaveBeenCalledTimes(4)
        );
        await act(async () => {
            secondRangeRequest.resolve([row('wrld_newest:1')]);
            firstRangeRequest.resolve([
                row(
                    'wrld_stale:1',
                    [1],
                    new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString()
                )
            ]);
        });

        expect(await screen.findByText('wrld_newest:1')).not.toBeNull();
        expect(screen.queryByText('wrld_stale:1')).toBeNull();
    });

    it('confirms before deleting and requires event ids', async () => {
        const user = userEvent.setup();
        const rowWithoutEvents = row('wrld_without_events:1', []);
        mocks.queryInstanceHistoryRows.mockResolvedValue([rowWithoutEvents]);

        renderPage();
        await user.click(
            await screen.findByRole('button', {
                name: 'delete wrld_without_events:1'
            })
        );

        await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
        expect(mocks.deleteGameLogInstance).not.toHaveBeenCalled();
        expect(mocks.toastError).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'error',
                title: 'dialog.previous_instances.error.this_user_instance_row_cannot_be_deleted_without_event_ids'
            })
        );
        expect(screen.getByText('wrld_without_events:1')).not.toBeNull();
    });

    it('removes a row only after confirmation and successful persistence', async () => {
        const user = userEvent.setup();
        const confirmation = deferred<{ ok: boolean; reason: string }>();
        mocks.confirm.mockReturnValue(confirmation.promise);
        mocks.queryInstanceHistoryRows.mockResolvedValue([
            row('wrld_delete:1', [41, 42])
        ]);

        renderPage();
        await user.click(
            await screen.findByRole('button', {
                name: 'delete wrld_delete:1'
            })
        );

        expect(mocks.confirm).toHaveBeenCalledTimes(1);
        expect(mocks.deleteGameLogInstance).not.toHaveBeenCalled();
        await act(async () => {
            confirmation.resolve({ ok: true, reason: 'ok' });
        });

        await waitFor(() =>
            expect(mocks.deleteGameLogInstance).toHaveBeenCalledWith({
                location: 'wrld_delete:1',
                events: [41, 42]
            })
        );
        await waitFor(() =>
            expect(screen.queryByText('wrld_delete:1')).toBeNull()
        );
        expect(mocks.toastSuccess).toHaveBeenCalledTimes(1);
    });

    it('keeps the row when persistence fails', async () => {
        const user = userEvent.setup();
        mocks.queryInstanceHistoryRows.mockResolvedValue([
            row('wrld_keep:1', [9])
        ]);
        mocks.deleteGameLogInstance.mockRejectedValue(
            new Error('delete failed')
        );

        renderPage();
        await user.click(
            await screen.findByRole('button', { name: 'delete wrld_keep:1' })
        );

        await waitFor(() =>
            expect(mocks.toastError).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'error',
                    title: 'delete failed'
                })
            )
        );
        expect(screen.getByText('wrld_keep:1')).not.toBeNull();
    });

    it('stays in search mode when no default mode is given', () => {
        renderPage();

        expectSearchMode();
    });

    it('falls back to the default mode when the url has no mode', () => {
        renderPageWithDefaultMode('day');

        expectDayMode();
    });

    it('keeps an explicit url mode over the default mode', () => {
        renderPageWithDefaultMode('day', '/instance-history?mode=search');

        expectSearchMode();
    });

    it('keeps a manual mode switch instead of snapping back to the default mode', async () => {
        const user = userEvent.setup();
        renderPageWithDefaultMode('day');
        expectDayMode();

        await user.click(
            screen.getByRole('button', {
                name: 'view.instance_history.mode.search'
            })
        );

        expectSearchMode();
    });
});
