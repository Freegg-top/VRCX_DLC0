// @vitest-environment jsdom

import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor
} from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRuntimeStore } from '@/state/runtimeStore';

import { resetMobileInstanceDetail } from '../runtime/mobileInstanceDetailController';
import {
    useMobileAccountScopeStore,
    type MobileScopeAccount
} from '../state/mobileAccountScopeStore';
import { InstanceDetailPage } from './InstanceDetailPage';

/**
 * 房间详情页：房间信息渲染 / 自我邀请必须二次确认且结果就地反馈 / 跳回世界详情 /
 * 复制位置兜底 / 非具体位置 / 宿主不可用 / 聚合态锁定。
 */
const mocks = vi.hoisted(() => ({
    getInstance: vi.fn(),
    getInstanceShortName: vi.fn(),
    getWorldProfile: vi.fn(),
    appVrchatInstanceSelfInvite: vi.fn(),
    appOpenLinkMobile: vi.fn()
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
            mocks.appVrchatInstanceSelfInvite(...args),
        appOpenLinkMobile: (...args: unknown[]) =>
            mocks.appOpenLinkMobile(...args)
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

const LOCATION = 'wrld_a:12345~region(us)';

const INSTANCE = {
    id: 'wrld_a:12345~region(us)',
    n_users: 3,
    capacity: 16,
    ownerId: 'usr_owner',
    owner: { id: 'usr_owner', displayName: 'Owner' },
    displayName: 'Party',
    shortName: 'sn',
    world: { id: 'wrld_a', name: 'World A', capacity: 16 }
};

function renderPage(location = LOCATION) {
    return render(
        <MemoryRouter
            initialEntries={[
                `/instance?location=${encodeURIComponent(location)}`
            ]}
        >
            <Routes>
                <Route path="/instance" element={<InstanceDetailPage />} />
                <Route
                    path="/worlds/:worldId"
                    element={<div>world page</div>}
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

describe('InstanceDetailPage', () => {
    beforeEach(() => {
        mocks.getInstance.mockReset().mockResolvedValue({ json: INSTANCE });
        mocks.getInstanceShortName.mockReset().mockResolvedValue({ json: {} });
        mocks.getWorldProfile.mockReset().mockResolvedValue(null);
        mocks.appVrchatInstanceSelfInvite
            .mockReset()
            .mockResolvedValue({ status: 200, data: '{}' });
        mocks.appOpenLinkMobile.mockReset().mockResolvedValue(null);
        setHost(true);
        resetMobileInstanceDetail();
        useRuntimeStore.setState((state) => ({
            auth: {
                ...state.auth,
                currentUserId: 'usr_self',
                currentUserEndpoint: 'https://api.example.test'
            }
        }));
        hydrateScope([scopeAccount('usr_self', true)]);
    });

    afterEach(() => {
        cleanup();
        setHost(false);
    });

    it('渲染房间信息（世界 / 标题 / 占用 / 创建者 / 位置 / 短名）', async () => {
        renderPage();

        expect(await screen.findByText('Party')).toBeTruthy();
        expect(screen.getAllByText('World A').length).toBeGreaterThan(0);
        // 占用文案走 i18n（测试里 `t` 直接回键）。
        expect(screen.getByText('worlddetail.instance_occupancy')).toBeTruthy();
        expect(screen.getByText('Owner')).toBeTruthy();
        expect(screen.getByText('wrld_a:12345~region(us)')).toBeTruthy();
        expect(screen.getByText('sn')).toBeTruthy();
        // 访问类型与区域标签（头部标签 + 信息行各出现一次）。
        expect(
            screen.getAllByText('worlddetail.access_public').length
        ).toBeGreaterThan(0);
        expect(
            screen.getAllByText('worlddetail.instance_region_us').length
        ).toBeGreaterThan(0);
    });

    it('自我邀请：必须先二次确认，确认后才发命令，成功就地反馈', async () => {
        renderPage();
        await screen.findByText('Party');

        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.self_invite' })
        );

        // 确认之前一条命令都不发。
        expect(mocks.appVrchatInstanceSelfInvite).not.toHaveBeenCalled();
        expect(
            screen.getByText('worlddetail.self_invite_confirm_title')
        ).toBeTruthy();

        fireEvent.click(
            screen.getByRole('button', {
                name: 'worlddetail.self_invite_confirm'
            })
        );

        await waitFor(() =>
            expect(mocks.appVrchatInstanceSelfInvite).toHaveBeenCalledWith({
                worldId: 'wrld_a',
                instanceId: '12345~region(us)',
                shortName: 'sn'
            })
        );
        expect(
            await screen.findByText('worlddetail.self_invite_sent')
        ).toBeTruthy();
    });

    it('自我邀请失败：失败文案 + 可展开的原始详情，不谎报成功', async () => {
        mocks.appVrchatInstanceSelfInvite.mockRejectedValue(
            new Error('invite failed')
        );
        renderPage();
        await screen.findByText('Party');

        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.self_invite' })
        );
        fireEvent.click(
            screen.getByRole('button', {
                name: 'worlddetail.self_invite_confirm'
            })
        );

        expect(
            await screen.findByText('worlddetail.self_invite_failed')
        ).toBeTruthy();
        expect(screen.queryByText('worlddetail.self_invite_sent')).toBeNull();
        fireEvent.click(
            screen.getByRole('button', {
                name: /worlddetail\.self_invite_failed/
            })
        );
        expect(screen.getByText('invite failed')).toBeTruthy();
    });

    it('点世界名跳回世界详情', async () => {
        renderPage();
        await screen.findByText('Party');

        fireEvent.click(
            screen.getAllByRole('button', {
                name: 'worlddetail.instance_open_world'
            })[0]
        );

        expect(await screen.findByText('world page')).toBeTruthy();
    });

    it('位置不是具体房间：给提示，不发命令', async () => {
        renderPage('offline');

        expect(
            await screen.findByText('worlddetail.invalid_location')
        ).toBeTruthy();
        expect(mocks.getInstance).not.toHaveBeenCalled();
    });

    it('没有位置参数：给提示，不发命令', async () => {
        render(
            <MemoryRouter initialEntries={['/instance']}>
                <Routes>
                    <Route path="/instance" element={<InstanceDetailPage />} />
                </Routes>
            </MemoryRouter>
        );

        expect(
            await screen.findByText('worlddetail.missing_location')
        ).toBeTruthy();
        expect(mocks.getInstance).not.toHaveBeenCalled();
    });

    it('宿主不可用：显示未连接宿主，不发命令', async () => {
        setHost(false);

        renderPage();

        expect(
            await screen.findByText('worlddetail.host_unavailable')
        ).toBeTruthy();
        expect(mocks.getInstance).not.toHaveBeenCalled();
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
        expect(mocks.getInstance).not.toHaveBeenCalled();
    });

    it('复制位置：剪贴板不可用时给「长按复制」兜底', async () => {
        const originalExecCommand = document.execCommand;
        document.execCommand = (() => false) as typeof document.execCommand;

        renderPage();
        await screen.findByText('Party');

        fireEvent.click(
            screen.getByRole('button', { name: 'worlddetail.copy_location' })
        );

        expect(
            await screen.findByText('worlddetail.copy_sheet_title')
        ).toBeTruthy();
        expect(
            screen.getAllByText('wrld_a:12345~region(us)').length
        ).toBeGreaterThan(0);

        document.execCommand = originalExecCommand;
    });
});
