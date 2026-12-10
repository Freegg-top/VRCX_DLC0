// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 收藏三页（好友 / 世界 / 模型）的「仅聚焦模式可用」门控测试。
 *
 * 覆盖三条语义：
 * - 聚合态（多账号 UI 可见且未聚焦）：整页锁定，页面主体不挂载，
 *   收藏查询命令一次都不发（门包在 FavoritesPage 外面，控制器 hooks 不跑）；
 * - 聚焦态：主体正常渲染，范围链照常工作 —— 查询命令收到 `[focusedUserId]`；
 * - 单账号：零变化，主体渲染，命令不追加范围（`null` = 旧的单活跃账号路径）。
 *
 * 展示层（工具栏 / 面板 / 对话框 / 分栏）在这里被替换成标记节点：
 * 断言的是「主体挂没挂载 + 查询命令发了什么」，不是卡片渲染细节。
 */

const bindingsMocks = vi.hoisted(() => {
    const commandMocks = new Map<string, ReturnType<typeof vi.fn>>();
    const commands = new Proxy({} as Record<string, ReturnType<typeof vi.fn>>, {
        get(_target, key) {
            if (typeof key !== 'string' || key === 'then') {
                return undefined;
            }
            let command = commandMocks.get(key);
            if (!command) {
                command = vi.fn(async () => undefined);
                commandMocks.set(key, command);
            }
            return command;
        }
    });
    return { commandMocks, commands };
});

const mocks = vi.hoisted(() => ({
    configGetBool: vi.fn(),
    configGetObject: vi.fn(),
    configGetString: vi.fn(),
    configSetBool: vi.fn(),
    configSetObject: vi.fn(),
    configSetString: vi.fn(),
    getAvatarHistory: vi.fn(),
    getUserProfile: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: bindingsMocks.commands
}));

vi.mock('@/repositories/configRepository', () => ({
    default: {
        getBool: mocks.configGetBool,
        getObject: mocks.configGetObject,
        getString: mocks.configGetString,
        setBool: mocks.configSetBool,
        setObject: mocks.configSetObject,
        setString: mocks.configSetString
    }
}));

vi.mock('@/repositories/avatarLocalRepository', () => ({
    default: {
        clearAvatarHistory: vi.fn(),
        getAvatarHistory: mocks.getAvatarHistory
    }
}));

vi.mock('@/repositories/userProfileRepository', () => ({
    default: { getUserProfile: mocks.getUserProfile }
}));

vi.mock('@/services/toastService', () => ({
    appToastManagers: {},
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/state/modalStore', () => {
    const state = {
        boopPrompt: vi.fn(async () => ({ ok: false })),
        confirm: vi.fn(async () => ({ ok: false })),
        prompt: vi.fn(async () => ({ ok: false, value: '' }))
    };
    const useModalStore = (selector?: (value: typeof state) => unknown) =>
        selector ? selector(state) : state;
    return { useModalStore };
});

// 远端详情补全与缓存兜底与本用例无关（页面主体挂载与否才是重点），替换掉避免
// 额外的 hydrate 命令与 react-query 依赖。
vi.mock('./useFavoriteRemoteDetails', () => ({
    useFavoriteRemoteDetails: () => ({
        availabilityById: {},
        data: {},
        status: 'ready'
    })
}));
vi.mock('./useAvatarDetailFallbacks', () => ({
    useAvatarDetailFallbacks: () => ({})
}));

vi.mock('./components/FavoritesToolbar', () => ({
    FavoritesToolbar: () => <div data-testid="favorites-toolbar" />
}));
vi.mock('./components/FavoritesPanels', () => ({
    FavoritesContentPanel: ({ kind }: { kind: string }) => (
        <div data-testid="favorites-content" data-kind={kind} />
    ),
    FavoritesGroupRailPanel: ({ kind }: { kind: string }) => (
        <div data-testid="favorites-group-rail" data-kind={kind} />
    )
}));
vi.mock('./components/FavoriteExportDialog', () => ({
    FavoriteExportDialog: () => null
}));
vi.mock('./components/FavoriteShareCollectionDialog', () => ({
    FavoriteShareCollectionDialog: () => null
}));
vi.mock('@/ui/shadcn/resizable', () => ({
    ResizableHandle: () => <div data-testid="favorites-resizable-handle" />,
    ResizablePanel: ({ children }: { children?: ReactNode }) => (
        <div>{children}</div>
    ),
    ResizablePanelGroup: ({ children }: { children?: ReactNode }) => (
        <div data-testid="favorites-splitter">{children}</div>
    )
}));

import { useFavoriteStore } from '@/state/favoriteStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import { useSessionStore } from '@/state/sessionStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import {
    FavoriteAvatarsPage,
    FavoriteFriendsPage,
    FavoriteWorldsPage
} from './FavoritesPage';

type FavoriteKind = 'friend' | 'world' | 'avatar';

const PAGES: Array<{
    kind: FavoriteKind;
    label: string;
    Page: (props: { embedded?: boolean }) => ReactNode;
}> = [
    { kind: 'friend', label: '收藏好友', Page: FavoriteFriendsPage },
    { kind: 'world', label: '收藏世界', Page: FavoriteWorldsPage },
    { kind: 'avatar', label: '收藏模型', Page: FavoriteAvatarsPage }
];

function commandMock(name: string) {
    return bindingsMocks.commands[name];
}

function renderPage(Page: (props: { embedded?: boolean }) => ReactNode) {
    return render(
        <MemoryRouter>
            <Page />
        </MemoryRouter>
    );
}

function expectBodyMounted(kind: FavoriteKind) {
    expect(document.querySelector('[data-account-bound-page-gate]')).toBeNull();
    expect(screen.getByTestId('favorites-toolbar')).not.toBeNull();
    expect(screen.getByTestId('favorites-content').dataset.kind).toBe(kind);
}

beforeEach(() => {
    resetOwnerScopeStores();
    // 触达三个收藏查询命令（代理按需创建 mock），再统一复位。
    commandMock('appFavoriteList');
    commandMock('appFavoriteLocalSnapshot');
    commandMock('appFavoriteLocalCustomOrder');
    for (const command of bindingsMocks.commandMocks.values()) {
        command.mockReset();
        command.mockResolvedValue(undefined);
    }
    commandMock('appFavoriteList').mockResolvedValue([]);
    commandMock('appFavoriteLocalCustomOrder').mockResolvedValue([]);
    commandMock('appFavoriteLocalSnapshot').mockResolvedValue({
        favorites: [],
        groups: []
    });
    mocks.configGetString.mockImplementation(
        async (key: string, fallback: unknown) =>
            // 排序固定为 custom：让「本地自定义顺序」这条带范围链的查询在三种页面
            // 上都会发一次，聚焦 / 单账号的范围断言才有可观测对象。
            key.includes('Sort') ? 'custom' : fallback
    );
    mocks.configGetBool.mockResolvedValue(true);
    mocks.configGetObject.mockResolvedValue(null);
    mocks.configSetBool.mockResolvedValue(undefined);
    mocks.configSetObject.mockResolvedValue(undefined);
    mocks.configSetString.mockResolvedValue(undefined);
    mocks.getAvatarHistory.mockResolvedValue([]);
    mocks.getUserProfile.mockResolvedValue({});
});

afterEach(() => {
    cleanup();
    resetOwnerScopeStores();
    useRuntimeStore.getState().resetRuntimeState();
    useSessionStore.getState().resetSessionState();
    useFavoriteStore.getState().resetFavorites();
});

describe.each(PAGES)('收藏页门控 · $label', ({ kind, Page }) => {
    it('聚合态整页锁定：主体不挂载，收藏查询命令零调用', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderPage(Page);
        await waitFor(() =>
            expect(
                document.querySelector('[data-account-bound-page-gate]')
            ).not.toBeNull()
        );

        expect(
            screen.getByText('accounts.aggregate.actions_locked')
        ).not.toBeNull();
        expect(
            document.querySelectorAll('[data-account-bound-page-account]')
        ).toHaveLength(2);
        expect(screen.queryByTestId('favorites-toolbar')).toBeNull();
        expect(screen.queryByTestId('favorites-content')).toBeNull();
        expect(screen.queryByTestId('favorites-group-rail')).toBeNull();
        expect(commandMock('appFavoriteList')).not.toHaveBeenCalled();
        expect(commandMock('appFavoriteLocalSnapshot')).not.toHaveBeenCalled();
        expect(
            commandMock('appFavoriteLocalCustomOrder')
        ).not.toHaveBeenCalled();
    });

    it('聚焦态：主体渲染，查询命令带 [focusedUserId]', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderPage(Page);

        await waitFor(() =>
            expect(
                commandMock('appFavoriteLocalCustomOrder')
            ).toHaveBeenCalledWith(kind, ['usr_other'])
        );
        expectBodyMounted(kind);
        if (kind === 'world') {
            expect(
                commandMock('appFavoriteLocalSnapshot')
            ).toHaveBeenCalledWith('world', ['usr_other']);
        }
    });

    it('单账号：主体渲染且不追加范围（零回归）', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        renderPage(Page);

        await waitFor(() =>
            expect(
                commandMock('appFavoriteLocalCustomOrder')
            ).toHaveBeenCalledWith(kind, null)
        );
        expectBodyMounted(kind);
        if (kind === 'world') {
            expect(
                commandMock('appFavoriteLocalSnapshot')
            ).toHaveBeenCalledWith('world', null);
        }
    });

    it('聚焦非活跃账号：baseline 按聚焦账号取数并带 acting 身份', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        commandMock('appSocialFavoritesBaselineGet').mockResolvedValue({
            count: 0,
            snapshot: { currentUserId: 'usr_other', detail: 'loaded' },
            stale: false,
            userId: 'usr_other'
        });

        renderPage(Page);

        await waitFor(() =>
            expect(
                commandMock('appSocialFavoritesBaselineGet')
            ).toHaveBeenCalled()
        );
        const [input, actingUserId] = commandMock(
            'appSocialFavoritesBaselineGet'
        ).mock.calls[0];
        expect(input.userId).toBe('usr_other');
        expect(actingUserId).toBe('usr_other');
        // 目标账号自己的快照：聚焦副号时不能拿活跃账号的快照顶替。
        expect(input.currentUserSnapshot).toMatchObject({ id: 'usr_other' });
        if (kind === 'avatar') {
            await waitFor(() =>
                expect(mocks.getAvatarHistory).toHaveBeenCalledWith('usr_other')
            );
        }
    });

    it('切换聚焦账号：清空上一个账号的收藏并按新账号重拉', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1',
            currentUserSnapshot: { id: 'usr_self', displayName: 'Self' }
        });
        useSessionStore.getState().setSessionState({
            isLoggedIn: true,
            sessionPhase: 'ready'
        });
        commandMock('appSocialFavoritesBaselineGet').mockImplementation(
            async (input: { userId?: string }) => ({
                count: 1,
                snapshot: {
                    currentUserId: input.userId,
                    detail: `loaded ${input.userId}`,
                    favoriteFriendIds: [`friend_of_${input.userId}`]
                },
                stale: false,
                userId: input.userId
            })
        );
        focusOwnerScopeAccount('usr_self');

        renderPage(Page);
        await waitFor(() =>
            expect(useFavoriteStore.getState().currentUserId).toBe('usr_self')
        );
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([
            'friend_of_usr_self'
        ]);

        focusOwnerScopeAccount('usr_other');

        await waitFor(() =>
            expect(useFavoriteStore.getState().currentUserId).toBe('usr_other')
        );
        // 上一个账号的收藏不得残留，新账号的收藏整体换上来。
        expect(useFavoriteStore.getState().favoriteFriendIds).toEqual([
            'friend_of_usr_other'
        ]);
        expect(
            commandMock('appSocialFavoritesBaselineGet')
        ).toHaveBeenCalledTimes(2);
    });
});
