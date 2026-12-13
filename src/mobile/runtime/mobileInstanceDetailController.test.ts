// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldProfileRecord } from '@/domain/entities/world';
import { useRuntimeStore } from '@/state/runtimeStore';

import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { useMobileInstanceDetailStore } from '../state/mobileInstanceDetailStore';
import {
    loadMobileInstanceDetail,
    refreshMobileInstanceDetail,
    resetMobileInstanceDetail,
    selfInviteMobileInstance
} from './mobileInstanceDetailController';

/**
 * 房间详情控制器：取数与缓存口径、短名补拉（只在缺短名时发）、世界名兜底、
 * 刷新（force）失败保留已加载资料、自我邀请的身份传法与结果反馈、
 * 非具体位置 / 宿主不可用 / 聚合态不发命令。
 */
const mocks = vi.hoisted(() => ({
    getInstance: vi.fn(),
    getInstanceShortName: vi.fn(),
    getWorldProfile: vi.fn(),
    appVrchatInstanceSelfInvite: vi.fn()
}));

vi.mock('@/repositories/vrchatInstanceRepository', () => ({
    default: {
        getInstance: (...args: unknown[]) => mocks.getInstance(...args),
        getInstanceShortName: (...args: unknown[]) =>
            mocks.getInstanceShortName(...args)
    }
}));

vi.mock('@/repositories/worldProfileRepository', () => ({
    default: {
        normalize: (value: unknown) => value,
        getWorldProfile: (...args: unknown[]) => mocks.getWorldProfile(...args)
    }
}));

vi.mock('../bindings', () => ({
    commands: {
        appVrchatInstanceSelfInvite: (...args: unknown[]) =>
            mocks.appVrchatInstanceSelfInvite(...args)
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
        description: '',
        authorId: 'usr_author',
        authorName: 'Author',
        capacity: 32,
        createdAt: '',
        updatedAt: '',
        favorites: 0,
        heat: 0,
        imageUrl: '',
        isLabs: false,
        occupants: 0,
        platforms: [],
        popularity: 0,
        publicationDate: null,
        recommendedCapacity: 16,
        releaseStatus: 'public',
        tags: [],
        thumbnailImageUrl: 'https://img.test/a.png',
        visits: 0,
        ...overrides
    };
}

const LOCATION = 'wrld_a:12345~region(us)';

describe('mobileInstanceDetailController', () => {
    beforeEach(() => {
        mocks.getInstance.mockReset();
        mocks.getInstanceShortName.mockReset();
        mocks.getWorldProfile.mockReset();
        mocks.appVrchatInstanceSelfInvite.mockReset();
        window.__TAURI_INTERNALS__ = {};
        resetMobileInstanceDetail();
        useRuntimeStore.setState((state) => ({
            auth: { ...state.auth, currentUserId: 'usr_self' }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    it('首屏：按仓库口径取房间资料；缺短名时补拉；缺世界名时读本地摘要', async () => {
        mocks.getInstance.mockResolvedValue({
            json: { n_users: 3, capacity: 16, ownerId: 'usr_owner' }
        });
        mocks.getInstanceShortName.mockResolvedValue({
            json: { shortName: 'sn', secureName: 'sec' }
        });
        mocks.getWorldProfile.mockResolvedValue(world());

        await loadMobileInstanceDetail(LOCATION);

        expect(mocks.getInstance).toHaveBeenCalledWith({
            worldId: 'wrld_a',
            instanceId: '12345~region(us)',
            force: false
        });
        expect(mocks.getInstanceShortName).toHaveBeenCalledWith({
            worldId: 'wrld_a',
            instanceId: '12345~region(us)'
        });
        const state = useMobileInstanceDetailStore.getState();
        expect(state.status).toBe('ready');
        expect(state.detail?.shortName).toBe('sn');
        expect(state.detail?.secureName).toBe('sec');
        expect(state.detail?.worldName).toBe('World A');
        expect(state.detail?.worldThumbnailUrl).toBe('https://img.test/a.png');
        expect(state.detail?.occupants).toBe(3);
    });

    it('资料里已有短名 / 世界名：不再补拉', async () => {
        mocks.getInstance.mockResolvedValue({
            json: {
                n_users: 1,
                shortName: 'have',
                world: { id: 'wrld_a', name: 'World A' }
            }
        });

        await loadMobileInstanceDetail(LOCATION);

        expect(mocks.getInstanceShortName).not.toHaveBeenCalled();
        expect(mocks.getWorldProfile).not.toHaveBeenCalled();
        expect(useMobileInstanceDetailStore.getState().detail?.shortName).toBe(
            'have'
        );
    });

    it('短名 / 世界名补拉失败不阻断（继续用位置本身）', async () => {
        mocks.getInstance.mockResolvedValue({ json: { n_users: 1 } });
        mocks.getInstanceShortName.mockRejectedValue(new Error('nope'));
        mocks.getWorldProfile.mockRejectedValue(new Error('nope'));

        await loadMobileInstanceDetail(LOCATION);

        const state = useMobileInstanceDetailStore.getState();
        expect(state.status).toBe('ready');
        expect(state.detail?.shortName).toBe('');
        expect(state.shortNameStatus).toBe('error');
    });

    it('刷新：force 取一次；失败保留已加载的房间', async () => {
        mocks.getInstance.mockResolvedValue({
            json: { n_users: 3, shortName: 'sn', world: { name: 'World A' } }
        });
        await loadMobileInstanceDetail(LOCATION);

        mocks.getInstance.mockResolvedValue({
            json: { n_users: 9, shortName: 'sn', world: { name: 'World A' } }
        });
        await refreshMobileInstanceDetail();

        expect(mocks.getInstance).toHaveBeenLastCalledWith({
            worldId: 'wrld_a',
            instanceId: '12345~region(us)',
            force: true
        });
        expect(useMobileInstanceDetailStore.getState().detail?.occupants).toBe(
            9
        );

        mocks.getInstance.mockRejectedValue(new Error('boom'));
        await refreshMobileInstanceDetail();

        const state = useMobileInstanceDetailStore.getState();
        expect(state.status).toBe('error');
        expect(state.error).toBe('boom');
        expect(state.detail?.occupants).toBe(9);
        expect(state.refreshing).toBe(false);
    });

    it('位置不是具体房间：落到 invalid，不发命令', async () => {
        await loadMobileInstanceDetail('offline');

        expect(mocks.getInstance).not.toHaveBeenCalled();
        expect(useMobileInstanceDetailStore.getState().status).toBe('invalid');
    });

    it('没有位置：停在 idle，不发命令', async () => {
        await loadMobileInstanceDetail('  ');

        expect(mocks.getInstance).not.toHaveBeenCalled();
        expect(useMobileInstanceDetailStore.getState().status).toBe('idle');
    });

    it('宿主不可用：落到 host-unavailable，不发命令', async () => {
        delete window.__TAURI_INTERNALS__;

        await loadMobileInstanceDetail(LOCATION);

        expect(mocks.getInstance).not.toHaveBeenCalled();
        expect(useMobileInstanceDetailStore.getState().status).toBe(
            'host-unavailable'
        );
    });

    it('聚合态：不发任何命令', async () => {
        hydrateScope([
            scopeAccount('usr_self', true),
            scopeAccount('usr_other', false)
        ]);

        await loadMobileInstanceDetail(LOCATION);

        expect(mocks.getInstance).not.toHaveBeenCalled();
        expect(useMobileInstanceDetailStore.getState().status).toBe('idle');
    });

    it('自我邀请：单账号不带身份；聚焦副号带该账号身份', async () => {
        mocks.getInstance.mockResolvedValue({
            json: { n_users: 1, shortName: 'sn', world: { name: 'World A' } }
        });
        mocks.appVrchatInstanceSelfInvite.mockResolvedValue({
            status: 200,
            data: '{}'
        });
        await loadMobileInstanceDetail(LOCATION);

        await selfInviteMobileInstance();

        expect(mocks.appVrchatInstanceSelfInvite).toHaveBeenCalledWith({
            worldId: 'wrld_a',
            instanceId: '12345~region(us)',
            shortName: 'sn'
        });
        expect(useMobileInstanceDetailStore.getState().action.successKey).toBe(
            'worlddetail.self_invite_sent'
        );

        hydrateScope(
            [scopeAccount('usr_self', true), scopeAccount('usr_other', false)],
            'usr_other'
        );
        await selfInviteMobileInstance();
        expect(mocks.appVrchatInstanceSelfInvite).toHaveBeenLastCalledWith({
            worldId: 'wrld_a',
            instanceId: '12345~region(us)',
            shortName: 'sn',
            actingUserId: 'usr_other'
        });
    });

    it('自我邀请失败：失败文案 + 可展开的原始详情（不谎报成功）', async () => {
        mocks.getInstance.mockResolvedValue({
            json: { n_users: 1, shortName: 'sn', world: { name: 'World A' } }
        });
        await loadMobileInstanceDetail(LOCATION);
        mocks.appVrchatInstanceSelfInvite.mockRejectedValue(
            new Error('invite failed')
        );

        const ok = await selfInviteMobileInstance();

        expect(ok).toBe(false);
        const action = useMobileInstanceDetailStore.getState().action;
        expect(action.errorKey).toBe('worlddetail.self_invite_failed');
        expect(action.error).toBe('invite failed');
        expect(action.successKey).toBeNull();
    });

    it('自我邀请：后端回非 2xx 也算失败', async () => {
        mocks.getInstance.mockResolvedValue({
            json: { n_users: 1, shortName: 'sn', world: { name: 'World A' } }
        });
        await loadMobileInstanceDetail(LOCATION);
        mocks.appVrchatInstanceSelfInvite.mockResolvedValue({
            status: 403,
            data: '{"error":{"message":"forbidden"}}'
        });

        const ok = await selfInviteMobileInstance();

        expect(ok).toBe(false);
        expect(useMobileInstanceDetailStore.getState().action.errorKey).toBe(
            'worlddetail.self_invite_failed'
        );
    });

    it('没有房间资料时自我邀请不动作', async () => {
        const ok = await selfInviteMobileInstance();

        expect(ok).toBe(false);
        expect(mocks.appVrchatInstanceSelfInvite).not.toHaveBeenCalled();
    });
});
