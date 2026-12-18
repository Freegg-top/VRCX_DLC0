// 接口封装测试：用假的出网通道检查路径、方法、请求体、鉴权头与错误码映射。

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    chunkUserIds,
    createPartyApi,
    PARTY_LONG_POLL_WAIT_SECONDS,
    PARTY_LOOKUP_BATCH_SIZE,
    PartyApiError
} from './partyApi';
import type { PartyTransportRequest } from './partyApi';

function createHarness(
    respond: (request: PartyTransportRequest) => {
        status: number;
        data: string;
    } = () => ({ status: 200, data: '{}' })
) {
    const requests: PartyTransportRequest[] = [];
    const transport = vi.fn(async (request: PartyTransportRequest) => {
        requests.push(request);
        return respond(request);
    });
    const api = createPartyApi({
        transport,
        getApiBase: () => 'https://dlcx.example.com/',
        getLicenseKey: () => 'license-key'
    });
    return { api, requests, transport };
}

function lastRequest(requests: PartyTransportRequest[]): PartyTransportRequest {
    return requests[requests.length - 1];
}

function bodyOf(request: PartyTransportRequest): unknown {
    return request.body === undefined ? undefined : JSON.parse(request.body);
}

describe('partyApi requests', () => {
    let harness: ReturnType<typeof createHarness>;

    beforeEach(() => {
        harness = createHarness();
    });

    it('登记在线：POST /presence，带请求体与 Bearer 凭证', async () => {
        harness = createHarness(() => ({
            status: 200,
            data: '{"party_token":"p_abc","expires_in":600,"heartbeat_seconds":45}'
        }));
        const result = await harness.api.registerPresence(
            {
                user_id: 'usr_me',
                display_name: '我',
                avatar_url: 'https://img/1.png',
                consent: true
            },
            'p_abc'
        );

        expect(result).toEqual({
            party_token: 'p_abc',
            expires_in: 600,
            heartbeat_seconds: 45
        });
        const request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe('https://dlcx.example.com/v1/party/presence');
        expect(request.headers.Authorization).toBe('Bearer p_abc');
        expect(request.headers['Content-Type']).toBe('application/json');
        expect(bodyOf(request)).toEqual({
            user_id: 'usr_me',
            display_name: '我',
            avatar_url: 'https://img/1.png',
            consent: true
        });
    });

    it('没给凭证时退回卡密；卡密也没有时报 notConfigured 且不出网', async () => {
        await harness.api.presenceOffline();
        expect(lastRequest(harness.requests).headers.Authorization).toBe(
            'Bearer license-key'
        );

        const none = createPartyApi({
            transport: vi.fn(),
            getApiBase: () => 'https://dlcx.example.com',
            getLicenseKey: () => '  '
        });
        await expect(none.presenceOffline()).rejects.toMatchObject({
            kind: 'notConfigured',
            status: 0
        });
    });

    it('下线：POST /presence/offline，不带请求体', async () => {
        await harness.api.presenceOffline('p_abc');
        const request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/presence/offline'
        );
        expect(request.body).toBeUndefined();
    });

    it('批量查询：POST /presence/lookup，body 是 user_ids', async () => {
        harness = createHarness(() => ({
            status: 200,
            data: '{"online":[{"user_id":"usr_a","display_name":"A","avatar_url":""}]}'
        }));
        const online = await harness.api.lookupPresence(['usr_a', 'usr_b']);
        expect(online).toEqual([
            { user_id: 'usr_a', display_name: 'A', avatar_url: '' }
        ]);
        expect(lastRequest(harness.requests).url).toBe(
            'https://dlcx.example.com/v1/party/presence/lookup'
        );
        expect(bodyOf(lastRequest(harness.requests))).toEqual({
            user_ids: ['usr_a', 'usr_b']
        });
    });

    it('超过 200 个 id 分批查询并合并去重', async () => {
        const ids = Array.from({ length: 450 }, (_, index) => `usr_${index}`);
        let call = 0;
        harness = createHarness((request) => {
            const body = JSON.parse(String(request.body)) as {
                user_ids: string[];
            };
            expect(body.user_ids.length).toBeLessThanOrEqual(
                PARTY_LOOKUP_BATCH_SIZE
            );
            const online = body.user_ids.slice(0, 2).map((id) => ({
                user_id: id,
                display_name: id,
                avatar_url: ''
            }));
            call += 1;
            return { status: 200, data: JSON.stringify({ online }) };
        });

        const online = await harness.api.lookupPresenceBatched(ids, 'p_abc');
        expect(harness.transport).toHaveBeenCalledTimes(3);
        expect(call).toBe(3);
        expect(online.map((entry) => entry.user_id)).toEqual([
            'usr_0',
            'usr_1',
            'usr_200',
            'usr_201',
            'usr_400',
            'usr_401'
        ]);
    });

    it('chunkUserIds 去重、去空并按上限切块', () => {
        expect(
            chunkUserIds(['usr_a', '', 'usr_a', ' usr_b ', 'usr_c'], 2)
        ).toEqual([['usr_a', 'usr_b'], ['usr_c']]);
        expect(chunkUserIds([])).toEqual([]);
    });

    it('收件箱：GET /inbox，wait_seconds 原样带上（长轮询由上层传 12 秒）', async () => {
        harness = createHarness(() => ({
            status: 200,
            data: '{"invites":[]}'
        }));
        await harness.api.getInbox(
            { waitSeconds: PARTY_LONG_POLL_WAIT_SECONDS },
            'p_abc'
        );
        let request = lastRequest(harness.requests);
        expect(request.method).toBe('GET');
        expect(request.url).toBe(
            `https://dlcx.example.com/v1/party/inbox?wait_seconds=${PARTY_LONG_POLL_WAIT_SECONDS}`
        );
        expect(request.body).toBeUndefined();

        await harness.api.getInbox({ waitSeconds: 0 }, 'p_abc');
        request = lastRequest(harness.requests);
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/inbox?wait_seconds=0'
        );
    });

    it('长轮询等待秒数小于出网通道的读超时（30 秒）的一半', () => {
        expect(PARTY_LONG_POLL_WAIT_SECONDS).toBeGreaterThan(0);
        expect(PARTY_LONG_POLL_WAIT_SECONDS).toBeLessThanOrEqual(15);
    });

    it('创建房间：POST /rooms，body 带 kind / title / state', async () => {
        const state = {
            queue: [],
            index: 0,
            positionMs: 0,
            playing: false
        };
        await harness.api.createRoom(
            { kind: 'listen', title: '房间', state },
            'p_abc'
        );
        const request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe('https://dlcx.example.com/v1/party/rooms');
        expect(bodyOf(request)).toEqual({
            kind: 'listen',
            title: '房间',
            state
        });
    });

    it('房间接口：路径里的 room_id 做编码，成员接口用成员凭证', async () => {
        await harness.api.getRoom('room/1', 'm_token');
        expect(lastRequest(harness.requests).url).toBe(
            'https://dlcx.example.com/v1/party/rooms/room%2F1'
        );
        expect(lastRequest(harness.requests).headers.Authorization).toBe(
            'Bearer m_token'
        );

        await harness.api.joinRoom('room/1', 'p_abc');
        let request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/rooms/room%2F1/join'
        );
        expect(request.headers.Authorization).toBe('Bearer p_abc');

        await harness.api.leaveRoom('room/1', 'm_token');
        request = lastRequest(harness.requests);
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/rooms/room%2F1/leave'
        );
        expect(request.headers.Authorization).toBe('Bearer m_token');

        await harness.api.invite('room/1', 'usr_friend', 'm_token');
        request = lastRequest(harness.requests);
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/rooms/room%2F1/invite'
        );
        expect(bodyOf(request)).toEqual({ to_user_id: 'usr_friend' });
        expect(request.headers.Authorization).toBe('Bearer m_token');
    });

    it('邀请的接受与拒绝', async () => {
        await harness.api.acceptInvite('inv/1', 'p_abc');
        let request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/invites/inv%2F1/accept'
        );

        await harness.api.declineInvite('inv/1', 'p_abc');
        request = lastRequest(harness.requests);
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/invites/inv%2F1/decline'
        );
        expect(request.body).toBeUndefined();
    });

    it('事件：发送带 client_seq，拉取带 since 与 wait_seconds', async () => {
        await harness.api.postEvent(
            'room1',
            { type: 'play', payload: { positionMs: 1200 }, client_seq: 7 },
            'm_token'
        );
        let request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/rooms/room1/events'
        );
        expect(bodyOf(request)).toEqual({
            type: 'play',
            payload: { positionMs: 1200 },
            client_seq: 7
        });

        await harness.api.getEvents(
            'room1',
            { since: 12, waitSeconds: PARTY_LONG_POLL_WAIT_SECONDS },
            'm_token'
        );
        request = lastRequest(harness.requests);
        expect(request.method).toBe('GET');
        expect(request.url).toBe(
            `https://dlcx.example.com/v1/party/rooms/room1/events?since=12&wait_seconds=${PARTY_LONG_POLL_WAIT_SECONDS}`
        );
    });

    it('房主更新共享状态：POST /rooms/{id}/state', async () => {
        await harness.api.setRoomState(
            'room1',
            {
                bvid: 'BV1',
                cid: 2,
                title: 't',
                cover: '',
                durationMs: 1000,
                positionMs: 0,
                playing: true
            },
            'm_token'
        );
        const request = lastRequest(harness.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/rooms/room1/state'
        );
        expect(bodyOf(request)).toEqual({
            state: {
                bvid: 'BV1',
                cid: 2,
                title: 't',
                cover: '',
                durationMs: 1000,
                positionMs: 0,
                playing: true
            }
        });
    });
});

describe('partyApi errors', () => {
    const cases: [number, string][] = [
        [401, 'unauthorized'],
        [403, 'forbidden'],
        [404, 'notFound'],
        [409, 'conflict'],
        [410, 'gone'],
        [413, 'payloadTooLarge'],
        [429, 'rateLimited'],
        [500, 'server']
    ];

    it.each(cases)('HTTP %i 映射成 %s，并带上响应体', async (status, kind) => {
        const harness = createHarness(() => ({
            status,
            data: '{"error":"boom"}'
        }));
        const error = await harness.api
            .getInbox({}, 'p_abc')
            .catch((value: unknown) => value);
        expect(error).toBeInstanceOf(PartyApiError);
        expect(error).toMatchObject({ status, kind, data: { error: 'boom' } });
    });

    it('出网失败（命令报错）映射成 network', async () => {
        const api = createPartyApi({
            transport: vi.fn(() => Promise.reject(new Error('offline'))),
            getApiBase: () => 'https://dlcx.example.com',
            getLicenseKey: () => 'license-key'
        });
        await expect(api.presenceOffline()).rejects.toMatchObject({
            kind: 'network',
            status: 0
        });
    });

    it('云端地址不是合法 URL 时映射成 notConfigured，不出网', async () => {
        const transport = vi.fn();
        const api = createPartyApi({
            transport,
            getApiBase: () => 'not a url',
            getLicenseKey: () => 'license-key'
        });
        await expect(api.presenceOffline()).rejects.toMatchObject({
            kind: 'notConfigured'
        });
        expect(transport).not.toHaveBeenCalled();
    });

    it('返回的不是 JSON 对象时映射成 server', async () => {
        const harness = createHarness(() => ({ status: 200, data: '<html>' }));
        await expect(harness.api.presenceOffline()).rejects.toMatchObject({
            kind: 'server'
        });
    });
});
