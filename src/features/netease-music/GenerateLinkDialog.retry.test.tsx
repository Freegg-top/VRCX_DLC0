// @vitest-environment jsdom
//
// 「整张队列」三步请求的网关超时重试：这里用真实的接口层（只把程序侧命令换成假实现），
// 确认建歌单（不幂等）遇到 52x 只发一次请求，灌歌与生成（幂等 / 只读）仍然自动重试。

import {
    act,
    cleanup,
    fireEvent,
    render,
    screen
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/tauri/bindings', () => ({
    commands: {
        appFreeggApiRequest: vi.fn()
    }
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: vi.fn()
}));

import { commands } from '@/platform/tauri/bindings';

import { GenerateLinkDialog } from './GenerateLinkDialog';
import type { NeteaseQueueTarget } from './neteaseMusicModel';
import type { NeteaseQueueItem } from './player/playerTypes';
import type { NeteaseMusicController } from './useNeteaseMusic';

type WebsiteController = NeteaseMusicController['website'];

const apiRequest = vi.mocked(commands.appFreeggApiRequest);

const website = {
    state: {
        status: 'ready',
        loggedIn: true,
        bound: true,
        boundUid: '42',
        name: 'alice',
        error: null,
        syncing: false,
        syncError: null
    },
    refresh: vi.fn(),
    sync: vi.fn(),
    ensureBound: vi.fn(async () => ({
        ok: true,
        reason: 'ready' as const,
        message: ''
    })),
    sameAccount: true
} as unknown as WebsiteController;

function queueItem(id: number): NeteaseQueueItem {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: '',
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        uid: `uid-${id}`
    };
}

const queueTarget: NeteaseQueueTarget = {
    kind: 'queue',
    tracks: [queueItem(1), queueItem(2)],
    current: queueItem(1)
};

const GATEWAY_TIMEOUT = { status: 524, data: '' };

function ok(data: unknown) {
    return { status: 200, data: JSON.stringify(data) };
}

/** 请求体里的 op（create / add / delete）与路径。 */
function requestOf(index: number) {
    const input = apiRequest.mock.calls[index][0];
    const body = JSON.parse(input.body ?? '{}') as { op?: string };
    return { path: input.path, op: body.op };
}

/** 点「生成」并把重试等待全部放行。 */
async function clickGenerate() {
    await act(async () => {
        fireEvent.click(screen.getByTestId('netease-generate-confirm'));
        await vi.advanceTimersByTimeAsync(5000);
    });
}

function setup() {
    render(
        <GenerateLinkDialog
            open
            onOpenChange={vi.fn()}
            target={queueTarget}
            website={website}
            onOpenWebsiteLogin={vi.fn()}
        />
    );
}

describe('整张队列的网关超时重试', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        apiRequest.mockReset();
    });

    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('建歌单遇到 524：只发一次请求，当失败交给用户', async () => {
        apiRequest.mockResolvedValue(GATEWAY_TIMEOUT);
        setup();

        await clickGenerate();

        // 不重试：源站可能已经建好了，再发一次就是一张拿不到 id 的幽灵歌单
        expect(apiRequest).toHaveBeenCalledTimes(1);
        expect(requestOf(0)).toEqual({
            path: '/api/music/lists',
            op: 'create'
        });
        expect(
            screen.getByTestId('netease-generate-error').textContent
        ).toContain('view.freegg_music.error_generic');
        expect(screen.queryByTestId('netease-generated')).toBeNull();
    });

    it('灌歌遇到 524：自动重试后继续生成', async () => {
        let addCalls = 0;
        apiRequest.mockImplementation(async (input) => {
            const body = JSON.parse(input.body ?? '{}') as { op?: string };
            if (body.op === 'create') {
                return ok({ success: true, list: { id: 77 } });
            }
            if (body.op === 'add') {
                addCalls += 1;
                return addCalls === 1
                    ? GATEWAY_TIMEOUT
                    : ok({ success: true, added: 2 });
            }
            return ok({
                success: true,
                url: '/p/queue',
                ttl_days: 7,
                track_total: 2
            });
        });
        setup();

        await clickGenerate();

        expect(apiRequest).toHaveBeenCalledTimes(4);
        expect(addCalls).toBe(2);
        expect(requestOf(0)).toMatchObject({ op: 'create' });
        expect(requestOf(1)).toMatchObject({ op: 'add' });
        expect(requestOf(2)).toMatchObject({ op: 'add' });
        expect(requestOf(3)).toEqual({
            path: '/api/music/generate',
            op: undefined
        });
        // 假定时器下不能用 waitFor / findBy（它靠真实定时器轮询），状态已经收尾，直接取
        expect(screen.getByTestId('netease-generated')).toBeDefined();
    });

    it('生成遇到 524：自动重试后照样给出链接', async () => {
        let generateCalls = 0;
        apiRequest.mockImplementation(async (input) => {
            const body = JSON.parse(input.body ?? '{}') as { op?: string };
            if (body.op === 'create') {
                return ok({ success: true, list: { id: 77 } });
            }
            if (body.op === 'add') {
                return ok({ success: true, added: 2 });
            }
            generateCalls += 1;
            return generateCalls === 1
                ? GATEWAY_TIMEOUT
                : ok({
                      success: true,
                      url: '/p/queue',
                      ttl_days: 7,
                      track_total: 2
                  });
        });
        setup();

        await clickGenerate();

        expect(apiRequest).toHaveBeenCalledTimes(4);
        expect(generateCalls).toBe(2);
        expect(requestOf(2)).toEqual({
            path: '/api/music/generate',
            op: undefined
        });
        // 假定时器下不能用 waitFor / findBy（它靠真实定时器轮询），状态已经收尾，直接取
        expect(screen.getByTestId('netease-generated')).toBeDefined();
    });
});
