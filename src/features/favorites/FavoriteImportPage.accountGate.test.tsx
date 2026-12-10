// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 收藏导入页（`/favorites/import/:kind`）的「仅聚焦模式可用」门控测试。
 *
 * 导入是把收藏写进某个账号的写流程：
 * - 聚合态：整页锁定，主体不挂载 —— 导入会话不会被打开（store.open 保持 false），
 *   导入 / 收藏查询命令一次都不发；
 * - 聚焦态：主体渲染、导入会话打开、范围链带 `[focusedUserId]`，
 *   且「导入」按钮确实能发出 appFavoriteImportStart（写流程可达）；
 * - 单账号：零变化，主体渲染，范围为 `null`（旧的单活跃账号路径）。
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
    bootstrapFavorites: vi.fn(),
    openAvatarDialog: vi.fn(),
    openUserDialog: vi.fn(),
    openWorldDialog: vi.fn(),
    toastAdd: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: bindingsMocks.commands
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

vi.mock('@/services/toastService', () => ({
    appToastManagers: {},
    toast: { add: mocks.toastAdd, close: vi.fn() }
}));

vi.mock('@/services/dialogService', () => ({
    openAvatarDialog: mocks.openAvatarDialog,
    openUserDialog: mocks.openUserDialog,
    openWorldDialog: mocks.openWorldDialog
}));

vi.mock('@/services/favoriteBootstrapService', () => ({
    bootstrapFavorites: mocks.bootstrapFavorites
}));

import { importFavoriteImportRows } from '@/services/favoriteImportService';
import { useFavoriteImportStore } from '@/state/favoriteImportStore';
import { useFavoriteStore } from '@/state/favoriteStore';
import { useRuntimeStore } from '@/state/runtimeStore';
import {
    focusOwnerScopeAccount,
    resetOwnerScopeStores,
    seedOwnerScopeAccounts
} from '@/test/ownerScopeFixtures';

import { FavoriteImportPage } from './FavoriteImportPage';

type ImportKind = 'world' | 'avatar' | 'friend';

const KINDS: ImportKind[] = ['world', 'avatar', 'friend'];

const REMOTE_GROUPS_KEY = {
    avatar: 'favoriteAvatarGroups',
    friend: 'favoriteFriendGroups',
    world: 'favoriteWorldGroups'
} as const;

function commandMock(name: string) {
    return bindingsMocks.commands[name];
}

/** 终态导入状态：让 runFavoriteImport / 取消链路都能正常收尾。 */
function terminalImportStatus(kind: ImportKind, operation: string) {
    return {
        authScopeGeneration: 0,
        items: [],
        kind,
        lastError: null,
        operation,
        processed: 1,
        runId: '',
        status: 'idle',
        succeeded: 0,
        total: 1
    };
}

function renderImportPage(kind: ImportKind) {
    return render(
        <MemoryRouter initialEntries={[`/favorites/import/${kind}`]}>
            <Routes>
                <Route
                    path="/favorites/import/:kind"
                    element={<FavoriteImportPage />}
                />
                <Route
                    path="*"
                    element={<div data-testid="route-fallback" />}
                />
            </Routes>
        </MemoryRouter>
    );
}

function expectBodyMounted() {
    expect(document.querySelector('[data-account-bound-page-gate]')).toBeNull();
    expect(document.querySelector('.favorite-import-page')).not.toBeNull();
}

/** 聚焦 / 单账号下把表格填上可导入的行 + 选中的远端分组，点「导入」。 */
async function clickImport(kind: ImportKind) {
    act(() => {
        useFavoriteImportStore.setState({
            remoteGroupName: 'group',
            rows: [{ id: `${kind}_1` }]
        });
        useFavoriteStore.setState({
            [REMOTE_GROUPS_KEY[kind]]: [
                {
                    capacity: 100,
                    count: 0,
                    displayName: 'Group',
                    name: 'group',
                    type: kind
                }
            ]
        });
    });
    const button = screen.getByRole('button', { name: 'view.favorite.import' });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    act(() => {
        button.click();
    });
    await waitFor(() =>
        expect(commandMock('appFavoriteImportStart')).toHaveBeenCalled()
    );
}

beforeEach(() => {
    resetOwnerScopeStores();
    commandMock('appFavoriteImportStart');
    commandMock('appFavoriteImportCancel');
    commandMock('appFavoriteImportStatus');
    commandMock('appFavoriteLocalSnapshot');
    commandMock('appFavoriteList');
    for (const command of bindingsMocks.commandMocks.values()) {
        command.mockReset();
        command.mockResolvedValue(undefined);
    }
    commandMock('appFavoriteList').mockResolvedValue([]);
    commandMock('appFavoriteLocalSnapshot').mockResolvedValue({
        favorites: [],
        groups: []
    });
    commandMock('appFavoriteImportStart').mockImplementation(
        async ({ kind, operation }: { kind: ImportKind; operation: string }) =>
            terminalImportStatus(kind, operation)
    );
    // 卸载时 closeFavoriteImportDialog 会发一次取消，返回终态避免噪声告警。
    commandMock('appFavoriteImportCancel').mockResolvedValue(
        terminalImportStatus('world', 'import')
    );
    commandMock('appFavoriteImportDismiss').mockResolvedValue(undefined);
    mocks.bootstrapFavorites.mockResolvedValue(undefined);
    // 导入会话与收藏分组都要回到干净状态，避免用例之间互相污染。
    useFavoriteImportStore.getState().closeDialog();
    useFavoriteStore.setState({
        favoriteAvatarGroups: [],
        favoriteFriendGroups: [],
        favoriteWorldGroups: []
    });
});

afterEach(() => {
    cleanup();
    resetOwnerScopeStores();
    useRuntimeStore.getState().resetRuntimeState();
});

describe.each(KINDS)('收藏导入页门控 · %s', (kind) => {
    it('聚合态整页锁定：主体不挂载、导入会话不打开、命令零调用', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);

        renderImportPage(kind);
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
        expect(document.querySelector('.favorite-import-page')).toBeNull();
        expect(useFavoriteImportStore.getState().open).toBe(false);
        expect(commandMock('appFavoriteImportStart')).not.toHaveBeenCalled();
        expect(commandMock('appFavoriteImportCancel')).not.toHaveBeenCalled();
        expect(commandMock('appFavoriteImportStatus')).not.toHaveBeenCalled();
        expect(commandMock('appFavoriteLocalSnapshot')).not.toHaveBeenCalled();
        expect(commandMock('appFavoriteList')).not.toHaveBeenCalled();
    });

    it('聚焦态：主体渲染、导入会话打开、范围带 [focusedUserId]', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');

        renderImportPage(kind);

        await waitFor(() =>
            expect(useFavoriteImportStore.getState().open).toBe(true)
        );
        expect(useFavoriteImportStore.getState().type).toBe(kind);
        expectBodyMounted();
        if (kind === 'world') {
            expect(
                commandMock('appFavoriteLocalSnapshot')
            ).toHaveBeenCalledWith('world', ['usr_other']);
        }
    });

    it('聚焦会话账号自己：写流程可达', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_self');
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        });

        renderImportPage(kind);

        await waitFor(() =>
            expect(useFavoriteImportStore.getState().open).toBe(true)
        );

        await clickImport(kind);

        expect(commandMock('appFavoriteImportStart')).toHaveBeenCalledWith(
            {
                ids: [`${kind}_1`],
                kind,
                operation: 'import',
                target: {
                    favoriteType: kind,
                    group: 'group',
                    location: 'remote'
                }
            },
            null
        );
    });

    it('单账号：主体渲染、导入会话打开、不追加范围（零回归）', async () => {
        seedOwnerScopeAccounts(['usr_self']);

        renderImportPage(kind);

        await waitFor(() =>
            expect(useFavoriteImportStore.getState().open).toBe(true)
        );
        expectBodyMounted();
        if (kind === 'world') {
            expect(
                commandMock('appFavoriteLocalSnapshot')
            ).toHaveBeenCalledWith('world', null);
        }

        await clickImport(kind);

        expect(commandMock('appFavoriteImportStart')).toHaveBeenCalled();
    });

    it('聚焦非活跃账号：写流程可达且带 acting 尾参', async () => {
        seedOwnerScopeAccounts(['usr_self', 'usr_other']);
        focusOwnerScopeAccount('usr_other');
        useRuntimeStore.getState().setAuthBootstrap({
            currentUserId: 'usr_self',
            currentUserEndpoint: 'https://api.vrchat.cloud/api/1'
        });

        renderImportPage(kind);
        await waitFor(() =>
            expect(useFavoriteImportStore.getState().open).toBe(true)
        );

        const idPrefix =
            kind === 'world' ? 'wrld' : kind === 'avatar' ? 'avtr' : 'usr';
        act(() => {
            useFavoriteImportStore.setState({
                input: `${idPrefix}_00000000-0000-0000-0000-000000000001`,
                remoteGroupName: 'group',
                rows: [{ id: `${kind}_1` }]
            });
            useFavoriteStore.setState({
                [REMOTE_GROUPS_KEY[kind]]: [
                    {
                        capacity: 100,
                        count: 0,
                        displayName: 'Group',
                        name: 'group',
                        type: kind
                    }
                ]
            });
        });

        // 后端 appFavoriteImportStart 已接 acting：聚焦副号时照常可用，绝不再静默写到会话账号。
        for (const name of [
            'dialog.favorite_import.label.process_list',
            'view.favorite.import'
        ]) {
            expect(
                (screen.getByRole('button', { name }) as HTMLButtonElement)
                    .disabled
            ).toBe(false);
        }
        expect(
            document.querySelector('[data-acting-unsupported-write-hint]')
        ).toBeNull();

        await clickImport(kind);

        expect(commandMock('appFavoriteImportStart')).toHaveBeenCalledWith(
            {
                ids: [`${kind}_1`],
                kind,
                operation: 'import',
                target: {
                    favoriteType: kind,
                    group: 'group',
                    location: 'remote'
                }
            },
            'usr_other'
        );

        // 绕过 UI 直接调服务层也必须以聚焦账号身份执行（不再被拦下）。
        await act(async () => {
            await importFavoriteImportRows();
        });

        expect(commandMock('appFavoriteImportStart')).toHaveBeenLastCalledWith(
            expect.objectContaining({ kind, operation: 'import' }),
            'usr_other'
        );
        expect(useFavoriteImportStore.getState().errors).not.toContain(
            'accounts.focused.acting_write_locked'
        );
    });
});
