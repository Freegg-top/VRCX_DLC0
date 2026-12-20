// 群组频道接口封装：路径 / 方法 / 请求体 / 鉴权头 / 错误码映射。

import { describe, expect, it, vi } from 'vitest';

import {
    chunkGroupIds,
    createGroupChannelApi,
    groupChannelApiErrorCode,
    groupChannelApiErrorKind,
    GroupChannelApiError,
    isGroupChannelApiError,
    type GroupChannelTransportRequest
} from './groupChannelApi';
import {
    GROUP_CHANNEL_API_PREFIX,
    GROUP_CHANNEL_HISTORY_PAGE,
    GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS,
    GROUP_CHANNEL_ROUTE_PREFIX,
    buildGroupChannelRoute
} from './groupChannelProtocol';

function createHarness(
    respond: (request: GroupChannelTransportRequest) => {
        status: number;
        data: string;
    } = () => ({ status: 200, data: '{}' })
) {
    const requests: GroupChannelTransportRequest[] = [];
    const transport = vi.fn(async (request: GroupChannelTransportRequest) => {
        requests.push(request);
        return respond(request);
    });
    const api = createGroupChannelApi({
        transport,
        getApiBase: () => 'https://dlcx.example.com/',
        getCredential: () => 'p_from_deps'
    });
    return { api, requests, transport };
}

function last(
    requests: GroupChannelTransportRequest[]
): GroupChannelTransportRequest {
    return requests[requests.length - 1];
}

function bodyOf(request: GroupChannelTransportRequest): unknown {
    return request.body === undefined ? undefined : JSON.parse(request.body);
}

describe('groupChannelApi 常量与路由', () => {
    it('前缀、长轮询与历史分页常量符合约定', () => {
        expect(GROUP_CHANNEL_API_PREFIX).toBe('/v1/party/group-channels');
        expect(GROUP_CHANNEL_LONG_POLL_WAIT_SECONDS).toBe(12);
        expect(GROUP_CHANNEL_HISTORY_PAGE).toBe(50);
        expect(GROUP_CHANNEL_ROUTE_PREFIX).toBe('/channel/group');
        expect(buildGroupChannelRoute('grp_1')).toBe('/channel/group/grp_1');
        expect(buildGroupChannelRoute('grp/1')).toBe('/channel/group/grp%2F1');
    });
});

describe('groupChannelApi 鉴权与错误映射', () => {
    it('带凭证时用凭证；不传时用 deps 的 party_token（界面直接调接口也走得通）', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"channels":[],"total":0,"hasMore":false}'
        }));
        await h.api.list({}, 'p_token');
        expect(last(h.requests).headers.Authorization).toBe('Bearer p_token');
        await h.api.list();
        expect(last(h.requests).headers.Authorization).toBe(
            'Bearer p_from_deps'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/?offset=0&limit=200'
        );
    });

    it('拿不到 party_token 时报 presence_disabled，一个请求都不发（绝不退回卡密）', async () => {
        const transport = vi.fn();
        const api = createGroupChannelApi({
            transport,
            getApiBase: () => 'https://dlcx.example.com',
            getCredential: () => null
        });
        await expect(api.list()).rejects.toMatchObject({
            kind: 'presence_disabled',
            code: 'presence_disabled'
        });
        await expect(api.list({}, null)).rejects.toMatchObject({
            kind: 'presence_disabled'
        });
        expect(transport).not.toHaveBeenCalled();
    });

    it('状态码与 detail 映射成约定的错误码', async () => {
        const cases: Array<[number, string | null, string]> = [
            [400, null, 'unknown'],
            [401, null, 'unauthorized'],
            [403, null, 'forbidden'],
            [403, 'not_a_member', 'not_a_member'],
            [403, 'muted', 'muted'],
            [403, 'reverify_required', 'reverify_required'],
            [404, null, 'not_found'],
            [409, 'already_exists', 'already_exists'],
            [409, 'banned', 'banned'],
            [409, 'expired', 'expired'],
            [409, 'whatever', 'unknown'],
            [413, null, 'too_large'],
            [429, null, 'rate_limited'],
            [503, 'busy', 'busy'],
            [503, 'verify_unavailable', 'verify_unavailable'],
            [504, 'verify_timeout', 'verify_timeout']
        ];
        for (const [status, detail, kind] of cases) {
            const h = createHarness(() => ({
                status,
                data: JSON.stringify(detail === null ? {} : { detail })
            }));
            const error = await h.api
                .snapshot('grp_1')
                .catch((e: unknown) => e);
            expect(isGroupChannelApiError(error)).toBe(true);
            expect(groupChannelApiErrorKind(error)).toBe(kind);
            expect((error as GroupChannelApiError).status).toBe(status);
            expect((error as GroupChannelApiError).detail).toBe(detail);
        }
    });

    it('网络错误与非法 JSON', async () => {
        const h = createHarness();
        h.transport.mockRejectedValueOnce(new Error('offline'));
        const networkError = await h.api
            .snapshot('grp_1')
            .catch((error: unknown) => error);
        expect(groupChannelApiErrorKind(networkError)).toBe('network');

        const invalid = createHarness(() => ({
            status: 200,
            data: 'not json'
        }));
        const parseError = await invalid.api
            .snapshot('grp_1')
            .catch((error: unknown) => error);
        expect(groupChannelApiErrorKind(parseError)).toBe('unknown');
    });

    it('groupChannelApiErrorCode 给出界面能用的错误码', () => {
        expect(
            groupChannelApiErrorCode(
                new GroupChannelApiError(401, 'unauthorized', null, 'x')
            )
        ).toBe('not_logged_in');
        expect(
            groupChannelApiErrorCode(
                new GroupChannelApiError(409, 'expired', 'expired', 'x')
            )
        ).toBe('unknown');
        expect(
            groupChannelApiErrorCode(
                new GroupChannelApiError(504, 'verify_timeout', null, 'x')
            )
        ).toBe('verify_timeout');
        expect(groupChannelApiErrorCode(new Error('x'))).toBe('unknown');
    });
});

describe('groupChannelApi 列表、查询与加入', () => {
    it('list / lookup / create / join / snapshot', async () => {
        const h = createHarness((request) => {
            if (request.url.includes('/lookup?')) {
                return {
                    status: 200,
                    data: '{"channels":{"grp_1":{"exists":true,"title":"频道","groupName":"群","groupIconUrl":null,"createdByUserId":"usr_owner","memberCount":3,"joined":false},"grp_2":{"exists":false}}}'
                };
            }
            if (request.url.endsWith('/grp_1/join')) {
                return { status: 200, data: '{"channel":{"groupId":"grp_1"}}' };
            }
            if (request.method === 'POST') {
                return { status: 201, data: '{"channel":{"groupId":"grp_1"}}' };
            }
            return {
                status: 200,
                data: '{"channels":[{"groupId":"grp_1","reverifyRequired":true}],"total":1,"hasMore":false}'
            };
        });

        expect(await h.api.list({}, 'p_1')).toEqual({
            channels: [{ groupId: 'grp_1', reverifyRequired: true }],
            total: 1,
            hasMore: false
        });
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/?offset=0&limit=200'
        );
        await h.api.list({ offset: 200, limit: 200 }, 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/?offset=200&limit=200'
        );

        const entries = await h.api.lookup(['grp_1', 'grp_2'], 'p_1');
        expect(entries.grp_1).toMatchObject({ exists: true, joined: false });
        expect(entries.grp_2).toEqual({ exists: false });
        expect(last(h.requests).method).toBe('GET');

        const created = await h.api.create(
            'grp_1',
            {
                displayName: '我',
                avatarUrl: null,
                groupName: '群',
                groupIconUrl: 'https://icon'
            },
            'p_1'
        );
        expect(created.channel.groupId).toBe('grp_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(bodyOf(last(h.requests))).toEqual({
            displayName: '我',
            avatarUrl: null,
            groupName: '群',
            groupIconUrl: 'https://icon'
        });

        await h.api.join(
            'grp_1',
            { displayName: '我', avatarUrl: null, waitSeconds: 20 },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/join'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            displayName: '我',
            avatarUrl: null,
            waitSeconds: 20
        });

        await h.api.snapshot('grp 1', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp%201'
        );
        expect(last(h.requests).method).toBe('GET');
    });

    it('lookup 超过 100 个 id 时分批并合并', async () => {
        const ids = Array.from({ length: 250 }, (_, index) => `grp_${index}`);
        let calls = 0;
        const h = createHarness((request) => {
            calls += 1;
            const query =
                new URL(request.url).searchParams.get('group_ids') ?? '';
            const chunk = query.split(',');
            expect(chunk.length).toBeLessThanOrEqual(100);
            return {
                status: 200,
                data: JSON.stringify({
                    channels: Object.fromEntries(
                        chunk.map((id) => [id, { exists: false }])
                    )
                })
            };
        });
        const entries = await h.api.lookup(ids, 'p_1');
        expect(calls).toBe(3);
        expect(Object.keys(entries)).toHaveLength(250);
        expect(chunkGroupIds(['a', '', 'a', ' b ', 'c'], 2)).toEqual([
            ['a', 'b'],
            ['c']
        ]);
    });
});

describe('groupChannelApi 事件、消息与图片', () => {
    it('messages / events / ping / markRead', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"messages":[],"events":[],"present":[],"eventSeq":7,"unread":2}'
        }));

        await h.api.messages('grp_1', { before: 42 }, 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/messages?before=42&limit=50'
        );

        const events = await h.api.events('grp_1', { since: 7 }, 'p_1');
        expect(events).toEqual({ events: [], present: [], eventSeq: 7 });
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/events?since=7&wait_seconds=12'
        );

        await h.api.ping('grp_1', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/ping'
        );
        expect(last(h.requests).method).toBe('POST');

        await h.api.markRead('grp_1', 9, 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/read'
        );
        expect(bodyOf(last(h.requests))).toEqual({ seq: 9 });
    });

    it('发消息 / 图片 / 回应 / 撤回 / 卡片', async () => {
        const h = createHarness(() => ({
            status: 201,
            data: '{"message":{"seq":1}}'
        }));

        await h.api.sendMessage(
            'grp_1',
            { text: '你好', replyTo: 3, mentions: ['usr_a'] },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/messages'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            text: '你好',
            replyTo: 3,
            mentions: ['usr_a']
        });

        await h.api.sendImage(
            'grp_1',
            { dataBase64: 'AAA', mime: 'image/webp', width: 10, height: 20 },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/images'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            dataBase64: 'AAA',
            mime: 'image/webp',
            width: 10,
            height: 20
        });

        await h.api.loadImage('grp_1', 'img/1', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/images/img%2F1'
        );
        expect(last(h.requests).method).toBe('GET');

        await h.api.toggleReaction(
            'grp_1',
            5,
            { emoji: 'heart', on: true },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/messages/5/reactions'
        );
        expect(bodyOf(last(h.requests))).toEqual({ emoji: 'heart', on: true });

        await h.api.deleteMessage('grp_1', 5, 'p_1');
        // 出网通道只能发 GET / POST：走约定的 POST 子路径
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/messages/5/delete'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(
            last(h.requests).headers['X-HTTP-Method-Override']
        ).toBeUndefined();

        await h.api.reportCard(
            'grp_1',
            {
                type: 'instance',
                key: 'wrld_1:123@1',
                title: '开房',
                text: '来玩',
                location: 'wrld_1:123',
                worldId: 'wrld_1',
                worldName: '世界',
                atMs: 1
            },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/cards'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            card: {
                type: 'instance',
                key: 'wrld_1:123@1',
                title: '开房',
                text: '来玩',
                location: 'wrld_1:123',
                worldId: 'wrld_1',
                worldName: '世界',
                atMs: 1
            }
        });
    });
});

describe('groupChannelApi 管理操作、导出与核实', () => {
    it('置顶 / 改设置 / 禁言 / 封禁 / 导出 / 核实', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"channel":{"groupId":"grp_1"},"member":{"userId":"usr_a"},"messages":[],"lastSeq":0,"hasMore":false,"ok":true}'
        }));

        await h.api.setPinned('grp_1', [3, 2], 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/pinned'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(
            last(h.requests).headers['X-HTTP-Method-Override']
        ).toBeUndefined();
        expect(bodyOf(last(h.requests))).toEqual({ seqs: [3, 2] });

        await h.api.updateChannel('grp_1', { title: '新名字' }, 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/settings'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(
            last(h.requests).headers['X-HTTP-Method-Override']
        ).toBeUndefined();
        expect(bodyOf(last(h.requests))).toEqual({ title: '新名字' });

        await h.api.mute('grp_1', 'usr_a', 30, 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/members/usr_a/mute'
        );
        expect(bodyOf(last(h.requests))).toEqual({ minutes: 30 });

        await h.api.unmute('grp_1', 'usr_a', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/members/usr_a/unmute'
        );
        expect(last(h.requests).body).toBeUndefined();

        await h.api.ban('grp_1', 'usr_a', '刷屏', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/members/usr_a/ban'
        );
        expect(bodyOf(last(h.requests))).toEqual({ reason: '刷屏' });

        await h.api.unban('grp_1', 'usr_a', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/members/usr_a/unban'
        );

        const exported = await h.api.exportMessages(
            'grp_1',
            { afterSeq: 10 },
            'p_1'
        );
        expect(exported).toEqual({
            messages: [],
            lastSeq: 0,
            hasMore: false
        });
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/export?after_seq=10&limit=500'
        );

        await h.api.submitVerify(
            {
                requestId: 'req_1',
                groupId: 'grp_1',
                targetUserId: 'usr_b',
                isMember: true,
                isOwner: false,
                isManager: true,
                roleIds: ['role_1']
            },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/verify'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            requestId: 'req_1',
            groupId: 'grp_1',
            targetUserId: 'usr_b',
            isMember: true,
            isOwner: false,
            isManager: true,
            roleIds: ['role_1']
        });
    });

    it('改设置：verifyRequired 原样进 /{groupId}/settings 的请求体', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: '{"channel":{"groupId":"grp_1","verifyRequired":true}}'
        }));

        await h.api.updateChannel(
            'grp_1',
            { title: '新名字', verifyRequired: true },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/settings'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(bodyOf(last(h.requests))).toEqual({
            title: '新名字',
            verifyRequired: true
        });

        await h.api.updateChannel('grp_1', { verifyRequired: false }, 'p_1');
        expect(bodyOf(last(h.requests))).toEqual({ verifyRequired: false });
    });
});

describe('groupChannelApi 活动接口（约定 §7）', () => {
    const stage = {
        state: {
            kind: 'watch',
            queue: [],
            currentUid: null,
            positionMs: 0,
            playing: false
        },
        rev: 3,
        anchorServerMs: 1_700_000_000_000,
        participants: ['usr_a']
    };

    it('setStage：路径、请求体与返回', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: JSON.stringify({
                listen: {
                    state: null,
                    rev: 0,
                    anchorServerMs: 0,
                    participants: []
                },
                watch: stage,
                me: {
                    userId: 'usr_a',
                    role: 'member',
                    mutedUntilMs: null,
                    lastReadSeq: 0,
                    stage: 'watch',
                    synced: false
                }
            })
        }));
        const result = await h.api.setStage('grp_1', 'watch', 'p_1');
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/stage'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(last(h.requests).headers.Authorization).toBe('Bearer p_1');
        expect(bodyOf(last(h.requests))).toEqual({ stage: 'watch' });
        expect(result.watch).toEqual(stage);
        expect(result.listen.state).toBeNull();
        expect(result.me.stage).toBe('watch');

        await h.api.setStage('grp_1', null, 'p_1');
        expect(bodyOf(last(h.requests))).toEqual({ stage: null });
    });

    it('sendControl：控制事件带 clientSeq，201 返回活动快照', async () => {
        const h = createHarness(() => ({
            status: 201,
            data: JSON.stringify({ snapshot: stage })
        }));
        const result = await h.api.sendControl(
            'grp_1',
            {
                stage: 'watch',
                clientSeq: 7,
                type: 'queue_add',
                payload: { items: [], playNow: false }
            },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/events'
        );
        expect(last(h.requests).method).toBe('POST');
        expect(bodyOf(last(h.requests))).toEqual({
            stage: 'watch',
            clientSeq: 7,
            type: 'queue_add',
            payload: { items: [], playNow: false }
        });
        expect(result.snapshot).toEqual(stage);
    });

    it('report：上报体与返回的同步标记', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: JSON.stringify({ synced: true, listen: stage, watch: stage })
        }));
        const result = await h.api.report(
            'grp_1',
            { stage: 'listen', rev: 3, positionMs: 1200, playing: true },
            'p_1'
        );
        expect(last(h.requests).url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/report'
        );
        expect(bodyOf(last(h.requests))).toEqual({
            stage: 'listen',
            rev: 3,
            positionMs: 1200,
            playing: true
        });
        expect(result.synced).toBe(true);
        expect(result.listen).toEqual(stage);
    });

    it('活动字段缺失时补成空活动，不会抛', async () => {
        const h = createHarness(() => ({ status: 200, data: '{}' }));
        const result = await h.api.setStage('grp_1', 'listen', 'p_1');
        expect(result.listen).toEqual({
            state: null,
            rev: 0,
            anchorServerMs: 0,
            participants: []
        });
        expect(result.watch.state).toBeNull();
        expect(result.me).toEqual({});
        const control = await h.api.sendControl(
            'grp_1',
            { stage: 'listen', clientSeq: 1, type: 'play', payload: {} },
            'p_1'
        );
        expect(control.snapshot.participants).toEqual([]);
        const report = await h.api.report(
            'grp_1',
            { stage: 'listen', rev: 0, positionMs: 0, playing: false },
            'p_1'
        );
        expect(report.synced).toBe(false);
    });

    it('host_only / not_in_stage / busy / rate_limited / too_large 映射成约定的错误码', async () => {
        const cases: Array<[number, string, string]> = [
            [403, 'host_only', 'host_only'],
            [403, 'not_in_stage', 'not_in_stage'],
            [503, 'busy', 'busy'],
            [429, 'rate_limited', 'rate_limited'],
            [413, 'too_large', 'too_large']
        ];
        for (const [status, detail, kind] of cases) {
            const h = createHarness(() => ({
                status,
                data: JSON.stringify({ detail })
            }));
            const error = await h.api
                .setStage('grp_1', 'watch')
                .catch((e: unknown) => e);
            expect(groupChannelApiErrorKind(error)).toBe(kind);
            const controlError = await h.api
                .sendControl('grp_1', {
                    stage: 'watch',
                    clientSeq: 1,
                    type: 'queue_add',
                    payload: {}
                })
                .catch((e: unknown) => e);
            expect(groupChannelApiErrorKind(controlError)).toBe(kind);
            const reportError = await h.api
                .report('grp_1', {
                    stage: 'watch',
                    rev: 1,
                    positionMs: 0,
                    playing: false
                })
                .catch((e: unknown) => e);
            expect(groupChannelApiErrorKind(reportError)).toBe(kind);
        }
    });
});

describe('groupChannelApi 邀请进入频道（约定 §9）', () => {
    it('inviteToChannel：POST /{groupId}/invites，请求体只有 userId，带 party_token', async () => {
        const h = createHarness(() => ({
            status: 200,
            data: JSON.stringify({ invite: { id: 'gci_1', groupId: 'grp_1' } })
        }));

        const result = await h.api.inviteToChannel(
            'grp_1',
            'usr_target',
            'p_token'
        );

        const request = last(h.requests);
        expect(request.method).toBe('POST');
        expect(request.url).toBe(
            'https://dlcx.example.com/v1/party/group-channels/grp_1/invites'
        );
        expect(request.headers.Authorization).toBe('Bearer p_token');
        expect(bodyOf(request)).toEqual({ userId: 'usr_target' });
        expect(result.invite.id).toBe('gci_1');
    });

    it('target_offline / target_outdated / target_banned 映射成约定的错误码', async () => {
        const cases: Array<[number, string, string]> = [
            [404, 'target_offline', 'target_offline'],
            [409, 'target_outdated', 'target_outdated'],
            [409, 'target_banned', 'target_banned'],
            [404, 'not_found', 'not_found'],
            [403, 'forbidden', 'forbidden'],
            [403, 'muted', 'muted'],
            [400, 'bad_request', 'unknown'],
            [429, 'rate_limited', 'rate_limited'],
            [503, 'busy', 'busy']
        ];
        for (const [status, detail, kind] of cases) {
            const h = createHarness(() => ({
                status,
                data: JSON.stringify({ detail })
            }));
            await expect(
                h.api.inviteToChannel('grp_1', 'usr_target', 'p_token')
            ).rejects.toMatchObject({ kind, code: kind, detail });
        }
    });
});
