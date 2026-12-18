// @vitest-environment jsdom

// 全局宿主测试：入口按钮按路由出现、在房间里换成常显胶囊、生命周期回调。

import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

const mocks = vi.hoisted(() => ({
    controller: {
        setEnabled: vi.fn(),
        createRoom: vi.fn(() => Promise.resolve()),
        invite: vi.fn(() => Promise.resolve()),
        refreshOnlineFriends: vi.fn(() => Promise.resolve()),
        sendChat: vi.fn(),
        sendReaction: vi.fn(),
        leaveRoom: vi.fn(() => Promise.resolve()),
        pushQueueToRoom: vi.fn(),
        acceptInvite: vi.fn(() => Promise.resolve()),
        init: vi.fn(),
        dispose: vi.fn(),
        handleIdentityChange: vi.fn(),
        refreshConfig: vi.fn()
    },
    setPartyNavigate: vi.fn()
}));

vi.mock('./partyService', () => ({
    partyController: mocks.controller,
    setPartyNavigate: mocks.setPartyNavigate
}));

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { PartyHost } from './PartyHost';
import { resetPartyStoreForTests, usePartyStore } from './partyStore';
import type { PartyRoom } from './partyTypes';

function room(): PartyRoom {
    return {
        id: 'room1',
        kind: 'watch',
        title: '房间',
        host_user_id: 'usr_friend',
        members: [
            {
                user_id: 'usr_me',
                display_name: '我',
                avatar_url: '',
                joined_at: ''
            },
            {
                user_id: 'usr_friend',
                display_name: '好友',
                avatar_url: '',
                joined_at: ''
            }
        ],
        state: null,
        state_rev: 1,
        event_seq: 0,
        created_at: ''
    };
}

function renderHost(path: string) {
    return render(
        <MemoryRouter initialEntries={[path]}>
            <PartyHost />
        </MemoryRouter>
    );
}

beforeEach(() => {
    localStorage.clear();
    resetPartyStoreForTests();
    useDLCXSettingsStore.setState({
        licenseKey: 'license-key',
        status: 'ready'
    });
    useRuntimeStore.setState((state) => ({
        auth: { ...state.auth, currentUserId: 'usr_me' }
    }));
    useFriendRosterStore.setState({
        currentUserId: 'usr_me',
        loadStatus: 'ready',
        friendsById: {},
        onlineIds: ['usr_friend'],
        activeIds: [],
        offlineIds: []
    });
});

afterEach(() => {
    cleanup();
    vi.clearAllMocks();
});

describe('PartyHost 入口', () => {
    it('网易云页显示「一起听」，小B站页显示「一起看」，其它页面不显示', () => {
        const netease = renderHost('/netease-music');
        const listen = screen.getByTestId('party-entry-button');
        expect(listen.getAttribute('data-kind')).toBe('listen');
        expect(listen.textContent).toContain('view.party.entry_listen');
        netease.unmount();

        const bili = renderHost('/mini-bili');
        const watch = screen.getByTestId('party-entry-button');
        expect(watch.getAttribute('data-kind')).toBe('watch');
        expect(watch.textContent).toContain('view.party.entry_watch');
        bili.unmount();

        renderHost('/feed');
        expect(screen.queryByTestId('party-entry-button')).toBeNull();
    });

    it('点击入口打开面板', async () => {
        const user = userEvent.setup();
        renderHost('/netease-music');
        expect(screen.queryByTestId('party-panel')).toBeNull();
        await user.click(screen.getByTestId('party-entry-button'));
        expect(screen.getByTestId('party-panel')).toBeTruthy();
    });

    it('在房间里：任何页面都显示胶囊（成员数 + 同步状态），不再显示入口按钮', async () => {
        const user = userEvent.setup();
        usePartyStore.setState({ room: room(), syncStatus: 'reconnecting' });
        renderHost('/feed');

        const pill = screen.getByTestId('party-room-pill');
        expect(screen.queryByTestId('party-entry-button')).toBeNull();
        expect(pill.getAttribute('data-kind')).toBe('watch');
        expect(pill.getAttribute('data-sync-status')).toBe('reconnecting');
        expect(pill.textContent).toContain('view.party.pill_members');
        expect(pill.textContent).toContain('view.party.sync_reconnecting');

        await user.click(pill);
        expect(screen.getByTestId('party-panel')).toBeTruthy();
        expect(screen.getByText('房间')).toBeTruthy();
    });
});

describe('PartyHost 生命周期', () => {
    it('挂载时初始化并登记路由跳转，卸载时停止', () => {
        const view = renderHost('/netease-music');
        expect(mocks.controller.init).toHaveBeenCalledTimes(1);
        expect(mocks.setPartyNavigate).toHaveBeenCalledWith(
            expect.any(Function)
        );
        view.unmount();
        expect(mocks.controller.dispose).toHaveBeenCalledTimes(1);
        expect(mocks.setPartyNavigate).toHaveBeenLastCalledWith(null);
    });

    it('账号切换时通知编排层', () => {
        renderHost('/netease-music');
        expect(mocks.controller.handleIdentityChange).toHaveBeenCalledTimes(1);
        act(() => {
            useRuntimeStore.setState((state) => ({
                auth: { ...state.auth, currentUserId: 'usr_other' }
            }));
        });
        expect(mocks.controller.handleIdentityChange).toHaveBeenCalledTimes(2);
    });

    it('云端卡密变化时通知编排层', () => {
        renderHost('/netease-music');
        act(() => {
            useDLCXSettingsStore.setState({ licenseKey: 'new-key' });
        });
        expect(mocks.controller.refreshConfig).toHaveBeenCalledTimes(2);
    });

    it('面板打开且开关已开时查询在线好友', () => {
        usePartyStore.setState({ enabled: true, panelOpen: true });
        renderHost('/netease-music');
        expect(mocks.controller.refreshOnlineFriends).toHaveBeenCalledWith([
            'usr_friend'
        ]);
    });

    it('开关关闭时不查询在线好友', () => {
        usePartyStore.setState({ enabled: false, panelOpen: true });
        renderHost('/netease-music');
        expect(mocks.controller.refreshOnlineFriends).not.toHaveBeenCalled();
    });
});
