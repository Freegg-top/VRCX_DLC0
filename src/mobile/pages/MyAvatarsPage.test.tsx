// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import { resetMobileMyAvatars } from '../runtime/mobileMyAvatarsController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { MyAvatarsPage } from './MyAvatarsPage';

/**
 * 我的模型页：列表渲染（缩略图 / 标签 / 当前穿戴标记）、搜索、动作面板
 * （穿戴 / 删除二次确认 / 本地标签抽屉）、失败与空态、宿主不可用。
 */
const mocks = vi.hoisted(() => ({
    appMyAvatarsGet: vi.fn(),
    appVrchatAvatarSelect: vi.fn(),
    appVrchatAvatarSelectFallback: vi.fn(),
    appVrchatAvatarSave: vi.fn(),
    appVrchatAvatarDelete: vi.fn(),
    appCurrentUserRefresh: vi.fn(),
    appAvatarTagsPatch: vi.fn(),
    appMemoGetAvatar: vi.fn(),
    appMemoSaveAvatar: vi.fn()
}));

vi.mock('../bindings', () => ({
    commands: {
        appMyAvatarsGet: (...args: unknown[]) => mocks.appMyAvatarsGet(...args),
        appVrchatAvatarSelect: (...args: unknown[]) =>
            mocks.appVrchatAvatarSelect(...args),
        appVrchatAvatarSelectFallback: (...args: unknown[]) =>
            mocks.appVrchatAvatarSelectFallback(...args),
        appVrchatAvatarSave: (...args: unknown[]) =>
            mocks.appVrchatAvatarSave(...args),
        appVrchatAvatarDelete: (...args: unknown[]) =>
            mocks.appVrchatAvatarDelete(...args),
        appCurrentUserRefresh: (...args: unknown[]) =>
            mocks.appCurrentUserRefresh(...args),
        appAvatarTagsPatch: (...args: unknown[]) =>
            mocks.appAvatarTagsPatch(...args),
        appMemoGetAvatar: (...args: unknown[]) =>
            mocks.appMemoGetAvatar(...args),
        appMemoSaveAvatar: (...args: unknown[]) =>
            mocks.appMemoSaveAvatar(...args)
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

function avatar(overrides: Record<string, unknown> = {}) {
    return {
        id: 'avtr_a',
        name: 'Alpha',
        description: '',
        releaseStatus: 'private',
        thumbnailImageUrl: '',
        imageUrl: '',
        version: 1,
        updated_at: '2026-12-01T00:00:00.000Z',
        created_at: '2026-01-01T00:00:00.000Z',
        unityPackages: [{ platform: 'android' }],
        $tags: [{ tag: 'daily', color: null }],
        $timeSpent: 0,
        ...overrides
    };
}

describe('MyAvatarsPage', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        mocks.appMemoGetAvatar.mockResolvedValue(null);
        mocks.appMemoSaveAvatar.mockResolvedValue({
            entityId: 'avtr_a',
            editedAt: '',
            memo: ''
        });
        mocks.appCurrentUserRefresh.mockResolvedValue({});
        window.__TAURI_INTERNALS__ = {};
        resetMobileMyAvatars();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: {
                    ...state.auth.currentUserSnapshot,
                    id: 'usr_self',
                    currentAvatar: 'avtr_a'
                }
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    afterEach(() => {
        cleanup();
    });

    it('加载并渲染模型行，当前穿戴的模型带标记', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([
            avatar(),
            avatar({ id: 'avtr_b', name: 'Beta', $tags: [] })
        ]);

        render(<MyAvatarsPage />);

        expect(await screen.findByText('Alpha')).toBeTruthy();
        expect(screen.getByText('Beta')).toBeTruthy();
        expect(screen.getByText('daily')).toBeTruthy();
        expect(screen.getByText('avatars.current_badge')).toBeTruthy();
        expect(mocks.appMyAvatarsGet).toHaveBeenCalledWith({
            currentAvatarId: 'avtr_a',
            previousAvatarSwapTime: 0
        });
    });

    it('搜索只保留匹配的模型，并给「清除筛选」入口', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([
            avatar(),
            avatar({ id: 'avtr_b', name: 'Beta' })
        ]);

        render(<MyAvatarsPage />);
        await screen.findByText('Alpha');

        fireEvent.change(screen.getByLabelText('avatars.search_placeholder'), {
            target: { value: 'bet' }
        });

        await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
        expect(screen.getByText('Beta')).toBeTruthy();

        fireEvent.change(screen.getByLabelText('avatars.search_placeholder'), {
            target: { value: 'nothing' }
        });
        expect(await screen.findByText('avatars.no_match_title')).toBeTruthy();
    });

    it('行点击打开动作面板，穿戴走命令并给一行提示', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([
            avatar({ id: 'avtr_b', name: 'Beta' })
        ]);
        mocks.appVrchatAvatarSelect.mockResolvedValue({
            applied: true,
            response: { status: 200, data: JSON.stringify({ id: 'usr_self' }) }
        });

        render(<MyAvatarsPage />);
        fireEvent.click(await screen.findByText('Beta'));
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.action_wear' })
        );

        await waitFor(() =>
            expect(mocks.appVrchatAvatarSelect).toHaveBeenCalledWith({
                avatarId: 'avtr_b'
            })
        );
        expect(await screen.findByText('avatars.notice_selected')).toBeTruthy();
    });

    it('删除需要二次确认，确认后才发命令', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([avatar()]);
        mocks.appVrchatAvatarDelete.mockResolvedValue({
            status: 200,
            data: '{}'
        });

        render(<MyAvatarsPage />);
        fireEvent.click(await screen.findByText('Alpha'));
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.action_delete' })
        );

        expect(screen.getByText('avatars.confirm_delete_title')).toBeTruthy();
        expect(mocks.appVrchatAvatarDelete).not.toHaveBeenCalled();

        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.action_delete' })
        );

        await waitFor(() =>
            expect(mocks.appVrchatAvatarDelete).toHaveBeenCalledWith({
                avatarId: 'avtr_a'
            })
        );
        await waitFor(() => expect(screen.queryByText('Alpha')).toBeNull());
        expect(screen.getByText('avatars.notice_deleted')).toBeTruthy();
    });

    it('本地标签抽屉：保存后发 patch 并关闭', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([avatar()]);
        mocks.appAvatarTagsPatch.mockResolvedValue(null);

        render(<MyAvatarsPage />);
        fireEvent.click(await screen.findByText('Alpha'));
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.action_manage_tags' })
        );

        const input = screen.getByPlaceholderText(
            'avatars.tags_name_placeholder'
        );
        fireEvent.change(input, { target: { value: 'quest' } });
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.tags_add' })
        );
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.action_save' })
        );

        await waitFor(() =>
            expect(mocks.appAvatarTagsPatch).toHaveBeenCalledWith('avtr_a', {
                previousEntries: [{ tag: 'daily', color: null }],
                nextEntries: [
                    { tag: 'daily', color: null },
                    { tag: 'quest', color: null }
                ]
            })
        );
        expect(
            await screen.findByText('avatars.notice_tags_updated')
        ).toBeTruthy();
    });

    it('失败：保留已加载的行并在页面上方给一行失败提示', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([avatar()]);
        render(<MyAvatarsPage />);
        await screen.findByText('Alpha');

        mocks.appMyAvatarsGet.mockRejectedValue(new Error('boom'));
        fireEvent.click(
            screen.getByRole('button', { name: 'avatars.refresh' })
        );

        expect(await screen.findByText('avatars.load_failed')).toBeTruthy();
        expect(screen.getByText('Alpha')).toBeTruthy();
    });

    it('空结果落到空态', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([]);

        render(<MyAvatarsPage />);

        expect(await screen.findByText('avatars.empty_title')).toBeTruthy();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        render(<MyAvatarsPage />);

        expect(
            await screen.findByText('avatars.host_unavailable')
        ).toBeTruthy();
        expect(mocks.appMyAvatarsGet).not.toHaveBeenCalled();
    });
});
