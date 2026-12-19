// 频道接口封装：路径 / 方法 / 请求体 / 鉴权头 / 错误码映射。

import { describe, expect, it, vi } from 'vitest';

import {
    channelApiErrorCode,
    channelApiErrorKind,
    ChannelApiError,
    CHANNEL_LONG_POLL_WAIT_SECONDS,
    chunkUserIds,
    createChannelApi,
    type ChannelTransportRequest
} from './channelApi';

function createHarness(
    respond: (request: ChannelTransportRequest) => {
        status: number;
        data: string;
    } = () => ({ status: 200, data: '{}' })
) {
    const requests: ChannelTransportRequest[] = [];
    const transport = vi.fn(async (request: ChannelTransportRequest) => {
        requests.push(request);
        return respond(request);
    });
    const api = createChannelApi({
        transport,
        getApiBase: () => 'https://dlcx.example.com/',
        getLicenseKey: () => 'license-key'
    });
    return { api, requests, transport };
}

function last(requests: ChannelTransportRequest[]): ChannelTransportRequest {
    return requests[requests.length - 1];
}

function bodyOf(request: ChannelTransportRequest): unknown {
    return request.body === undefined ? undefined : JSON.parse(request.body);
}

describe('channelApi 在线登记与旧版共用接口', () => {
    it('登记在线带 proto: 2，是 POST /presence，用 Bearer 凭证', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"party_token":"p_new","expires_in":1800,"heartbeat_seconds":60}'
        }));
        const result = await h.api.registerPresence(
            {
                user_id: 'usr_me',
                display_name: '我',
                avatar_url: 'https://img/me.png',
                consent: true,
                proto: 2
            },
            'p_old'
        );
        expect(result.party_token).toBe('p_new');
        const request = last(h.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe('https://dlcx.example.com/v1/party/presence');
        expect(request.headers.Authorization).toBe('Bearer p_old');
        expect(request.headers['Content-Type']).toBe('application/json');
        expect(bodyOf(request)).toEqual({
            user_id: 'usr_me',
            display_name: '我',
            avatar_url: 'https://img/me.png',
            consent: true,
            proto: 2
        });
    });

    it('收件箱长轮询用 wait_seconds = 12；没凭证时退回卡密', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"invites":[]}'
        }));
        await h.api.getInbox({ waitSeconds: CHANNEL_LONG_POLL_WAIT_SECONDS });
        expect(CHANNEL_LONG_POLL_WAIT_SECONDS).toBe(12);
        const request = last(h.requests);
        expect(request.method).toBe('GET');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/inbox?wait_seconds=12'
        );
        expect(request.headers.Authorization).toBe('Bearer license-key');
    });

    it('接受邀请：POST /invites/{id}/accept', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"kind":"channel","channel":{"id":"c1"},"memberToken":"m1","serverNowMs":1}'
        }));
        const result = await h.api.acceptInvite('inv/1', 'p_abc');
        expect(result).toMatchObject({
            kind: 'channel',
            memberToken: 'm1',
            channel: { id: 'c1' }
        });
        const request = last(h.requests);
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/invites/inv%2F1/accept'
        );
        expect(request.method).toBe('POST');
        expect(request.headers.Authorization).toBe('Bearer p_abc');
    });

    it('拒绝邀请与下线', async () => {
        const h = createHarness();
        await h.api.declineInvite('inv1', 'p_abc');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/invites/inv1/decline'
        );
        await h.api.presenceOffline('p_abc');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/presence/offline'
        );
        expect(last(h.requests).body).toBeUndefined();
    });

    it('批量在线查询分批与去重', async () => {
        const ids = Array.from({ length: 450 }, (_, index) => `usr_${index}`);
        let calls = 0;
        const h = createHarness((request) => {
            const body = JSON.parse(String(request.body)) as {
                user_ids: string[];
            };
            expect(body.user_ids.length).toBeLessThanOrEqual(200);
            calls += 1;
            return {
                status: 200,
                data: JSON.stringify({
                    online: body.user_ids.slice(0, 1).map((id) => ({
                        user_id: id,
                        display_name: id,
                        avatar_url: ''
                    }))
                })
            };
        });
        const online = await h.api.lookupPresenceBatched(ids, 'p_abc');
        expect(calls).toBe(3);
        expect(online.map((entry) => entry.user_id)).toEqual([
            'usr_0',
            'usr_200',
            'usr_400'
        ]);
        expect(chunkUserIds(['a', '', 'a', ' b ', 'c'], 2)).toEqual([
            ['a', 'b'],
            ['c']
        ]);
    });
});

describe('channelApi 频道接口', () => {
    it('创建 / 读取 / 加入 / 离开频道', async () => {
        const h = createHarness((request) => {
            if (request.url.endsWith('/channels')) {
                return {
                    status: 200,
                    data: '{"channel":{"id":"c1"},"memberToken":"m1","serverNowMs":100}'
                };
            }
            if (request.url.includes('/join-by-code')) {
                return {
                    status: 200,
                    data: '{"channel":{"id":"c2"},"memberToken":"m2","serverNowMs":200}'
                };
            }
            if (request.url.endsWith('/leave')) {
                return { status: 200, data: '{"ok":true}' };
            }
            return {
                status: 200,
                data: '{"channel":{"id":"c1"},"serverNowMs":150}'
            };
        });
        await h.api.createChannel({ title: '一起听' }, 'p_abc');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels'
        );
        expect(last(h.requests).headers.Authorization).toBe('Bearer p_abc');
        expect(bodyOf(last(h.requests))).toEqual({ title: '一起听' });

        await h.api.joinChannelByCode('ABC123', 'p_abc');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/join-by-code'
        );
        expect(bodyOf(last(h.requests))).toEqual({ code: 'ABC123' });

        await h.api.getChannel('c 1', 'm_tok');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c%201'
        );
        expect(last(h.requests).method).toBe('GET');
        expect(last(h.requests).headers.Authorization).toBe('Bearer m_tok');

        await h.api.leaveChannel('c1', 'm1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/leave'
        );
        expect(last(h.requests).headers.Authorization).toBe('Bearer m1');

        await h.api.joinChannel('c1', 'p_abc');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/join'
        );
        expect(last(h.requests).method).toBe('POST');
    });

    it('频道内接口一律 camelCase 字段与 Bearer memberToken', async () => {
        const h = createHarness((request) => {
            if (request.url.includes('/events') && request.method === 'POST') {
                return {
                    status: 200,
                    data: '{"event":{"seq":5},"channel":{"id":"c1"},"serverNowMs":10}'
                };
            }
            if (request.url.includes('/events')) {
                return {
                    status: 200,
                    data: '{"events":[],"channel":{"id":"c1"},"serverNowMs":10,"reset":false}'
                };
            }
            if (request.url.endsWith('/report')) {
                return {
                    status: 200,
                    data: '{"channel":{"id":"c1"},"serverNowMs":11}'
                };
            }
            if (request.url.endsWith('/stage')) {
                return {
                    status: 200,
                    data: '{"channel":{"id":"c1"},"serverNowMs":12}'
                };
            }
            if (request.url.endsWith('/images')) {
                return {
                    status: 200,
                    data: '{"image":{"id":"img1","width":10,"height":20}}'
                };
            }
            if (request.url.includes('/images/img1')) {
                return {
                    status: 200,
                    data: '{"dataBase64":"AAAA","mime":"image/png"}'
                };
            }
            if (request.url.includes('/messages/7/reactions')) {
                return {
                    status: 200,
                    data: '{"event":{"type":"message_update"},"channel":{"id":"c1"}}'
                };
            }
            if (request.url.includes('/messages/7/delete')) {
                return {
                    status: 200,
                    data: '{"event":{"type":"message_update"},"channel":{"id":"c1"}}'
                };
            }
            if (request.url.endsWith('/messages')) {
                return {
                    status: 200,
                    data: '{"event":{"seq":9},"channel":{"id":"c1"}}'
                };
            }
            if (request.url.endsWith('/typing')) {
                return { status: 200, data: '{"ok":true}' };
            }
            if (request.url.endsWith('/nudge')) {
                return {
                    status: 200,
                    data: '{"event":{},"channel":{"id":"c1"}}'
                };
            }
            if (request.url.endsWith('/invite')) {
                return {
                    status: 200,
                    data: '{"invite":{"id":"inv1"}}'
                };
            }
            if (request.url.endsWith('/kick')) {
                return { status: 200, data: '{"ok":true}' };
            }
            if (request.url.endsWith('/transfer')) {
                return { status: 200, data: '{"channel":{"id":"c1"}}' };
            }
            if (request.url.endsWith('/dissolve')) {
                return { status: 200, data: '{"ok":true}' };
            }
            if (request.url.endsWith('/channels/c1') && request.body) {
                return { status: 200, data: '{"channel":{"id":"c1"}}' };
            }
            return { status: 200, data: '{}' };
        });

        await h.api.setStage('c1', 'listen', 'm1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/stage'
        );
        expect(bodyOf(last(h.requests))).toEqual({ stage: 'listen' });
        expect(last(h.requests).headers.Authorization).toBe('Bearer m1');

        await h.api.postEvent(
            'c1',
            {
                type: 'play',
                stage: 'listen',
                payload: { positionMs: 1 },
                clientSeq: 3
            },
            'm1'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            type: 'play',
            stage: 'listen',
            payload: { positionMs: 1 },
            clientSeq: 3
        });

        await h.api.getEvents('c1', { since: 4, waitSeconds: 12 }, 'm1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/events?since=4&wait_seconds=12'
        );
        expect(last(h.requests).method).toBe('GET');

        await h.api.report(
            'c1',
            { stage: 'listen', rev: 2, positionMs: 100, playing: true },
            'm1'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            stage: 'listen',
            rev: 2,
            positionMs: 100,
            playing: true
        });

        await h.api.uploadImage(
            'c1',
            { dataBase64: 'AAAA', mime: 'image/webp', width: 10, height: 20 },
            'm1'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            dataBase64: 'AAAA',
            mime: 'image/webp',
            width: 10,
            height: 20
        });

        const image = await h.api.getImage('c1', 'img1', 'm1');
        expect(image).toEqual({ dataBase64: 'AAAA', mime: 'image/png' });

        await h.api.sendMessage(
            'c1',
            { text: '你好', replyTo: 2, mentions: ['usr_a'], clientSeq: 4 },
            'm1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/messages'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            text: '你好',
            replyTo: 2,
            mentions: ['usr_a'],
            clientSeq: 4
        });

        await h.api.sendMessage(
            'c1',
            {
                image: { id: 'img1', width: 10, height: 20 },
                replyTo: null,
                mentions: [],
                clientSeq: 5
            },
            'm1'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            image: { id: 'img1', width: 10, height: 20 },
            replyTo: null,
            mentions: [],
            clientSeq: 5
        });

        await h.api.toggleReaction('c1', 7, { kind: 'heart', on: true }, 'm1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/messages/7/reactions'
        );
        expect(bodyOf(last(h.requests))).toEqual({ kind: 'heart', on: true });

        await h.api.deleteMessage('c1', 7, 'm1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/messages/7/delete'
        );

        await h.api.typing('c1', { on: true }, 'm1');
        expect(bodyOf(last(h.requests))).toEqual({ on: true });

        await h.api.nudge('c1', 'usr_b', 'm1');
        expect(bodyOf(last(h.requests))).toEqual({ toUserId: 'usr_b' });

        await h.api.invite('c1', 'usr_b', 'm1');
        expect(bodyOf(last(h.requests))).toEqual({ toUserId: 'usr_b' });

        await h.api.kickMember('c1', 'usr_b', 'm1');
        expect(bodyOf(last(h.requests))).toEqual({ userId: 'usr_b' });

        await h.api.transferHost('c1', 'usr_b', 'm1');
        expect(bodyOf(last(h.requests))).toEqual({ userId: 'usr_b' });

        await h.api.updateChannel(
            'c1',
            {
                title: '新标题',
                hostOnlyControls: true,
                vipSongPolicy: 'trial',
                pinned: [3]
            },
            'm1'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            title: '新标题',
            hostOnlyControls: true,
            vipSongPolicy: 'trial',
            pinned: [3]
        });

        await h.api.dissolveChannel('c1', 'm1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/channels/c1/dissolve'
        );
    });
});

describe('channelApi 错误映射', () => {
    const cases: Array<{
        status: number;
        detail?: string;
        kind: string;
        code: string;
    }> = [
        {
            status: 400,
            detail: 'bad_request',
            kind: 'unknown',
            code: 'unknown'
        },
        { status: 401, kind: 'unauthorized', code: 'not_logged_in' },
        {
            status: 403,
            detail: 'forbidden',
            kind: 'forbidden',
            code: 'forbidden'
        },
        {
            status: 403,
            detail: 'host_only',
            kind: 'host_only',
            code: 'host_only'
        },
        {
            status: 403,
            detail: 'not_in_stage',
            kind: 'not_in_stage',
            code: 'not_in_stage'
        },
        {
            status: 404,
            detail: 'not_found',
            kind: 'not_found',
            code: 'not_found'
        },
        {
            status: 404,
            detail: 'target_offline',
            kind: 'target_offline',
            code: 'target_offline'
        },
        { status: 409, detail: 'conflict', kind: 'conflict', code: 'conflict' },
        {
            status: 409,
            detail: 'target_outdated',
            kind: 'target_outdated',
            code: 'target_outdated'
        },
        { status: 410, detail: 'gone', kind: 'gone', code: 'gone' },
        {
            status: 413,
            detail: 'too_large',
            kind: 'too_large',
            code: 'too_large'
        },
        {
            status: 429,
            detail: 'rate_limited',
            kind: 'rate_limited',
            code: 'rate_limited'
        }
    ];

    for (const entry of cases) {
        it(`HTTP ${entry.status} ${entry.detail ?? ''} → ${entry.kind}`, async () => {
            const h = createHarness(() => ({
                status: entry.status,
                data: JSON.stringify(
                    entry.detail ? { detail: entry.detail } : {}
                )
            }));
            await expect(h.api.getChannel('c1', 'm1')).rejects.toMatchObject({
                status: entry.status,
                kind: entry.kind,
                detail: entry.detail ?? null
            });
            try {
                await h.api.getChannel('c1', 'm1');
            } catch (error) {
                expect(error).toBeInstanceOf(ChannelApiError);
                expect(channelApiErrorKind(error)).toBe(entry.kind);
                expect(channelApiErrorCode(error)).toBe(entry.code);
            }
        });
    }

    it('网络错误 → network；没配置凭证 → not_configured 且不出网', async () => {
        const h = createHarness(() => {
            throw new Error('offline');
        });
        await expect(
            h.api.getInbox({ waitSeconds: 1 }, 'p_abc')
        ).rejects.toMatchObject({
            kind: 'network',
            status: 0
        });

        const transport = vi.fn();
        const api = createChannelApi({
            transport,
            getApiBase: () => 'https://dlcx.example.com',
            getLicenseKey: () => '   '
        });
        await expect(
            api.getInbox({ waitSeconds: 1 }, null)
        ).rejects.toMatchObject({ kind: 'not_configured' });
        expect(transport).not.toHaveBeenCalled();
    });
});
