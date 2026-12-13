// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileMyAvatarsStore } from '../state/mobileMyAvatarsStore';
import {
    deleteMobileMyAvatar,
    loadMobileMyAvatarMemo,
    loadMobileMyAvatars,
    refreshMobileMyAvatars,
    resetMobileMyAvatars,
    saveMobileMyAvatarMemo,
    saveMobileMyAvatarTags,
    selectMobileMyAvatarFallback,
    setMobileMyAvatarReleaseStatus,
    showMoreMobileMyAvatars,
    wearMobileMyAvatar
} from './mobileMyAvatarsController';

/**
 * 我的模型控制器：命令口径（单账号不传 acting / 聚焦副号显式带 acting）、
 * 加载 / 空 / 失败保留行 / 宿主不可用 / 聚合态不发命令 / 迟到结果丢弃，
 * 以及穿戴、备用模型、公开状态、删除、本地标签、本地备注六条写路径。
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

function okResponse(json: unknown) {
    return { status: 200, data: JSON.stringify(json) };
}

function selectionOutcome(
    applied: boolean,
    json: unknown = { id: 'usr_self' }
) {
    return { applied, response: okResponse(json) };
}

function seedRows() {
    useMobileMyAvatarsStore.getState().setRows([
        {
            id: 'avtr_a',
            name: 'Alpha',
            description: '',
            authorId: 'usr_self',
            authorName: 'Self',
            releaseStatus: 'private',
            thumbnailImageUrl: '',
            imageUrl: '',
            version: 1,
            updatedAt: '2026-12-01T00:00:00.000Z',
            createdAt: '2026-01-01T00:00:00.000Z',
            unityPackages: [],
            tags: [{ tag: 'daily', color: null }],
            timeSpent: 0
        }
    ]);
}

describe('mobileMyAvatarsController', () => {
    beforeEach(() => {
        for (const mock of Object.values(mocks)) {
            mock.mockReset();
        }
        window.__TAURI_INTERNALS__ = {};
        resetMobileMyAvatars();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserSnapshot: {
                    ...state.auth.currentUserSnapshot,
                    id: 'usr_self',
                    currentAvatar: 'avtr_current',
                    $previousAvatarSwapTime: 1000
                }
            }
        }));
        // 默认单账号（只有当前会话账号）。
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('单账号：按当前会话取数，不传 actingUserId，带当前模型与换模时间', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([
            { id: 'avtr_a', name: 'Alpha', $tags: [], $timeSpent: 5 }
        ]);

        await loadMobileMyAvatars();

        expect(mocks.appMyAvatarsGet).toHaveBeenCalledWith({
            currentAvatarId: 'avtr_current',
            previousAvatarSwapTime: 1000
        });
        const state = useMobileMyAvatarsStore.getState();
        expect(state.status).toBe('ready');
        expect(state.rows.map((row) => row.id)).toEqual(['avtr_a']);
        expect(state.rows[0]?.timeSpent).toBe(5);
        expect(state.ownerUserId).toBe('usr_self');
        expect(state.actingUserId).toBeNull();
    });

    it('聚焦副号：带 actingUserId，且不把主会话的当前模型 / 换模时间喂给副号', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appMyAvatarsGet.mockResolvedValue([]);

        await loadMobileMyAvatars();

        expect(mocks.appMyAvatarsGet).toHaveBeenCalledWith({
            currentAvatarId: '',
            previousAvatarSwapTime: 0,
            actingUserId: 'usr_other'
        });
        expect(useMobileMyAvatarsStore.getState().ownerUserId).toBe(
            'usr_other'
        );
        expect(useMobileMyAvatarsStore.getState().actingUserId).toBe(
            'usr_other'
        );
    });

    it('聚合态：不发命令（整页锁定，绝不回退到当前会话账号）', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileMyAvatars();

        expect(mocks.appMyAvatarsGet).not.toHaveBeenCalled();
        expect(useMobileMyAvatarsStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileMyAvatars();

        expect(mocks.appMyAvatarsGet).not.toHaveBeenCalled();
        expect(useMobileMyAvatarsStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('命令失败：error 态 + 一行原始文案，保留已加载的行', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([{ id: 'avtr_a' }]);
        await loadMobileMyAvatars();

        mocks.appMyAvatarsGet.mockRejectedValue(new Error('boom'));
        await loadMobileMyAvatars();

        const state = useMobileMyAvatarsStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.rows).toHaveLength(1);
    });

    it('迟到的旧结果被丢弃', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        mocks.appMyAvatarsGet
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce([{ id: 'avtr_b' }]);

        const first = loadMobileMyAvatars();
        const second = loadMobileMyAvatars();
        await second;
        resolveFirst([{ id: 'avtr_a' }]);
        await first;

        expect(
            useMobileMyAvatarsStore.getState().rows.map((row) => row.id)
        ).toEqual(['avtr_b']);
    });

    it('刷新：转圈标记 + 重取一次；分页按步长累加', async () => {
        mocks.appMyAvatarsGet.mockResolvedValue([]);
        const refreshing = refreshMobileMyAvatars();
        expect(useMobileMyAvatarsStore.getState().refreshing).toBe(true);
        await refreshing;
        expect(useMobileMyAvatarsStore.getState().refreshing).toBe(false);
        expect(mocks.appMyAvatarsGet).toHaveBeenCalledTimes(1);

        showMoreMobileMyAvatars();
        expect(useMobileMyAvatarsStore.getState().visibleCount).toBe(120);
    });

    it('穿戴：带 actingUserId，校验返回的当前用户，成功给一行提示', async () => {
        seedRows();
        mocks.appVrchatAvatarSelect.mockResolvedValue(selectionOutcome(true));

        const result = await wearMobileMyAvatar('avtr_a');

        expect(mocks.appVrchatAvatarSelect).toHaveBeenCalledWith({
            avatarId: 'avtr_a'
        });
        expect(result.ok).toBe(true);
        const state = useMobileMyAvatarsStore.getState();
        expect(state.notice).toEqual({
            tone: 'success',
            kind: 'selected',
            value: 'Alpha',
            detail: ''
        });
        expect(state.pendingAvatarId).toBe('');
    });

    it('穿戴：聚焦副号时带 actingUserId', async () => {
        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        mocks.appVrchatAvatarSelect.mockResolvedValue(selectionOutcome(true));

        await wearMobileMyAvatar('avtr_a');

        expect(mocks.appVrchatAvatarSelect).toHaveBeenCalledWith({
            avatarId: 'avtr_a',
            actingUserId: 'usr_other'
        });
    });

    it('穿戴：未生效（applied = false）按 stale 处理，不给提示', async () => {
        seedRows();
        mocks.appVrchatAvatarSelect.mockResolvedValue(selectionOutcome(false));

        const result = await wearMobileMyAvatar('avtr_a');

        expect(result).toEqual({ ok: false, reason: 'stale', detail: '' });
        expect(useMobileMyAvatarsStore.getState().notice).toBeNull();
    });

    it('穿戴：返回的不是当前用户对象 → 失败 + 失败提示', async () => {
        seedRows();
        mocks.appVrchatAvatarSelect.mockResolvedValue(
            selectionOutcome(true, { nope: true })
        );

        const result = await wearMobileMyAvatar('avtr_a');

        expect(result.ok).toBe(false);
        expect(useMobileMyAvatarsStore.getState().notice?.tone).toBe('error');
    });

    it('穿戴：聚合态拒绝，不发命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        const result = await wearMobileMyAvatar('avtr_a');

        expect(result).toEqual({ ok: false, reason: 'locked', detail: '' });
        expect(mocks.appVrchatAvatarSelect).not.toHaveBeenCalled();
    });

    it('备用模型：同一套身份口径', async () => {
        seedRows();
        mocks.appVrchatAvatarSelectFallback.mockResolvedValue(
            selectionOutcome(true)
        );

        const result = await selectMobileMyAvatarFallback('avtr_a');

        expect(mocks.appVrchatAvatarSelectFallback).toHaveBeenCalledWith({
            avatarId: 'avtr_a'
        });
        expect(result.ok).toBe(true);
        expect(useMobileMyAvatarsStore.getState().notice?.kind).toBe(
            'fallbackSelected'
        );
    });

    it('公开状态：保存 releaseStatus 并就地更新行', async () => {
        seedRows();
        mocks.appVrchatAvatarSave.mockResolvedValue(
            okResponse({ id: 'avtr_a' })
        );

        const result = await setMobileMyAvatarReleaseStatus('avtr_a', 'public');

        expect(mocks.appVrchatAvatarSave).toHaveBeenCalledWith({
            avatarId: 'avtr_a',
            params: { id: 'avtr_a', releaseStatus: 'public' }
        });
        expect(result.ok).toBe(true);
        const state = useMobileMyAvatarsStore.getState();
        expect(state.rows[0]?.releaseStatus).toBe('public');
        // 行上的本地标签不被保存回来的模型覆盖。
        expect(state.rows[0]?.tags).toEqual([{ tag: 'daily', color: null }]);
        expect(state.notice?.kind).toBe('madePublic');
    });

    it('删除：删除 + 刷新当前用户快照 + 移除行', async () => {
        seedRows();
        mocks.appVrchatAvatarDelete.mockResolvedValue(okResponse({}));
        mocks.appCurrentUserRefresh.mockResolvedValue({});

        const result = await deleteMobileMyAvatar('avtr_a');

        expect(mocks.appVrchatAvatarDelete).toHaveBeenCalledWith({
            avatarId: 'avtr_a'
        });
        expect(mocks.appCurrentUserRefresh).toHaveBeenCalled();
        expect(result.ok).toBe(true);
        const state = useMobileMyAvatarsStore.getState();
        expect(state.rows).toHaveLength(0);
        expect(state.notice?.kind).toBe('deleted');
    });

    it('删除：当前用户快照刷新失败仍算删除成功，换一条提示', async () => {
        seedRows();
        mocks.appVrchatAvatarDelete.mockResolvedValue(okResponse({}));
        mocks.appCurrentUserRefresh.mockRejectedValue(new Error('nope'));

        const result = await deleteMobileMyAvatar('avtr_a');

        expect(result.ok).toBe(true);
        expect(useMobileMyAvatarsStore.getState().notice?.kind).toBe(
            'deletedRefreshFailed'
        );
    });

    it('本地标签：前后一致时不发命令', async () => {
        seedRows();

        const result = await saveMobileMyAvatarTags('avtr_a', [
            { tag: 'daily', color: null }
        ]);

        expect(mocks.appAvatarTagsPatch).not.toHaveBeenCalled();
        expect(result.ok).toBe(true);
        expect(useMobileMyAvatarsStore.getState().savingTagsAvatarId).toBe('');
    });

    it('本地标签：变化时发 patch 并就地更新行', async () => {
        seedRows();
        mocks.appAvatarTagsPatch.mockResolvedValue(null);

        const result = await saveMobileMyAvatarTags('avtr_a', [
            { tag: ' daily ', color: 'blue' },
            { tag: 'quest', color: null },
            { tag: '' }
        ]);

        expect(mocks.appAvatarTagsPatch).toHaveBeenCalledWith('avtr_a', {
            previousEntries: [{ tag: 'daily', color: null }],
            nextEntries: [
                { tag: 'daily', color: 'blue' },
                { tag: 'quest', color: null }
            ]
        });
        expect(result.ok).toBe(true);
        const state = useMobileMyAvatarsStore.getState();
        expect(state.rows[0]?.tags).toEqual([
            { tag: 'daily', color: 'blue' },
            { tag: 'quest', color: null }
        ]);
        expect(state.notice?.kind).toBe('tagsUpdated');
    });

    it('本地标签：命令失败给失败提示，行保持原样', async () => {
        seedRows();
        mocks.appAvatarTagsPatch.mockRejectedValue(new Error('nope'));

        const result = await saveMobileMyAvatarTags('avtr_a', [
            { tag: 'new', color: null }
        ]);

        expect(result.ok).toBe(false);
        const state = useMobileMyAvatarsStore.getState();
        expect(state.rows[0]?.tags).toEqual([{ tag: 'daily', color: null }]);
        expect(state.notice?.tone).toBe('error');
        expect(state.savingTagsAvatarId).toBe('');
    });

    it('本地备注：读 / 写', async () => {
        mocks.appMemoGetAvatar.mockResolvedValue({
            avatarId: 'avtr_a',
            editedAt: '2026-12-01T00:00:00.000Z',
            memo: 'hello'
        });
        mocks.appMemoSaveAvatar.mockResolvedValue({
            entityId: 'avtr_a',
            editedAt: '2026-12-02T00:00:00.000Z',
            memo: 'world'
        });

        expect(await loadMobileMyAvatarMemo('avtr_a')).toEqual({
            ok: true,
            memo: 'hello',
            editedAt: '2026-12-01T00:00:00.000Z'
        });
        expect(await saveMobileMyAvatarMemo('avtr_a', 'world')).toEqual({
            ok: true,
            memo: 'world',
            editedAt: '2026-12-02T00:00:00.000Z'
        });
        expect(mocks.appMemoSaveAvatar).toHaveBeenCalledWith('avtr_a', 'world');
    });

    it('本地备注：宿主不可用时拒绝，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        expect(await loadMobileMyAvatarMemo('avtr_a')).toEqual({
            ok: false,
            reason: 'host-unavailable',
            detail: ''
        });
        expect(mocks.appMemoGetAvatar).not.toHaveBeenCalled();
    });
});
