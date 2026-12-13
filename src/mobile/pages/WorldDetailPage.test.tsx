// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter, Route, Routes, useSearchParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldProfileRecord } from '@/domain/entities/world';
import { useRuntimeStore } from '@/state/runtimeStore';

import { resetMobileWorldDetail } from '../runtime/mobileWorldDetailController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { WorldDetailPage } from './WorldDetailPage';

/**
 * 世界详情页：资料渲染 / 该世界的房间列表（点行进房间详情）/ 空态 / 首屏失败态 /
 * 刷新失败保留世界 / 宿主不可用 / 聚合态锁定 / 复制兜底（剪贴板不可用时给「长按复制」）。
 */
const mocks = vi.hoisted(() => ({
    getWorldProfile: vi.fn(),
    getInstance: vi.fn(),
    appMemoGetWorld: vi.fn(),
    appMemoSaveWorld: vi.fn(),
    appVrchatInstancesActiveGet: vi.fn(),
    appOpenLinkMobile: vi.fn(),
    favoriteToggleProps: [] as Array<Record<string, unknown>>
}));

vi.mock('@/repositories/worldProfileRepository', () => ({
    default: {
        normalize: (value: unknown) => value,
        getWorldProfile: (...args: unknown[]) => mocks.getWorldProfile(...args)
    }
}));

vi.mock('@/repositories/vrchatInstanceRepository', () => ({
    default: {
        getInstance: (...args: unknown[]) => mocks.getInstance(...args)
    }
}));

vi.mock('../bindings', () => ({
    commands: {
        appMemoGetWorld: (...args: unknown[]) => mocks.appMemoGetWorld(...args),
        appMemoSaveWorld: (...args: unknown[]) =>
            mocks.appMemoSaveWorld(...args),
        appVrchatInstancesActiveGet: (...args: unknown[]) =>
            mocks.appVrchatInstancesActiveGet(...args),
        appOpenLinkMobile: (...args: unknown[]) =>
            mocks.appOpenLinkMobile(...args)
    }
}));

// 收藏入口是收藏代理交付的可复用件：这里只断言「页面把它挂上去了、传了什么 props」，
// 收藏逻辑本身（分组面板 / 乐观更新 / 回滚 / 身份）由那一侧自己的测试负责。
vi.mock('../components/favorites/FavoriteToggleButton', () => ({
    FavoriteToggleButton: (props: Record<string, unknown>) => {
        mocks.favoriteToggleProps.push(props);
        return (
            <button type="button" aria-label="favorite-toggle">
                favorite
            </button>
        );
    }
}));

function scopeAccount(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId,
        username: userId,
        iconUrl: '',
        isCurrent,
        presenceState: 'offline',
        presenceStatusDescription: '',
        presenceLocation: '',
        friendCount: null,
        feedCount: null,
        unreadNotificationCount: null,
        syncStatus: null,
        syncMode: null
    };
}

function hydrateScope(accounts: MobileScopeAccount[], focusedUserId = '') {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((account) => account.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function world(
    overrides: Partial<WorldProfileRecord> = {}
): WorldProfileRecord {
    return {
        id: 'wrld_a',
        name: 'World A',
        description: 'A cozy world',
        authorId: 'usr_author',
        authorName: 'Author',
        capacity: 32,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-02-01T00:00:00.000Z',
        favorites: 12,
        heat: 4,
        imageUrl: '',
        isLabs: false,
        occupants: 7,
        platforms: ['PC'],
        popularity: 5,
        publicationDate: '2026-01-02T00:00:00.000Z',
        recommendedCapacity: 16,
        releaseStatus: 'public',
        tags: ['author_tag_cozy'],
        thumbnailImageUrl: '',
        visits: 200,
        slimInstances: [['12345~region(us)', 3]],
        ...overrides
    };
}

function InstanceProbe() {
    const [params] = useSearchParams();
    return <div>instance page: {params.get('location')}</div>;
}

function renderPage(worldId = 'wrld_a') {
    return render(
        <MemoryRouter initialEntries={[`/worlds/${worldId}`]}>
            <Routes>
                <Route path="/worlds/:worldId" element={<WorldDetailPage />} />
                <Route path="/instance" element={<InstanceProbe />} />
                <Route
                    path="/friend/:userId"
                    element={<div>friend page</div>}
                />
            </Routes>
        </MemoryRouter>
    );
}

function setHost(available: boolean) {
    const target = window as unknown as Record<string, unknown>;
    if (available) {
        target.__TAURI_INTERNALS__ = {};
        return;
    }
    delete target.__TAURI_INTERNALS__;
}

describe('WorldDetailPage', () => {
    beforeEach(() => {
        mocks.getWorldProfile.mockReset().mockResolvedValue(world());
        mocks.getInstance
            .mockReset()
            .mockResolvedValue({ json: { n_users: 3, capacity: 32 } });
        mocks.appMemoGetWorld.mockReset().mockResolvedValue(null);
        mocks.appMemoSaveWorld.mockReset();
        mocks.appVrchatInstancesActiveGet.mockReset().mockResolvedValue([]);
        mocks.appOpenLinkMobile.mockReset().mockResolvedValue(null);
        mocks.favoriteToggleProps.length = 0;
        setHost(true);
        resetMobileWorldDetail();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.example.test'
            },
            gameState: {
                ...state.gameState,
                isGameRunning: false,
                currentLocation: ''
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    afterEach(() => {
        cleanup();
        setHost(false);
    });

    it('渲染世界资料与该世界的房间行', async () => {
        renderPage();

        expect(await screen.findByText('World A')).toBeTruthy();
        expect(screen.getByText('A cozy world')).toBeTruthy();
        expect(screen.getByText('Author')).toBeTruthy();
        // 统计：在线 / 收藏 / 游玩 / 人数上限。
        expect(screen.getByText('7')).toBeTruthy();
        expect(screen.getByText('12')).toBeTruthy();
        expect(screen.getByText('200')).toBeTruthy();
        expect(screen.getByText('16/32')).toBeTruthy();
        // 房间行（世界资料里的 slimInstances）。
        expect(screen.getByText('12345')).toBeTruthy();
        expect(screen.getByText('worlddetail.instances_count')).toBeTruthy();
    });

    it('世界名下方挂收藏入口（kind=world / targetId / entity）', async () => {
        renderPage();

        expect(
            await screen.findByRole('button', { name: 'favorite-toggle' })
        ).toBeTruthy();
        const props = mocks.favoriteToggleProps.at(-1);
        expect(props?.kind).toBe('world');
        expect(props?.targetId).toBe('wrld_a');
        // 传了世界资料，收藏时会顺手写进收藏缓存（名字 / 缩略图）。
        expect((props?.entity as { id?: string } | undefined)?.id).toBe(
            'wrld_a'
        );
        // 身份由组件内部按当前视角账号处理，页面不传账号。
        expect(props?.actingUserId).toBeUndefined();
    });

    it('点房间行跳到房间详情（带 encodeURIComponent 的 location）', async () => {
        renderPage();

        const row = await screen.findByRole('button', {
            name: 'worlddetail.instance_open'
        });
        fireEvent.click(row);

        expect(
            await screen.findByText('instance page: wrld_a:12345~region(us)')
        ).toBeTruthy();
    });

    it('没有房间：落到空态', async () => {
        mocks.getWorldProfile.mockResolvedValue(world({ slimInstances: [] }));

        renderPage();

        expect(
            await screen.findByText('worlddetail.instances_empty')
        ).toBeTruthy();
        expect(
            screen.getByText('worlddetail.instances_empty_hint')
        ).toBeTruthy();
    });

    it('首屏失败：整页失败态（本地化文案 + 可展开原始详情）+ 重试', async () => {
        mocks.getWorldProfile.mockRejectedValue(new Error('boom'));

        renderPage();

        expect(
            await screen.findByText('worlddetail.load_world_failed')
        ).toBeTruthy();
        expect(screen.queryByText('boom')).toBeNull();

        fireEvent.click(
            screen.getByRole('button', {
                name: /worlddetail\.load_world_failed/
            })
        );
        expect(screen.getByText('boom')).toBeTruthy();

        mocks.getWorldProfile.mockResolvedValue(world());
        fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
        expect(await screen.findByText('World A')).toBeTruthy();
    });

    it('世界不存在：给「找不到世界」而不是通用失败态', async () => {
        mocks.getWorldProfile.mockRejectedValue(
            new Error('World wrld_a not found.')
        );

        renderPage();

        expect(
            await screen.findByText('worlddetail.world_not_found')
        ).toBeTruthy();
    });

    it('刷新失败：保留已加载的世界，上方给一行失败提示', async () => {
        renderPage();
        expect(await screen.findByText('World A')).toBeTruthy();

        mocks.getWorldProfile.mockRejectedValue(new Error('refresh boom'));
        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.refresh' })
        );

        expect(
            await screen.findByText('worlddetail.load_world_failed')
        ).toBeTruthy();
        expect(screen.getByText('World A')).toBeTruthy();
    });

    it('备注：编辑后保存', async () => {
        mocks.appMemoGetWorld.mockResolvedValue({
            worldId: 'wrld_a',
            editedAt: '',
            memo: 'old note'
        });
        mocks.appMemoSaveWorld.mockResolvedValue({
            entityId: 'wrld_a',
            editedAt: '',
            memo: 'new note'
        });

        renderPage();
        expect(await screen.findByText('old note')).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.memo_edit' })
        );
        fireEvent.change(screen.getByRole('textbox'), {
            target: { value: 'new note' }
        });
        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.memo_save' })
        );

        await waitFor(() =>
            expect(mocks.appMemoSaveWorld).toHaveBeenCalledWith(
                'wrld_a',
                'new note'
            )
        );
        expect(await screen.findByText('new note')).toBeTruthy();
    });

    it('切到「活跃房间」来源：按当前账号身份取数并渲染该世界的行', async () => {
        mocks.appVrchatInstancesActiveGet.mockResolvedValue([
            {
                location: 'wrld_a:999~region(us)',
                userCount: 4,
                capacity: 20,
                world: { id: 'wrld_a', name: 'World A' }
            },
            {
                location: 'wrld_b:111~region(us)',
                userCount: 9,
                world: { id: 'wrld_b', name: 'World B' }
            }
        ]);

        renderPage();
        await screen.findByText('World A');

        fireEvent.click(
            screen.getByRole('button', {
                name: 'worlddetail.instances_source_active'
            })
        );

        await waitFor(() =>
            expect(mocks.appVrchatInstancesActiveGet).toHaveBeenCalledWith(null)
        );
        expect(await screen.findByText('999')).toBeTruthy();
        // 别的世界不在这一页。
        expect(screen.queryByText('111')).toBeNull();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        setHost(false);

        renderPage();

        expect(
            await screen.findByText('worlddetail.host_unavailable')
        ).toBeTruthy();
        expect(mocks.getWorldProfile).not.toHaveBeenCalled();
    });

    it('聚合态：整页锁定且不发命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        renderPage();

        expect(
            await screen.findByText('worlddetail.aggregate_locked')
        ).toBeTruthy();
        expect(mocks.getWorldProfile).not.toHaveBeenCalled();
    });

    it('复制世界 ID：剪贴板不可用时给「长按复制」兜底', async () => {
        const originalExecCommand = document.execCommand;
        document.execCommand = (() => false) as typeof document.execCommand;

        renderPage();
        await screen.findByText('World A');

        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.copy_world_id' })
        );

        expect(
            await screen.findByText('worlddetail.copy_sheet_title')
        ).toBeTruthy();
        expect(screen.getAllByText('wrld_a').length).toBeGreaterThan(0);

        document.execCommand = originalExecCommand;
    });
});
