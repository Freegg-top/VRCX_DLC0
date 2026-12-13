import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import type { RemoteModerationRow } from '../bindings';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileModerationStore } from '../state/mobileModerationStore';

const syncRefresh = vi.fn();
const syncUpdate = vi.fn();
const localList = vi.fn();
let hostAvailable = true;

vi.mock('../bindings', () => ({
    commands: {
        appModerationSyncRefresh: (...args: unknown[]) => syncRefresh(...args),
        appModerationSyncUpdate: (...args: unknown[]) => syncUpdate(...args),
        appLocalModerationList: (...args: unknown[]) => localList(...args)
    }
}));

vi.mock('./mobileHost', () => ({
    isMobileHostAvailable: () => hostAvailable,
    currentMobileUserId: () =>
        String(useRuntimeStore.getState().auth.currentUserId ?? '').trim(),
    describeMobileCommandError: (error: unknown) =>
        error instanceof Error ? error.message : String(error ?? '')
}));

const {
    loadMobileModeration,
    readMobileModerationScope,
    removeMobileModeration,
    resetMobileModeration
} = await import('./mobileModerationController');

const ENDPOINT = 'https://api.vrchat.cloud/api/1';

function row(
    overrides: Partial<RemoteModerationRow> = {}
): RemoteModerationRow {
    return {
        id: 'mod_1',
        type: 'block',
        sourceUserId: 'usr_self',
        sourceDisplayName: 'Me',
        targetUserId: 'usr_target',
        targetDisplayName: 'Target',
        created: '2026-12-01T00:00:00.000Z',
        ...overrides
    };
}

function refreshResult(rows: RemoteModerationRow[]) {
    return {
        accepted: true,
        userId: 'usr_self',
        remoteCount: rows.length,
        localCount: rows.length,
        rows
    };
}

function account(userId: string, isCurrent: boolean): MobileScopeAccount {
    return {
        userId,
        displayName: userId === 'usr_self' ? 'Me' : 'Other',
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

function seedScope(
    accounts: MobileScopeAccount[],
    focusedUserId: string | null = null
): void {
    useMobileAccountScopeStore.getState().setSnapshot({
        multiAccountEnabled: true,
        accounts,
        order: accounts.map((entry) => entry.userId),
        identitiesById: {},
        rostersByOwner: {}
    });
    useMobileAccountScopeStore.getState().setFocusedUserId(focusedUserId);
}

function signIn(userId = 'usr_self'): void {
    useRuntimeStore.getState().setAuthBootstrap({
        currentUserId: userId,
        currentUserDisplayName: 'Me',
        currentUserEndpoint: ENDPOINT
    });
}

beforeEach(() => {
    syncRefresh.mockReset();
    syncUpdate.mockReset();
    localList.mockReset();
    hostAvailable = true;
    resetMobileModeration();
    useMobileAccountScopeStore.getState().reset();
    signIn();
    // 默认单账号（只有当前会话账号）。
    seedScope([account('usr_self', true)]);
});

describe('loadMobileModeration', () => {
    it('loads the remote list for the session account, newest first', async () => {
        syncRefresh.mockResolvedValue(
            refreshResult([
                row({ id: 'older', created: '2026-12-01T00:00:00.000Z' }),
                row({ id: 'newer', created: '2026-12-05T00:00:00.000Z' })
            ])
        );

        await loadMobileModeration();

        expect(syncRefresh).toHaveBeenCalledWith(
            { userId: 'usr_self', endpoint: ENDPOINT },
            null
        );
        const state = useMobileModerationStore.getState();
        expect(state.status).toBe('ready');
        expect(state.ownerUserId).toBe('usr_self');
        expect(state.rows.map((entry) => entry.id)).toEqual(['newer', 'older']);
        expect(state.staleDetail).toBeNull();
        expect(state.refreshing).toBe(false);
        expect(localList).not.toHaveBeenCalled();
    });

    it('reads as the focused account when it is not the session account', async () => {
        seedScope(
            [account('usr_self', true), account('usr_other', false)],
            'usr_other'
        );
        syncRefresh.mockResolvedValue(
            refreshResult([row({ sourceUserId: 'usr_other' })])
        );

        await loadMobileModeration();

        expect(readMobileModerationScope()).toMatchObject({
            mode: 'focused',
            viewUserId: 'usr_other',
            actingUserId: 'usr_other',
            ownerUserIds: ['usr_other']
        });
        expect(syncRefresh).toHaveBeenCalledWith(
            { userId: 'usr_other', endpoint: ENDPOINT },
            'usr_other'
        );
        expect(useMobileModerationStore.getState().ownerUserId).toBe(
            'usr_other'
        );
    });

    it('falls back to the local snapshot when the remote refresh fails', async () => {
        syncRefresh.mockRejectedValue(new Error('network down'));
        localList.mockResolvedValue([
            {
                userId: 'usr_target',
                updatedAt: '2026-12-02T00:00:00.000Z',
                displayName: 'Target',
                block: true,
                mute: true
            }
        ]);

        await loadMobileModeration();

        expect(localList).toHaveBeenCalledWith('usr_self', null);
        const state = useMobileModerationStore.getState();
        expect(state.status).toBe('ready');
        expect(state.rows.map((entry) => entry.type)).toEqual([
            'block',
            'mute'
        ]);
        // 远端失败原因留进「查看详情」，不直接显示。
        expect(state.staleDetail).toBe('network down');
        expect(state.errorDetail).toBeNull();
    });

    it('passes the focused account scope to the local fallback', async () => {
        seedScope(
            [account('usr_self', true), account('usr_other', false)],
            'usr_other'
        );
        syncRefresh.mockRejectedValue(new Error('network down'));
        localList.mockResolvedValue([
            {
                userId: 'usr_target',
                updatedAt: '2026-12-02T00:00:00.000Z',
                displayName: 'Target',
                block: true,
                mute: false
            }
        ]);

        await loadMobileModeration();

        expect(localList).toHaveBeenCalledWith('usr_other', ['usr_other']);
        expect(useMobileModerationStore.getState().rows[0].sourceUserId).toBe(
            'usr_other'
        );
        expect(
            useMobileModerationStore.getState().rows[0].sourceDisplayName
        ).toBe('Other');
    });

    it('reports the refresh error when the local fallback has no rows', async () => {
        syncRefresh.mockRejectedValue(new Error('VRChat 503'));
        localList.mockResolvedValue([]);

        await loadMobileModeration();

        const state = useMobileModerationStore.getState();
        expect(state.status).toBe('error');
        expect(state.errorDetail).toBe('VRChat 503');
        expect(state.rows).toEqual([]);
    });

    it('reports the local error when both reads fail', async () => {
        syncRefresh.mockRejectedValue(new Error('VRChat 503'));
        localList.mockRejectedValue(new Error('db locked'));

        await loadMobileModeration();

        const state = useMobileModerationStore.getState();
        expect(state.status).toBe('error');
        expect(state.errorDetail).toBe('db locked');
    });

    it('reports a missing host without calling the backend', async () => {
        hostAvailable = false;

        await loadMobileModeration();

        expect(useMobileModerationStore.getState().status).toBe(
            'host-unavailable'
        );
        expect(syncRefresh).not.toHaveBeenCalled();
        expect(localList).not.toHaveBeenCalled();
    });

    it('refuses the merged view and a missing account without guessing', async () => {
        seedScope([account('usr_self', true), account('usr_other', false)]);
        await loadMobileModeration();
        expect(useMobileModerationStore.getState().status).toBe(
            'scope-unavailable'
        );
        expect(useMobileModerationStore.getState().scopeReason).toBe(
            'aggregate'
        );

        resetMobileModeration();
        useMobileAccountScopeStore.getState().reset();
        signIn('');
        await loadMobileModeration();
        expect(useMobileModerationStore.getState().status).toBe(
            'scope-unavailable'
        );
        expect(useMobileModerationStore.getState().scopeReason).toBe(
            'no-account'
        );
        expect(syncRefresh).not.toHaveBeenCalled();
        expect(localList).not.toHaveBeenCalled();
    });

    it('keeps the current rows visible while refreshing the same account', async () => {
        syncRefresh.mockResolvedValueOnce(refreshResult([row()]));
        await loadMobileModeration();

        let resolveRefresh: (value: unknown) => void = () => undefined;
        syncRefresh.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveRefresh = resolve;
                })
        );
        const pending = loadMobileModeration();

        const state = useMobileModerationStore.getState();
        expect(state.status).toBe('ready');
        expect(state.rows).toHaveLength(1);
        expect(state.refreshing).toBe(true);

        resolveRefresh(refreshResult([]));
        await pending;
        expect(useMobileModerationStore.getState().rows).toEqual([]);
    });

    it('drops the previous account rows when the focused account changes', async () => {
        syncRefresh.mockResolvedValueOnce(refreshResult([row()]));
        await loadMobileModeration();

        seedScope(
            [account('usr_self', true), account('usr_other', false)],
            'usr_other'
        );
        syncRefresh.mockImplementationOnce(() => new Promise(() => undefined));
        void loadMobileModeration();

        const state = useMobileModerationStore.getState();
        expect(state.ownerUserId).toBe('usr_other');
        expect(state.rows).toEqual([]);
        expect(state.status).toBe('loading');
    });

    it('ignores a stale response that lands after a newer load', async () => {
        let resolveFirst: (value: unknown) => void = () => undefined;
        syncRefresh
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolveFirst = resolve;
                    })
            )
            .mockResolvedValueOnce(refreshResult([row({ id: 'fresh' })]));

        const first = loadMobileModeration();
        const second = loadMobileModeration();
        await second;
        resolveFirst(refreshResult([row({ id: 'stale' })]));
        await first;

        expect(
            useMobileModerationStore.getState().rows.map((r) => r.id)
        ).toEqual(['fresh']);
    });
});

describe('removeMobileModeration', () => {
    it('lifts a row as the focused account and reloads the list', async () => {
        seedScope(
            [account('usr_self', true), account('usr_other', false)],
            'usr_other'
        );
        syncRefresh.mockResolvedValue(
            refreshResult([row({ sourceUserId: 'usr_other' })])
        );
        await loadMobileModeration();
        syncUpdate.mockResolvedValue({
            ownerUserId: 'usr_other',
            targetUserId: 'usr_target',
            type: 'block',
            enabled: false,
            local: null
        });
        syncRefresh.mockResolvedValue(refreshResult([]));

        const outcome = await removeMobileModeration(
            row({ sourceUserId: 'usr_other', sourceDisplayName: 'Other' })
        );

        expect(outcome).toEqual({ ok: true });
        expect(syncUpdate).toHaveBeenCalledWith({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'block',
            enabled: false,
            actingUserId: 'usr_other'
        });
        const state = useMobileModerationStore.getState();
        expect(state.rows).toEqual([]);
        expect(state.pendingKeys).toEqual([]);
        expect(state.notice).toEqual({
            tone: 'success',
            messageKey: 'action_success',
            values: { name: 'Target', type: 'block' },
            detail: null
        });
    });

    it('omits the acting identity for the session account', async () => {
        syncRefresh.mockResolvedValue(refreshResult([row()]));
        await loadMobileModeration();
        syncUpdate.mockResolvedValue({
            ownerUserId: 'usr_self',
            targetUserId: 'usr_target',
            type: 'block',
            enabled: false,
            local: null
        });

        await removeMobileModeration(row());

        const input = syncUpdate.mock.calls[0][0] as Record<string, unknown>;
        expect(input).toEqual({
            targetUserId: 'usr_target',
            targetDisplayName: 'Target',
            type: 'block',
            enabled: false
        });
        expect('actingUserId' in input).toBe(false);
    });

    it('uses the generic success text for history rows', async () => {
        syncRefresh.mockResolvedValue(
            refreshResult([row({ type: 'unblock' })])
        );
        await loadMobileModeration();
        syncUpdate.mockResolvedValue({
            ownerUserId: 'usr_self',
            targetUserId: 'usr_target',
            type: 'unblock',
            enabled: false,
            local: null
        });

        await removeMobileModeration(row({ type: 'unblock' }));

        expect(useMobileModerationStore.getState().notice).toMatchObject({
            tone: 'success',
            messageKey: 'action_success_generic'
        });
    });

    it('reports a failed command honestly and keeps the row', async () => {
        syncRefresh.mockResolvedValue(refreshResult([row()]));
        await loadMobileModeration();
        syncUpdate.mockRejectedValue(new Error('VRChat rejected the request'));

        const outcome = await removeMobileModeration(row());

        expect(outcome).toEqual({
            ok: false,
            reason: 'failed',
            detail: 'VRChat rejected the request'
        });
        const state = useMobileModerationStore.getState();
        expect(state.rows).toHaveLength(1);
        expect(state.notice).toEqual({
            tone: 'error',
            messageKey: 'action_failed',
            values: {},
            detail: 'VRChat rejected the request'
        });
        expect(state.pendingKeys).toEqual([]);
        // 失败后不重新拉名单，也没有任何成功提示。
        expect(syncRefresh).toHaveBeenCalledTimes(1);
    });

    it('refuses rows without an owner or owned by another account', async () => {
        syncRefresh.mockResolvedValue(refreshResult([row()]));
        await loadMobileModeration();

        expect(await removeMobileModeration(row({ sourceUserId: '' }))).toEqual(
            { ok: false, reason: 'owner-missing', detail: null }
        );
        expect(
            await removeMobileModeration(row({ sourceUserId: 'usr_other' }))
        ).toEqual({ ok: false, reason: 'owner-mismatch', detail: null });
        expect(syncUpdate).not.toHaveBeenCalled();
    });

    it('refuses rows without a target or type', async () => {
        syncRefresh.mockResolvedValue(refreshResult([row()]));
        await loadMobileModeration();

        expect(
            await removeMobileModeration(row({ targetUserId: '  ' }))
        ).toEqual({ ok: false, reason: 'invalid-row', detail: null });
        expect(syncUpdate).not.toHaveBeenCalled();
    });

    it('does not claim success when the scope changed during the request', async () => {
        seedScope(
            [account('usr_self', true), account('usr_other', false)],
            'usr_other'
        );
        syncRefresh.mockResolvedValue(
            refreshResult([row({ sourceUserId: 'usr_other' })])
        );
        await loadMobileModeration();
        syncUpdate.mockImplementation(async () => {
            // 请求期间用户退出了聚焦：这份结果已经不属于当前视角。
            useMobileAccountScopeStore.getState().setFocusedUserId(null);
            return {
                ownerUserId: 'usr_other',
                targetUserId: 'usr_target',
                type: 'block',
                enabled: false,
                local: null
            };
        });

        const outcome = await removeMobileModeration(
            row({ sourceUserId: 'usr_other' })
        );

        expect(outcome).toEqual({
            ok: false,
            reason: 'scope-changed',
            detail: null
        });
        expect(useMobileModerationStore.getState().notice).toMatchObject({
            tone: 'error',
            messageKey: 'action_scope_changed'
        });
        // 名单没有被重新拉过（仍是聚焦期间的那一份）。
        expect(syncRefresh).toHaveBeenCalledTimes(1);
    });

    it('does not claim success when the backend wrote to another owner', async () => {
        syncRefresh.mockResolvedValue(refreshResult([row()]));
        await loadMobileModeration();
        syncUpdate.mockResolvedValue({
            ownerUserId: 'usr_someone_else',
            targetUserId: 'usr_target',
            type: 'block',
            enabled: false,
            local: null
        });

        expect(await removeMobileModeration(row())).toEqual({
            ok: false,
            reason: 'scope-changed',
            detail: null
        });
    });

    it('refuses to act without a host or in the merged view', async () => {
        hostAvailable = false;
        expect(await removeMobileModeration(row())).toEqual({
            ok: false,
            reason: 'host-unavailable',
            detail: null
        });

        hostAvailable = true;
        seedScope([account('usr_self', true), account('usr_other', false)]);
        expect(await removeMobileModeration(row())).toEqual({
            ok: false,
            reason: 'scope-unavailable',
            detail: null
        });
        expect(syncUpdate).not.toHaveBeenCalled();
    });
});
