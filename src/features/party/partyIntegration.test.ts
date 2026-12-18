// 应用里真正用到的那一份编排层（单例）+ 真实接口封装 + 真实 toast 适配器的联调测试。
//
// 只把最外层的两样东西换掉：出网命令 `appWebExecuteExternal` 和 `toast` 服务。
// 不碰线上云端；登记、收件箱、加入房间、事件轮询的请求形状都在这里核对。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    execute: vi.fn(),
    toastAdd: vi.fn(),
    toastClose: vi.fn()
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy(
        {},
        {
            get: (_target, key) =>
                key === 'appWebExecuteExternal'
                    ? mocks.execute
                    : vi.fn(() => Promise.resolve(null))
        }
    )
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/toastService', () => ({
    toast: { add: mocks.toastAdd, close: mocks.toastClose }
}));

vi.mock('@/services/i18nService', () => ({
    default: { t: (key: string) => key }
}));

import { useDLCXSettingsStore } from '@/state/dlcxSettingsStore';
import { useFriendRosterStore } from '@/state/friendRosterStore';
import { useRuntimeStore } from '@/state/runtimeStore';

import { partyController } from './partyService';
import { resetPartyStoreForTests, usePartyStore } from './partyStore';

type Call = {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string | null;
};

function calls(): Call[] {
    return mocks.execute.mock.calls.map(([input]) => input as Call);
}

function callsTo(path: string): Call[] {
    return calls().filter((call) => call.url.includes(path));
}

function json(body: string | null | undefined): unknown {
    return body ? JSON.parse(body) : undefined;
}

const ROOM = {
    id: 'room1',
    kind: 'listen',
    title: '好友的一起听',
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
    state: { queue: [], index: 0, positionMs: 0, playing: false },
    state_rev: 3,
    event_seq: 7,
    created_at: ''
};

const INVITE = {
    id: 'inv1',
    room_id: 'room1',
    kind: 'listen',
    title: '好友的一起听',
    from_user_id: 'usr_friend',
    from_display_name: '好友',
    from_avatar_url: '',
    created_at: '2026-12-18T00:00:00Z',
    expires_at: '2099-01-01T00:00:00Z'
};

function respond(url: string): { status: number; data: string } {
    if (url.endsWith('/presence')) {
        return {
            status: 200,
            data: JSON.stringify({
                party_token: 'p_live',
                expires_in: 1800,
                heartbeat_seconds: 60
            })
        };
    }
    if (url.includes('/inbox')) {
        return {
            status: 200,
            data: JSON.stringify({ invites: [INVITE] })
        };
    }
    if (url.includes('/invites/inv1/accept')) {
        return {
            status: 200,
            data: JSON.stringify({ room: ROOM, member_token: 'm_live' })
        };
    }
    if (url.includes('/rooms/room1/events')) {
        return {
            status: 200,
            data: JSON.stringify({ events: [], room: ROOM })
        };
    }
    return { status: 200, data: '{}' };
}

beforeEach(() => {
    localStorage.clear();
    resetPartyStoreForTests();
    mocks.execute.mockReset();
    mocks.toastAdd.mockReset();
    mocks.execute.mockImplementation(async (input: Call) => respond(input.url));
    useDLCXSettingsStore.setState({
        licenseKey: 'license-key',
        apiBase: 'https://api.example.com',
        status: 'ready'
    });
    useRuntimeStore.setState((state) => ({
        auth: {
            ...state.auth,
            currentUserId: 'usr_me',
            currentUserDisplayName: '我',
            currentUserSnapshot: {
                ...state.auth.currentUserSnapshot,
                currentAvatarThumbnailImageUrl: 'https://img/me.png'
            }
        }
    }));
    useFriendRosterStore.setState({
        currentUserId: 'usr_me',
        loadStatus: 'ready',
        friendsById: {
            usr_friend: {
                id: 'usr_friend',
                displayName: '好友',
                username: '',
                tags: [],
                developerType: '',
                last_platform: '',
                $presence: { kind: 'active', platform: '' },
                $trustLevel: '',
                $friendNumber: 1,
                $trustClass: '',
                $trustSortNum: 0,
                $isModerator: false,
                $isTroll: false,
                $isProbableTroll: false,
                $platform: ''
            }
        },
        onlineIds: ['usr_friend'],
        activeIds: [],
        offlineIds: []
    });
});

afterEach(() => {
    partyController.dispose();
});

describe('一起听：登记 → 收到邀请 → 加入 → 拉事件', () => {
    it('走真实的出网命令与 toast 服务', async () => {
        partyController.init();
        partyController.setEnabled(true);

        // 登记在线：带卡密的 Bearer 头、POST、请求体含 consent
        await vi.waitFor(() => {
            expect(callsTo('/v1/party/presence').length).toBeGreaterThan(0);
        });
        const presence = callsTo('/v1/party/presence')[0];
        expect(presence.url).toBe('https://api.example.com/v1/party/presence');
        expect(presence.method).toBe('POST');
        expect(presence.headers.Authorization).toBe('Bearer license-key');
        expect(presence.headers['Content-Type']).toBe('application/json');
        expect(json(presence.body)).toEqual({
            user_id: 'usr_me',
            display_name: '我',
            avatar_url: 'https://img/me.png',
            consent: true
        });

        // 收件箱长轮询：带 p_ 凭证、wait_seconds=12
        await vi.waitFor(() => {
            expect(callsTo('/v1/party/inbox').length).toBeGreaterThan(0);
        });
        const inbox = callsTo('/v1/party/inbox')[0];
        expect(inbox.method).toBe('GET');
        expect(inbox.url).toBe(
            'https://api.example.com/v1/party/inbox?wait_seconds=12'
        );
        expect(inbox.headers.Authorization).toBe('Bearer p_live');

        // 收到好友的邀请：toast 带「加入」按钮
        await vi.waitFor(() => {
            expect(mocks.toastAdd).toHaveBeenCalledTimes(1);
        });
        const toastCall = mocks.toastAdd.mock.calls[0][0] as {
            type: string;
            title: string;
            actionProps: { children: string; onClick: () => void };
        };
        expect(toastCall.type).toBe('info');
        expect(toastCall.title).toBe('view.party.invite_toast_listen');
        expect(toastCall.actionProps.children).toBe('view.party.join_action');

        // 点「加入」：接受邀请 → 进房间 → 事件长轮询用成员凭证
        toastCall.actionProps.onClick();
        await vi.waitFor(() => {
            expect(callsTo('/invites/inv1/accept').length).toBe(1);
        });
        const accept = callsTo('/invites/inv1/accept')[0];
        expect(accept.method).toBe('POST');
        expect(accept.headers.Authorization).toBe('Bearer p_live');
        await vi.waitFor(() => {
            expect(usePartyStore.getState().room?.id).toBe('room1');
        });
        expect(usePartyStore.getState().panelOpen).toBe(true);

        await vi.waitFor(() => {
            expect(callsTo('/rooms/room1/events').length).toBeGreaterThan(0);
        });
        const poll = callsTo('/rooms/room1/events')[0];
        expect(poll.method).toBe('GET');
        expect(poll.url).toBe(
            'https://api.example.com/v1/party/rooms/room1/events?since=7&wait_seconds=12'
        );
        expect(poll.headers.Authorization).toBe('Bearer m_live');
        expect(
            mocks.toastAdd.mock.calls.some(
                ([options]) => options.title === 'view.party.joined_synced'
            )
        ).toBe(true);
    });
});
