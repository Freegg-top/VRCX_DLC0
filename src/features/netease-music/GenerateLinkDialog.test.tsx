// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    freeggPost: vi.fn(),
    freeggUrl: vi.fn((path: string) => `https://api.freegg.top${path}`),
    copyTextToClipboard: vi.fn()
}));

vi.mock('@/features/freegg-parse/freeggApiRepository', () => ({
    freeggPost: mocks.freeggPost,
    freeggUrl: mocks.freeggUrl
}));

vi.mock('@/services/clipboardService', () => ({
    copyTextToClipboard: mocks.copyTextToClipboard
}));

vi.mock('@/platform/tauri/bindings', () => ({
    commands: new Proxy({}, { get: () => vi.fn(() => Promise.resolve(null)) })
}));

vi.mock('@/platform/tauri/events', () => ({
    onTauriEvent: vi.fn(() => Promise.resolve(() => undefined))
}));

import { GenerateLinkDialog } from './GenerateLinkDialog';
import type {
    NeteaseGenerateTarget,
    NeteaseQueueTarget
} from './neteaseMusicModel';
import type { NeteaseQueueItem } from './player/playerTypes';
import type { NeteaseMusicController } from './useNeteaseMusic';

type WebsiteController = NeteaseMusicController['website'];

const target = { kind: 'song', id: 1, name: '晴天' } as const;

const ensureBound = vi.fn(async () => ({
    ok: true,
    reason: 'ready' as const,
    message: ''
}));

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
    ensureBound,
    sameAccount: true
} as unknown as WebsiteController;

function queueItem(
    id: number,
    overrides: Partial<NeteaseQueueItem> = {},
    uid = `uid-${id}`
): NeteaseQueueItem {
    return {
        id,
        name: `歌曲 ${id}`,
        alias: [],
        artists: [{ id: id * 10, name: `歌手 ${id}` }],
        album: { id: id * 100, name: `专辑 ${id}` },
        cover: `https://img.example/${id}.jpg`,
        durationMs: 180_000,
        fee: 0,
        mvId: 0,
        pop: 0,
        ...overrides,
        uid
    };
}

const queueTarget: NeteaseQueueTarget = {
    kind: 'queue',
    // 同一首歌在队列里出现两次：送进歌单的只有一份
    tracks: [queueItem(1), queueItem(2), queueItem(1, {}, 'uid-1-again')],
    current: queueItem(2)
};

const otherTarget = { kind: 'song', id: 9, name: '稻香' } as const;

function setup(customTarget: NeteaseGenerateTarget = target, open = true) {
    const onOpenChange = vi.fn();
    const view = render(
        <GenerateLinkDialog
            open={open}
            onOpenChange={onOpenChange}
            target={customTarget}
            website={website}
            onOpenWebsiteLogin={vi.fn()}
        />
    );
    return {
        onOpenChange,
        /** 外层换目标 / 开关对话框（模拟关掉再打开另一个目标）。 */
        update: (nextTarget: NeteaseGenerateTarget, nextOpen = true): void => {
            view.rerender(
                <GenerateLinkDialog
                    open={nextOpen}
                    onOpenChange={onOpenChange}
                    target={nextTarget}
                    website={website}
                    onOpenWebsiteLogin={vi.fn()}
                />
            );
        }
    };
}

/** 一个要手动放行的 Promise：让请求停在某一步。 */
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((res) => {
        resolve = res;
    });
    return { promise, resolve };
}

function pressed(testId: string) {
    return screen.getByTestId(testId).getAttribute('aria-pressed');
}

/** 点「生成」并等请求发出去，返回请求体。 */
async function generate(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByTestId('netease-generate-confirm'));
    await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalled());
    return mocks.freeggPost.mock.calls[0][1];
}

/** 网站接口报错（`freeggPost` 抛的就是这种）。 */
function apiError(message: string, status = 400) {
    const error = new Error(message);
    error.name = 'FreeggApiError';
    (error as { status?: number }).status = status;
    return error;
}

/** 整张队列的三步：新建歌单 → 灌歌 → 按歌单生成。 */
function mockQueueRequests(trackTotal = 2) {
    mocks.freeggPost.mockImplementation(async (path: string, body: unknown) => {
        const op = (body as { op?: string }).op;
        if (path === '/api/music/lists' && op === 'create') {
            return { success: true, list: { id: 77 } };
        }
        if (path === '/api/music/lists' && op === 'add') {
            return { success: true, added: 2, list: { id: 77 } };
        }
        return {
            success: true,
            url: '/p/queue',
            ttl_days: 7,
            track_total: trackTotal
        };
    });
}

describe('GenerateLinkDialog', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.freeggPost.mockResolvedValue({
            url: '/p/abc',
            ttl_days: 7,
            track_total: 1
        });
    });

    afterEach(() => {
        cleanup();
    });

    it('默认输出「歌词视频」，不提供「仅封面」', async () => {
        const user = userEvent.setup();
        setup();

        expect(pressed('netease-mode-lyric')).toBe('true');
        expect(screen.getByTestId('netease-mode-lyric').textContent).toBe(
            'view.netease_client.generate_mode_lyric_video'
        );
        expect(screen.getByTestId('netease-mode-lite').textContent).toBe(
            'view.freegg_music.mode_lite'
        );
        expect(screen.queryByTestId('netease-mode-videolite')).toBeNull();

        // 视频模式固定用标准音质
        const body = await generate(user);
        expect(mocks.freeggPost.mock.calls[0][0]).toBe('/api/music/generate');
        expect(body).toMatchObject({
            pid: '1',
            platform: 'netease',
            kind: 'song',
            mode: 'lyric',
            quality: 'standard'
        });
    });

    it('切到「仅音频」时把还是默认值的音质提到最高的一档', async () => {
        const user = userEvent.setup();
        setup();

        // 视频模式下音质不可选
        expect(
            (
                screen.getByTestId(
                    'netease-quality-lossless'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(true);

        await user.click(screen.getByTestId('netease-mode-lite'));

        expect(pressed('netease-mode-lite')).toBe('true');
        expect(pressed('netease-quality-lossless')).toBe('true');
        expect(
            (screen.getByTestId('netease-quality-exhigh') as HTMLButtonElement)
                .disabled
        ).toBe(false);

        const body = await generate(user);
        expect(body).toMatchObject({ mode: 'lite', quality: 'lossless' });
    });

    it('用户手动选过音质之后，切模式不再覆盖他的选择', async () => {
        const user = userEvent.setup();
        setup();

        await user.click(screen.getByTestId('netease-mode-lite'));
        await user.click(screen.getByTestId('netease-quality-higher'));
        // 来回切一次模式
        await user.click(screen.getByTestId('netease-mode-lyric'));
        await user.click(screen.getByTestId('netease-mode-lite'));

        expect(pressed('netease-quality-higher')).toBe('true');
        expect(pressed('netease-quality-lossless')).toBe('false');

        const body = await generate(user);
        expect(body).toMatchObject({ mode: 'lite', quality: 'higher' });
    });

    it('只有从「当前播放」面板打开时才给范围选择，默认整张列表', () => {
        setup();
        expect(screen.queryByTestId('netease-scope-queue')).toBeNull();
        expect(screen.queryByTestId('netease-scope-current')).toBeNull();
        cleanup();

        setup(queueTarget);
        expect(pressed('netease-scope-queue')).toBe('true');
        expect(pressed('netease-scope-current')).toBe('false');
        expect(screen.getByTestId('netease-scope-queue').textContent).toBe(
            'view.netease_client.generate_scope_queue'
        );
        // 队列目标是「活的」：副标题给的是去重后的首数
        expect(
            screen.getByTestId('netease-generate-dialog').textContent
        ).toContain('view.netease_client.generate_kind_queue');
    });

    it('整张队列：新建歌单 → 灌歌 → 按歌单生成，曲目按歌曲 id 去重', async () => {
        const user = userEvent.setup();
        mockQueueRequests();
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));

        const [create, add, generateCall] = mocks.freeggPost.mock.calls;
        expect(create[0]).toBe('/api/music/lists');
        expect(create[1]).toEqual({
            op: 'create',
            name: expect.stringMatching(
                /^VRCX_DLC0 · 当前播放 · \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/
            )
        });
        // 建歌单不幂等：网关超时不自动重试，免得再建一张拿不到 id 的歌单
        expect(create[3]).toEqual({ retry: false });
        expect(add[0]).toBe('/api/music/lists');
        expect(add[1]).toEqual({
            op: 'add',
            id: 77,
            tracks: [
                {
                    id: '1',
                    name: '歌曲 1',
                    artist: '歌手 1',
                    cover: 'https://img.example/1.jpg',
                    duration: 180,
                    platform: 'netease'
                },
                {
                    id: '2',
                    name: '歌曲 2',
                    artist: '歌手 2',
                    cover: 'https://img.example/2.jpg',
                    duration: 180,
                    platform: 'netease'
                }
            ]
        });
        // 灌歌按 id 去重、生成只是读：两者都保留网关超时自动重试
        expect(add[3]).toBeUndefined();
        expect(generateCall[0]).toBe('/api/music/generate');
        expect(generateCall[1]).toEqual({
            list_id: 77,
            mode: 'lyric',
            quality: 'standard',
            order: 'list'
        });
        expect(generateCall[3]).toBeUndefined();
        // 生成前照样要确认网站账号已绑定
        expect(ensureBound).toHaveBeenCalledTimes(1);
        await screen.findByTestId('netease-generated');
    });

    it('整张队列：模式、音质、播放顺序照样生效', async () => {
        const user = userEvent.setup();
        mockQueueRequests();
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-mode-lite'));
        await user.click(screen.getByTestId('netease-quality-lossless'));
        await user.click(screen.getByTestId('netease-order-shuffle'));
        await user.click(screen.getByTestId('netease-generate-confirm'));

        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));
        expect(mocks.freeggPost.mock.calls[2][1]).toEqual({
            list_id: 77,
            mode: 'lite',
            quality: 'lossless',
            order: 'shuffle'
        });
    });

    it('灌歌失败：把刚建的歌单删掉，并显示失败原因', async () => {
        const user = userEvent.setup();
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (path === '/api/music/lists' && op === 'create') {
                    return { success: true, list: { id: 77 } };
                }
                if (path === '/api/music/lists' && op === 'add') {
                    throw apiError('最多 300 首，已选 0 首');
                }
                return { success: true, deleted: 77 };
            }
        );
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));

        const error = await screen.findByTestId('netease-generate-error');
        expect(error.textContent).toContain('最多 300 首，已选 0 首');
        expect(mocks.freeggPost.mock.calls.map(([, body]) => body)).toEqual([
            expect.objectContaining({ op: 'create' }),
            expect.objectContaining({ op: 'add' }),
            { op: 'delete', id: 77 }
        ]);
        // 歌单删干净了：不用提醒用户去网站清理
        expect(error.textContent).not.toContain(
            'view.netease_client.generate_cleanup_failed'
        );
        expect(screen.queryByTestId('netease-generated')).toBeNull();
    });

    it('生成失败：同样回滚歌单；歌单也删不掉时补一句去网站清理', async () => {
        const user = userEvent.setup();
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (path === '/api/music/lists' && op === 'create') {
                    return { success: true, list: { id: 77 } };
                }
                if (path === '/api/music/lists' && op === 'add') {
                    return { success: true, added: 2 };
                }
                if (path === '/api/music/lists' && op === 'delete') {
                    throw apiError('操作失败，请稍后再试', 500);
                }
                throw apiError('歌单为空或暂无可用曲目', 502);
            }
        );
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));

        const error = await screen.findByTestId('netease-generate-error');
        expect(error.textContent).toContain('歌单为空或暂无可用曲目');
        expect(error.textContent).toContain(
            'view.netease_client.generate_cleanup_failed'
        );
        expect(mocks.freeggPost.mock.calls.at(-1)?.[1]).toEqual({
            op: 'delete',
            id: 77
        });
    });

    it('建歌单没拿到 id：直接失败，不灌歌、不生成，也没有歌单可删', async () => {
        const user = userEvent.setup();
        mocks.freeggPost.mockResolvedValue({ success: true });
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));

        const error = await screen.findByTestId('netease-generate-error');
        expect(error.textContent).toContain('view.freegg_music.error_generic');
        expect(mocks.freeggPost).toHaveBeenCalledTimes(1);
        expect(mocks.freeggPost.mock.calls[0][1]).toMatchObject({
            op: 'create'
        });
        expect(screen.queryByTestId('netease-generated')).toBeNull();
    });

    it('网站账号下的自选歌单已满：给出明确的提示', async () => {
        const user = userEvent.setup();
        mocks.freeggPost.mockRejectedValue(apiError('自选歌单最多 20 个'));
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));

        const error = await screen.findByTestId('netease-generate-error');
        expect(error.textContent).toContain(
            'view.netease_client.generate_list_limit'
        );
        // 建都没建成：没有歌单可删
        expect(mocks.freeggPost).toHaveBeenCalledTimes(1);
    });

    it('去重后超过 300 首：直接拦下，一个请求都不发', async () => {
        const user = userEvent.setup();
        setup({
            kind: 'queue',
            tracks: Array.from({ length: 301 }, (_, index) =>
                queueItem(index + 1)
            ),
            current: queueItem(1)
        });

        await user.click(screen.getByTestId('netease-generate-confirm'));

        const error = await screen.findByTestId('netease-generate-error');
        expect(error.textContent).toContain(
            'view.netease_client.generate_queue_too_many'
        );
        expect(mocks.freeggPost).not.toHaveBeenCalled();
        expect(ensureBound).not.toHaveBeenCalled();
    });

    it('去重后一首都没有：不建空歌单，直接提示', async () => {
        const user = userEvent.setup();
        // 队列里的歌 id 都不合法：送进歌单的一首都没有
        setup({
            kind: 'queue',
            tracks: [queueItem(0), queueItem(-1)],
            current: queueItem(1)
        });

        await user.click(screen.getByTestId('netease-generate-confirm'));

        const error = await screen.findByTestId('netease-generate-error');
        expect(error.textContent).toContain(
            'view.netease_client.generate_queue_empty'
        );
        expect(mocks.freeggPost).not.toHaveBeenCalled();
        expect(ensureBound).not.toHaveBeenCalled();
    });

    it('快照里没有正在播放的歌：「仅当前播放的歌曲」不可选', () => {
        setup({
            kind: 'queue',
            tracks: [queueItem(1), queueItem(2)],
            current: null
        });

        expect(
            (screen.getByTestId('netease-scope-current') as HTMLButtonElement)
                .disabled
        ).toBe(true);
        expect(pressed('netease-scope-queue')).toBe('true');
    });

    it('请求在途时再点「生成」不会重复发请求', async () => {
        const user = userEvent.setup();
        const gate = deferred<{ success: boolean; added: number }>();
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (op === 'create') {
                    return { success: true, list: { id: 77 } };
                }
                if (op === 'add') {
                    return gate.promise;
                }
                return { url: '/p/queue', ttl_days: 7, track_total: 2 };
            }
        );
        setup(queueTarget);

        const confirm = screen.getByTestId('netease-generate-confirm');
        await user.click(confirm);
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(2));
        expect((confirm as HTMLButtonElement).disabled).toBe(true);

        await user.click(confirm);

        expect(mocks.freeggPost).toHaveBeenCalledTimes(2);
        expect(ensureBound).toHaveBeenCalledTimes(1);

        gate.resolve({ success: true, added: 2 });
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));
        expect(mocks.freeggPost.mock.calls[2][0]).toBe('/api/music/generate');
        await screen.findByTestId('netease-generated');
    });

    it('在途时切换范围：旧请求作废，结果不出现，busy 复位', async () => {
        const user = userEvent.setup();
        const gate = deferred<{ success: boolean; added: number }>();
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (op === 'create') {
                    return { success: true, list: { id: 77 } };
                }
                if (op === 'add') {
                    // 停在灌歌这一步
                    return gate.promise;
                }
                return { success: true, deleted: 77 };
            }
        );
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(2));

        await user.click(screen.getByTestId('netease-scope-current'));

        // 换范围后立刻可以按新范围生成
        expect(
            (
                screen.getByTestId(
                    'netease-generate-confirm'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(false);

        gate.resolve({ success: true, added: 2 });

        // 旧流程不再往下走，但已经建出来的歌单照样删掉
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));
        expect(mocks.freeggPost.mock.calls[2][1]).toEqual({
            op: 'delete',
            id: 77
        });
        expect(screen.queryByTestId('netease-generated')).toBeNull();
        expect(screen.queryByTestId('netease-generate-error')).toBeNull();
    });

    it('在途时关掉再打开另一个目标：旧请求的结果不会填进新对话框', async () => {
        const user = userEvent.setup();
        const gate = deferred<{ success: boolean; added: number }>();
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (op === 'create') {
                    return { success: true, list: { id: 77 } };
                }
                if (op === 'add') {
                    return gate.promise;
                }
                return { success: true, deleted: 77 };
            }
        );
        const { update } = setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(2));

        update(queueTarget, false);
        update(otherTarget);
        await screen.findByTestId('netease-generate-dialog');

        gate.resolve({ success: true, added: 2 });

        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));
        expect(mocks.freeggPost.mock.calls[2][1]).toEqual({
            op: 'delete',
            id: 77
        });
        expect(screen.queryByTestId('netease-generated')).toBeNull();
        // 新目标没有被旧请求卡住
        expect(
            (
                screen.getByTestId(
                    'netease-generate-confirm'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(false);
    });

    it('在途时按 Esc 关掉对话框：一点关闭就作废，旧请求不再回写', async () => {
        const user = userEvent.setup();
        const gate = deferred<{ success: boolean; added: number }>();
        mocks.freeggPost.mockImplementation(
            async (path: string, body: unknown) => {
                const op = (body as { op?: string }).op;
                if (op === 'create') {
                    return { success: true, list: { id: 77 } };
                }
                if (op === 'add') {
                    return gate.promise;
                }
                return { success: true, deleted: 77 };
            }
        );
        // 外层不处理 onOpenChange：对话框一直是打开的，只有对话框自己知道「关了」
        const { onOpenChange } = setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));
        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(2));

        await user.keyboard('{Escape}');
        expect(onOpenChange).toHaveBeenCalledWith(false);

        gate.resolve({ success: true, added: 2 });

        await waitFor(() => expect(mocks.freeggPost).toHaveBeenCalledTimes(3));
        expect(mocks.freeggPost.mock.calls[2][1]).toEqual({
            op: 'delete',
            id: 77
        });
        expect(screen.queryByTestId('netease-generated')).toBeNull();
        expect(
            (
                screen.getByTestId(
                    'netease-generate-confirm'
                ) as HTMLButtonElement
            ).disabled
        ).toBe(false);
    });

    it('范围切到「仅当前播放的歌曲」：不建歌单，只生成这一首', async () => {
        const user = userEvent.setup();
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-scope-current'));
        expect(pressed('netease-scope-current')).toBe('true');
        // 单曲没有播放顺序
        expect(screen.queryByTestId('netease-order-shuffle')).toBeNull();

        const body = await generate(user);

        expect(mocks.freeggPost).toHaveBeenCalledTimes(1);
        expect(mocks.freeggPost.mock.calls[0][0]).toBe('/api/music/generate');
        expect(body).toEqual({
            pid: '2',
            platform: 'netease',
            kind: 'song',
            mode: 'lyric',
            quality: 'standard'
        });
    });

    it('结果区：实际收录首数；有无版权被剔除时多一句说明', async () => {
        const user = userEvent.setup();
        // 送进去 2 首，网站只留下 1 首
        mockQueueRequests(1);
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));

        await screen.findByTestId('netease-generated');
        expect(screen.getByTestId('netease-link-note').textContent).toContain(
            'view.netease_client.generate_queue_track_total'
        );
        expect(
            screen.getByTestId('netease-queue-partial').textContent
        ).toContain('view.netease_client.generate_queue_partial');

        // 全部收录：没有剔除说明
        cleanup();
        vi.clearAllMocks();
        mockQueueRequests(2);
        setup(queueTarget);
        await user.click(screen.getByTestId('netease-generate-confirm'));

        await screen.findByTestId('netease-generated');
        expect(screen.queryByTestId('netease-queue-partial')).toBeNull();
    });

    it('换范围会清掉上一次的结果', async () => {
        const user = userEvent.setup();
        mockQueueRequests();
        setup(queueTarget);

        await user.click(screen.getByTestId('netease-generate-confirm'));
        await screen.findByTestId('netease-generated');

        await user.click(screen.getByTestId('netease-scope-current'));

        expect(screen.queryByTestId('netease-generated')).toBeNull();
    });
});
